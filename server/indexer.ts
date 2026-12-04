import type { Database } from 'bun:sqlite'
import type { tl } from '@mtcute/core'
import { kvGet, kvSet } from './db.ts'
import { FloodError } from './gateway.ts'
import { parseSaved, peerKey } from './parse.ts'
import { namesFrom, type Telegram } from './telegram.ts'

export interface IndexProgress {
  phase: 'idle' | 'dialogs' | 'history' | 'done' | 'error'
  fetched: number
  total: number
  calls: number
  error?: string
}

const HIDDEN_AUTHOR = '2666000'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Reads Saved Messages in bulk: ~3 calls for the saved-chat list and one call per 100 messages.
 * Everything lands in SQLite; the UI never reads from Telegram directly.
 */
export class Indexer {
  progress: IndexProgress = { phase: 'idle', fetched: 0, total: 0, calls: 0 }
  private running = false

  constructor(
    private db: Database,
    private tg: Telegram,
    private onChange: () => void,
  ) {}

  private async paced<T>(fn: () => Promise<T>): Promise<T> {
    for (;;) {
      try {
        this.progress.calls++
        const r = await fn()
        await sleep(1000) // about one read per second
        return r
      } catch (e) {
        if (e instanceof FloodError) {
          await sleep(e.seconds * 1000 + 500)
          continue
        }
        throw e
      }
    }
  }

