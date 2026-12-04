// Synthetic demo mode (`bun run demo`): a fake Telegram with made-up chats and messages,
// so the interface can be tried and tested without an account. Nothing here is real data.
import type { Database } from 'bun:sqlite'
import type { Gateway } from './gateway.ts'
import type { Snapshot } from './parse.ts'

const CHATS: [string, string, string][] = [
  ['self', 'My Notes', 'self'],
  ['-1001', 'Weekend Watchlist', 'channel'],
  ['-1002', 'Indie Devs Hub', 'group'],
  ['-1003', 'Snack Reviews', 'channel'],
  ['-1004', 'Design Inspo Daily', 'channel'],
  ['-1005', 'Reading Club', 'group'],
  ['201', 'Maya (synthetic)', 'user'],
  ['202', 'Arjun (synthetic)', 'user'],
]
const TOPICS: [number, string, number][] = [
  [1, 'General', 0x6fb9f0],
  [11, 'Movies & Series', 0xfb6f5f],
  [12, 'Dev Tools', 0x6fb9f0],
  [13, 'Android Apps', 0xcb86db],
  [14, 'Reading List', 0xffd67e],
  [15, 'Design Inspo', 0x8eee98],
  [16, 'Recipes', 0xff93b2],
]

type Seed = { kind: string; text: string; file?: string; size?: number; dur?: number; url?: string; title?: string; site?: string }
const BY_CHAT: Record<string, Seed[]> = {
  self: [
    { kind: 'link', text: 'https://visualcodes.example/ QR codes', url: 'https://visualcodes.example/', title: 'Visual Codes', site: 'visualcodes.example' },
    { kind: 'text', text: 'Ideas for the weekend: fix the bike, call the bank, finish the sorter.' },
    { kind: 'photo', text: 'Whiteboard from Tuesday' },
  ],
  '-1001': [
    { kind: 'video', text: 'Show S01E01 · 1080p · synthetic', file: 'show.s01e01.1080p.mkv', size: 1_900_000_000, dur: 2810 },
    { kind: 'video', text: 'Show S01E02 · 1080p · synthetic', file: 'show.s01e02.1080p.mkv', size: 2_050_000_000, dur: 2932 },
    { kind: 'file', text: 'Subtitles pack', file: 'subs-english.zip', size: 412_000 },
    { kind: 'photo', text: 'Poster' },
  ],
  '-1002': [
    { kind: 'link', text: 'Fast bundler worth a look https://github.com/example/bundler', url: 'https://github.com/example/bundler', title: 'example/bundler', site: 'GitHub' },
    { kind: 'text', text: 'curl -fsSL https://install.example.dev | sh  # synthetic snippet' },
    { kind: 'file', text: 'Build log', file: 'build-2026-10-13.log', size: 88_000 },
  ],
  '-1003': [
    { kind: 'file', text: 'Launcher app (synthetic)', file: 'launcher-4.2.apk', size: 24_000_000 },
    { kind: 'link', text: 'Android apps list https://telegra.ph/Android-Apps-demo', url: 'https://telegra.ph/Android-Apps-demo', title: 'Android Apps', site: 'Telegraph' },
    { kind: 'photo', text: 'Skin preview' },
  ],
  '-1004': [
    { kind: 'photo', text: 'Poster grid study' },
    { kind: 'photo', text: 'Type specimen' },
    { kind: 'gif', text: '' },
    { kind: 'link', text: 'https://www.example-gallery.com/swiss-posters', url: 'https://www.example-gallery.com/swiss-posters', title: 'Swiss posters, 1955–1970', site: 'Example Gallery' },
  ],
  '-1005': [
    { kind: 'link', text: 'Long read https://longform.example/essay', url: 'https://longform.example/essay', title: 'On attention', site: 'Longform' },
    { kind: 'file', text: 'Book notes', file: 'notes-chapter-3.pdf', size: 1_300_000 },
    { kind: 'voice', text: '', dur: 47 },
  ],
  '201': [
    { kind: 'photo', text: 'Dinner idea' },
    { kind: 'audio', text: '', file: 'Artist – Song (synthetic).mp3', size: 7_200_000, dur: 212 },
  ],
  '202': [
    { kind: 'link', text: 'Recipe: https://food.example/dal', url: 'https://food.example/dal', title: 'Weeknight dal', site: 'Food Example' },
    { kind: 'round', text: '', dur: 18 },
  ],
}