  async run(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      this.progress = { phase: 'dialogs', fetched: 0, total: 0, calls: 0 }
      this.onChange()
      await this.syncDialogs()
      this.progress.phase = 'history'
      this.onChange()
      await this.syncHistory()
      this.progress.phase = 'done'
    } catch (e) {
      this.progress.phase = 'error'
      this.progress.error = (e as Error).message
    } finally {
      this.running = false
      this.onChange()
    }
  }

  private async syncDialogs(): Promise<void> {
    const me = this.tg.meId
    let offset: { date: number; id: number; peer: tl.TypeInputPeer } = { date: 0, id: 0, peer: { _: 'inputPeerEmpty' } }
    const upsert = this.db.query(
      `INSERT INTO dialogs (peer, title, kind, stripped, top_message, pinned, access_hash, photo_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(peer) DO UPDATE SET title = excluded.title, kind = excluded.kind, stripped = excluded.stripped,
       top_message = excluded.top_message, pinned = excluded.pinned, access_hash = excluded.access_hash, photo_id = excluded.photo_id`,
    )
    for (let page = 0; page < 50; page++) {
      const res = await this.paced(() => this.tg.savedDialogsPage(offset))
      if (res._ === 'messages.savedDialogsNotModified') return
      const names = namesFrom(res.users, res.chats)
      const users = new Map(res.users.filter((u): u is tl.RawUser => u._ === 'user').map((u) => [String(u.id), u]))
      const chats = new Map<string, tl.TypeChat>()
      for (const c of res.chats) {
        if (c._ === 'channel' || c._ === 'channelForbidden') chats.set('-100' + c.id, c)
        else if (c._ === 'chat' || c._ === 'chatForbidden') chats.set(String(-c.id), c)
      }
      const dialogs = res.dialogs.filter((d): d is tl.RawSavedDialog => d._ === 'savedDialog')
      this.db.transaction(() => {
        for (const d of dialogs) {
          const key = peerKey(d.peer) ?? 'self'
          const u = users.get(key)
          const c = chats.get(key)
          let title = names.get(key) ?? 'Unknown chat'
          if (key === me) title = 'My Notes'
          if (key === HIDDEN_AUTHOR) title = 'Author Hidden'
          const kind = u ? (u.bot ? 'bot' : key === me ? 'self' : 'user') : c?._ === 'channel' ? (c.broadcast ? 'channel' : 'group') : 'group'
          const photo = u?.photo?._ === 'userProfilePhoto' ? u.photo.strippedThumb : c && 'photo' in c && c.photo?._ === 'chatPhoto' ? c.photo.strippedThumb : undefined
          const hash = u?.accessHash ?? (c?._ === 'channel' ? c.accessHash : undefined)
          const photoId = u?.photo?._ === 'userProfilePhoto' ? u.photo.photoId : c && 'photo' in c && c.photo?._ === 'chatPhoto' ? c.photo.photoId : undefined
          upsert.run(key, title, kind, photo ?? null, d.topMessage, d.pinned ? 1 : 0, hash != null ? String(hash) : null, photoId != null ? String(photoId) : null)
        }
      })()
      if (res._ === 'messages.savedDialogs' || dialogs.length < 100) return
      const last = dialogs[dialogs.length - 1]!
      const lastKey = peerKey(last.peer) ?? ''
      const lastMsg = res.messages.find((m) => m.id === last.topMessage)
      const u = users.get(lastKey)
      const c = chats.get(lastKey)
      let peer: tl.TypeInputPeer = { _: 'inputPeerEmpty' }
      if (lastKey === me) peer = { _: 'inputPeerSelf' }
      else if (u) peer = { _: 'inputPeerUser', userId: u.id, accessHash: u.accessHash! }
      else if (c?._ === 'channel') peer = { _: 'inputPeerChannel', channelId: c.id, accessHash: c.accessHash! }
      else if (c?._ === 'chat') peer = { _: 'inputPeerChat', chatId: c.id }
      offset = { date: lastMsg && 'date' in lastMsg ? lastMsg.date : 0, id: last.topMessage, peer }
    }
  }

  private async syncHistory(): Promise<void> {
    const minId = Number(kvGet(this.db, 'last_max_id') ?? 0)
    let maxSeen = minId
    let offsetId = 0
    const cols = [
      'id', 'saved_peer', 'date', 'grouped_id', 'text', 'entities', 'kind', 'file_name', 'mime', 'size', 'duration',
      'width', 'height', 'link_url', 'link_title', 'link_site', 'fwd_author', 'fwd_from_key', 'origin_peer', 'origin_msg',
      'stripped', 'media', 'media_key', 'fingerprint', 'reply_to',
    ] as const
    const upsert = this.db.query(
      `INSERT INTO messages (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
       ON CONFLICT(id) DO UPDATE SET ${cols.filter((c) => c !== 'id').map((c) => `${c} = excluded.${c}`).join(', ')}`,
    )
    for (let page = 0; page < 1000; page++) {
      const res = await this.paced(() => this.tg.savedHistoryPage(offsetId, minId))
      if (res._ === 'messages.messagesNotModified') break
      const names = namesFrom(res.users, res.chats)
      const msgs = res.messages.filter((m): m is tl.RawMessage => m._ === 'message')
      if ('count' in res) this.progress.total = res.count
      else this.progress.total = Math.max(this.progress.total, this.progress.fetched + res.messages.length)
      this.db.transaction(() => {
        for (const m of msgs) {
          const row = parseSaved(m, names)
          upsert.run(...cols.map((c) => row[c] as never))
          if (m.id > maxSeen) maxSeen = m.id
        }
      })()
      this.progress.fetched += res.messages.length
      this.onChange()
      if (res.messages.length < 100) break
      offsetId = Math.min(...res.messages.map((m) => m.id))
      if (offsetId <= minId) break
    }
    kvSet(this.db, 'last_max_id', String(maxSeen))
  }

  /**
   * One-time pass that records which saved message each reply points to, for messages indexed
   * before replies were tracked. About one request per 100 messages, paced like indexing.
   */
  async backfillReplies(): Promise<void> {
    if (kvGet(this.db, 'replies_v1') === '1') return
    const set = this.db.query('UPDATE messages SET reply_to = ? WHERE id = ?')
    let offsetId = 0
    for (let page = 0; page < 1000; page++) {
      const res = await this.paced(() => this.tg.savedHistoryPage(offsetId, 0))
      if (res._ === 'messages.messagesNotModified') break
      this.db.transaction(() => {
        for (const m of res.messages) {
          if (m._ !== 'message') continue
          const r = m.replyTo
          if (r?._ === 'messageReplyHeader' && !r.forumTopic && r.replyToMsgId) set.run(r.replyToMsgId, m.id)
        }
      })()
      if (res.messages.length < 100) break
      offsetId = Math.min(...res.messages.map((m) => m.id))
    }
    kvSet(this.db, 'replies_v1', '1')
    this.onChange()
  }

  /** Pick up messages saved since the last read. Returns how many are new. */
  async refresh(): Promise<number> {
    const before = (this.db.query('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n
    await this.syncHistory()
    const unknownPeer = this.db.query('SELECT 1 FROM messages m LEFT JOIN dialogs d ON d.peer = m.saved_peer WHERE d.peer IS NULL LIMIT 1').get()
    if (unknownPeer) await this.syncDialogs()
    return (this.db.query('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n - before
  }

  /** Store a message that undo brought back into Saved. */
  async ingest(ids: number[]): Promise<void> {
    const res = await this.tg.savedRaw(ids)
    if (!('messages' in res)) return
    const names = namesFrom(res.users, res.chats)
    for (const m of res.messages) {
      if (m._ !== 'message') continue
      const row = parseSaved(m, names)
      const cols = Object.keys(row) as (keyof typeof row)[]
      this.db
        .query(`INSERT OR REPLACE INTO messages (${cols.join(',')}, status) VALUES (${cols.map(() => '?').join(',')}, 'pending')`)
        .run(...cols.map((c) => row[c] as never))
    }
  }
}