export function seedDemo(db: Database): void {
  const has = db.query('SELECT COUNT(*) AS n FROM messages').get() as { n: number }
  if (has.n > 0) return
  const ins = db.query(
    `INSERT INTO messages (id, saved_peer, date, grouped_id, text, kind, file_name, size, duration, width, height,
      link_url, link_title, link_site, fwd_author, fwd_from_key, origin_peer, origin_msg, media, media_key, fingerprint)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  db.transaction(() => {
    for (const [peer, title, kind] of CHATS) db.query('INSERT INTO dialogs (peer, title, kind, top_message) VALUES (?, ?, ?, 0)').run(peer, title, kind)
    for (const [id, title, color] of TOPICS) db.query('INSERT INTO topics (id, title, icon_color) VALUES (?, ?, ?)').run(id, title, color)
    let id = 1
    let date = Math.floor(Date.UTC(2026, 10, 27) / 1000)
    // ~150 messages: cycle through the chats so the strip has variety.
    for (let round = 0; round < 7; round++) {
      for (const [peer, title] of CHATS) {
        for (const s of BY_CHAT[peer] ?? []) {
          date -= 3600 * (3 + ((id * 7) % 20))
          const visual = ['photo', 'video', 'gif', 'round', 'link'].includes(s.kind)
          const grouped = s.kind === 'photo' && round % 3 === 0 && peer === '-1004' ? `album-${round}` : null
          const n = grouped ? 3 : 1
          for (let k = 0; k < n; k++) {
            const text = k === 0 ? s.text.replace('S01E0', `S0${round + 1}E0`) : ''
            ins.run(
              id, peer, date, grouped, text, s.kind, s.file ?? null, s.size ?? null, s.dur ?? null,
              visual ? (s.kind === 'round' ? 480 : 1280) : null, visual ? (s.kind === 'photo' ? 960 : 720) : null,
              s.url ?? null, s.title ?? null, s.site ?? null, peer === 'self' ? null : title, peer === 'self' ? null : `author:${peer}`,
              peer === 'self' ? null : peer, peer === 'self' ? null : 9000 + id,
              visual ? '{"demo":true}' : null, visual ? `demo:${id}` : null, `fp:${id}:${text}`,
            )
            id++
          }
        }
      }
    }
  })()
  // A few notes written as replies to the message saved just before them, like real follow-ups.
  db.exec("UPDATE messages SET reply_to = (SELECT MAX(x.id) FROM messages x WHERE x.id < messages.id AND x.saved_peer = messages.saved_peer) WHERE kind = 'text' AND id % 3 = 0")
}

/** Abstract, clearly synthetic artwork for demo media. */
export function demoImage(id: number, variant: string): string {
  const hues = [12, 205, 268, 140, 42, 330, 190]
  const h = hues[id % hues.length]!
  const big = variant === 'full' || variant === 'preview'
  const w = big ? 1280 : 320
  const hh = big ? 900 : 240
  const shapes = Array.from({ length: 5 }, (_, i) => {
    const x = ((id * 37 + i * 211) % 100) / 100
    const y = ((id * 53 + i * 97) % 100) / 100
    const r = 0.12 + (((id + i) * 13) % 20) / 100
    return `<circle cx="${(x * w).toFixed(0)}" cy="${(y * hh).toFixed(0)}" r="${(r * w).toFixed(0)}" fill="hsl(${(h + i * 24) % 360} 62% ${48 + i * 6}%)" opacity="0.85"/>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${hh}" width="${w}" height="${hh}"><rect width="100%" height="100%" fill="hsl(${h} 30% 18%)"/>${shapes}<text x="${w - 16}" y="${hh - 16}" text-anchor="end" font-family="-apple-system, sans-serif" font-size="${big ? 22 : 14}" fill="rgba(255,255,255,.8)">Synthetic demo #${id}</text></svg>`
}

/** In-memory Telegram for demo mode. Mirrors the real gateway's behaviour, instantly. */
export class DemoGateway implements Gateway {
  private group = new Map<number, Snapshot>()
  private groupOrigin = new Map<number, number>() // group copy id -> Saved id
  private restoredFrom = new Map<number, number>() // new Saved id -> old Saved id
  private next = 100_000
  constructor(private db: Database) {}
  private fp(id: number) {
    return this.db.query('SELECT fingerprint, fwd_from_key FROM messages WHERE id = ?').get(id) as { fingerprint: string; fwd_from_key: string | null } | null
  }
  private nextTopic = 900
  async createTopic(title: string, iconColor: number) {
    const id = this.nextTopic++
    this.db.query('INSERT OR IGNORE INTO topics (id, title, icon_color) VALUES (?, ?, ?)').run(id, title, iconColor)
    return id
  }
  async forwardToTopic(ids: number[], topicId: number, randomIds: string[], dropAuthor = false) {
    const out: Record<string, number> = {}
    ids.forEach((id, i) => {
      const m = this.fp(id)
      const nid = this.next++
      this.group.set(nid, { id: nid, topicId, fingerprint: m?.fingerprint ?? '', fwdKey: dropAuthor ? null : (m?.fwd_from_key ?? null) })
      this.groupOrigin.set(nid, id)
      out[randomIds[i]!] = nid
    })
    return out
  }
  async getGroupMessages(ids: number[]) {
    return ids.map((id) => this.group.get(id) ?? null)
  }
  private gone = new Set<number>()
  async getSavedMessages(ids: number[]) {
    return ids.map((id) => {
      if (this.gone.has(id)) return null
      const m = this.fp(id)
      return m ? { id, topicId: 0, fingerprint: m.fingerprint, fwdKey: m.fwd_from_key } : null
    })
  }
  async deleteFromSaved(ids: number[]) {
    ids.forEach((id) => this.gone.add(id))
  }
  async deleteFromGroup(ids: number[]) {
    ids.forEach((id) => this.group.delete(id))
  }
  async restoreFromOrigin(_peer: string, _msg: number) {
    return null // demo: always fall back to the group copy
  }
  notes: { topicId: number; replyTo: number; note: string; range: { from: number; till: number } | null }[] = []
  async postNote(topicId: number, replyTo: number, note: string, range: { from: number; till: number } | null) {
    this.notes.push({ topicId, replyTo, note, range })
    return this.next++
  }
  pinned = new Set<number>()
  async pinInGroup(id: number) {
    this.pinned.add(id)
  }
  async restoreFromGroup(ids: number[]) {
    return ids.map((gid) => {
      const nid = this.next++
      this.restoredFrom.set(nid, this.groupOrigin.get(gid) ?? 0)
      return nid
    })
  }
  /** Demo counterpart of Indexer.ingest: copy the old row under its new id. */
  async ingest(ids: number[]) {
    const cols = (this.db.query('PRAGMA table_info(messages)').all() as { name: string }[])
      .map((c) => c.name)
      .filter((c) => !['id', 'status', 'topic_id', 'rev'].includes(c))
    for (const nid of ids) {
      const old = this.restoredFrom.get(nid)
      if (!old) continue
      this.db.query(`INSERT INTO messages (id, ${cols.join(',')}) SELECT ?, ${cols.join(',')} FROM messages WHERE id = ?`).run(nid, old)
    }
  }
}
