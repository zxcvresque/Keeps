import { join } from 'node:path'
import { chmodSync, existsSync } from 'node:fs'
import { TelegramClient } from '@mtcute/bun'
import { Long, tl } from '@mtcute/core'
import type { Config } from './config.ts'
import { FloodError, TgError, type Gateway } from './gateway.ts'
import { peerKey, sizesOf, snapshotOf, type MediaRef, type Names, type Snapshot } from './parse.ts'

const NO_SLEEP = { floodSleepThreshold: 0 }

export function randomLong(): Long {
  const b = crypto.getRandomValues(new Int32Array(2))
  return Long.fromBits(b[0]!, b[1]!)
}

/** Map any thrown Telegram error to FloodError / TgError. */
export function mapError(e: unknown): Error {
  if (e instanceof FloodError || e instanceof TgError) return e
  if (tl.RpcError.is(e)) {
    const secs = (e as unknown as { seconds?: number }).seconds
    const m = /(?:FLOOD|SLOWMODE)_WAIT_(\d+)/.exec(e.text)
    if (e.code === 420 || m || secs !== undefined) return new FloodError(secs ?? Number(m?.[1] ?? 30))
    return new TgError(e.text, e.code !== 500 && e.code !== -503)
  }
  return new TgError(e instanceof Error ? e.message : String(e), false)
}

function updatesList(res: tl.TypeUpdates): tl.TypeUpdate[] {
  if (res._ === 'updates' || res._ === 'updatesCombined') return res.updates
  if (res._ === 'updateShort') return [res.update]
  return []
}

export function idsFromUpdates(res: tl.TypeUpdates): Record<string, number> {
  const out: Record<string, number> = {}
  for (const u of updatesList(res)) if (u._ === 'updateMessageID') out[u.randomId.toString()] = u.id
  return out
}

export function namesFrom(users: tl.TypeUser[], chats: tl.TypeChat[]): Names {
  const names: Names = new Map()
  for (const u of users) {
    if (u._ === 'user') names.set(String(u.id), [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'Unknown')
  }
  for (const c of chats) {
    if (c._ === 'channel' || c._ === 'channelForbidden') names.set('-100' + String(c.id), c.title)
    else if (c._ === 'chat' || c._ === 'chatForbidden') names.set(String(-c.id), c.title)
  }
  return names
}

export type AuthState = 'ready' | 'need_phone' | 'need_code' | 'need_password'

/**
 * A topic's pinned description: the title in bold inside a quote, then the description in italics
 * inside a quote below it. Offsets are UTF-16, like JS strings and Telegram.
 */
export function topicNoteBody(title: string | undefined, description: string): { message: string; entities: tl.TypeMessageEntity[] } {
  const desc = description.trim()
  const t = title?.trim()
  if (!t) return { message: desc, entities: desc ? [{ _: 'messageEntityItalic', offset: 0, length: desc.length }] : [] }
  const message = desc ? `${t}\n${desc}` : t
  const entities: tl.TypeMessageEntity[] = [
    { _: 'messageEntityBlockquote', offset: 0, length: t.length },
    { _: 'messageEntityBold', offset: 0, length: t.length },
  ]
  if (desc) {
    const at = t.length + 1
    entities.push({ _: 'messageEntityBlockquote', offset: at, length: desc.length }, { _: 'messageEntityItalic', offset: at, length: desc.length })
  }
  return { message, entities }
}

export class Telegram implements Gateway {
  readonly client: TelegramClient
  private phone = ''
  private phoneCodeHash = ''
  authState: AuthState = 'need_phone'
  meId = ''
  private group: tl.RawInputPeerChannel | null = null

  constructor(private cfg: Config) {
    const storage = join(cfg.dataDir, 'session.sqlite')
    this.client = new TelegramClient({ apiId: cfg.apiId, apiHash: cfg.apiHash, storage, updates: false, logLevel: 2 })
  }

  async init(): Promise<void> {
    await this.client.connect()
    for (const suffix of ['', '-wal', '-shm']) {
      const f = join(this.cfg.dataDir, 'session.sqlite' + suffix)
      if (existsSync(f)) chmodSync(f, 0o600) // the session is full account access
    }
    try {
      const me = await this.client.getMe()
      this.meId = String(me.id)
      this.authState = 'ready'
    } catch {
      this.authState = 'need_phone'
    }
  }

  // ---------- login ----------
  async sendCode(phone: string): Promise<AuthState> {
    this.phone = phone.replace(/[^\d+]/g, '')
    const res = await this.client.sendCode({ phone: this.phone })
    if ('phoneCodeHash' in res) {
      this.phoneCodeHash = res.phoneCodeHash
      this.authState = 'need_code'
    } else {
      this.meId = String(res.id)
      this.authState = 'ready'
    }
    return this.authState
  }

  async signIn(code: string): Promise<AuthState> {
    try {
      const me = await this.client.signIn({ phone: this.phone, phoneCodeHash: this.phoneCodeHash, phoneCode: code.trim() })
      this.meId = String(me.id)
      this.authState = 'ready'
    } catch (e) {
      if (tl.RpcError.is(e, 'SESSION_PASSWORD_NEEDED')) this.authState = 'need_password'
      else throw mapError(e)
    }
    return this.authState
  }

  /** Ask Telegram for a fresh code for the same number (after a wrong or expired one). */
  async resendCode(): Promise<AuthState> {
    if (!this.phone) return (this.authState = 'need_phone')
    return this.sendCode(this.phone)
  }

  /** Back to the phone-number step, to use a different number. */
  restartLogin(): AuthState {
    this.phone = ''
    this.phoneCodeHash = ''
    return (this.authState = 'need_phone')
  }

  async checkPassword(password: string): Promise<AuthState> {
    const me = await this.client.checkPassword(password)
    this.meId = String(me.id)
    this.authState = 'ready'
    return this.authState
  }

  // ---------- target group ----------
  async groupPeer(): Promise<tl.RawInputPeerChannel> {
    if (this.group) return this.group
    if (!this.cfg.targetGroupId) throw new TgError('No group yet: name one on the first screen', true)
    let peer: tl.TypeInputPeer
    try {
      peer = await this.client.resolvePeer(this.cfg.targetGroupId)
    } catch {
      // Not cached yet: walk dialogs once so mtcute learns the access hash.
      for await (const _ of this.client.iterDialogs({ limit: 1000 })) void _
      peer = await this.client.resolvePeer(this.cfg.targetGroupId)
    }
    if (peer._ !== 'inputPeerChannel') throw new TgError('TARGET_GROUP_ID is not a supergroup', true)
    this.group = peer
    return peer
  }

  /**
   * Creates the forum group Keeps sorts into (you are its only member and owner), sets its photo when
   * one is given, and makes it the target. Returns its id in the -100… form.
   */
  async createGroup(title: string, photo?: Uint8Array): Promise<number> {
    const chat = await this.client.createSupergroup({ title, forum: true, description: 'Sorted from Saved Messages by Keeps.' })
    const id = chat.id < 0 ? chat.id : Number(`-100${chat.id}`)
    this.useGroup(id)
    if (photo?.length) await this.setGroupPhoto(photo).catch(() => {}) // the group is still usable without it
    return id
  }

  /** Points Keeps at another group (an existing one, or one it just created). */
  useGroup(id: number): void {
    this.cfg.targetGroupId = id
    this.group = null
  }

  async setGroupPhoto(photo: Uint8Array): Promise<void> {
    await this.client.setChatPhoto({ chatId: this.cfg.targetGroupId, type: 'photo', media: photo })
  }

  /** The group's current photo in full size, fresh from Telegram (null when it has none). */
  async groupPhoto(): Promise<Uint8Array | null> {
    const chat = await this.client.getChat(this.cfg.targetGroupId)
    return chat.photo ? new Uint8Array(await this.client.downloadAsBuffer(chat.photo.big)) : null
  }

  private async groupChannel(): Promise<tl.RawInputChannel> {
    const p = await this.groupPeer()
    return { _: 'inputChannel', channelId: p.channelId, accessHash: p.accessHash }
  }

  private async raw<T extends tl.RpcMethod>(req: T, sleep = false): Promise<tl.RpcCallReturn[T['_']]> {
    try {
      return await this.client.call(req as never, sleep ? undefined : NO_SLEEP)
    } catch (e) {
      throw mapError(e)
    }
  }

  async setupCheck(): Promise<{ ok: boolean; items: { label: string; ok: boolean; detail: string }[] }> {
    const items: { label: string; ok: boolean; detail: string }[] = []
    try {
      const full = await this.raw({ _: 'channels.getFullChannel', channel: await this.groupChannel() }, true)
      const ch = full.chats.find((c) => c._ === 'channel')
      const fc = full.fullChat._ === 'channelFull' ? full.fullChat : null
      const forum = ch?._ === 'channel' && !!ch.forum
      items.push({ label: 'Target group found', ok: true, detail: ch?._ === 'channel' ? ch.title : '' })
      items.push({ label: 'Topics are turned on', ok: forum, detail: forum ? '' : 'Turn on Topics in the group settings.' })
      const canTopics =
        ch?._ === 'channel' && (ch.creator || !!ch.adminRights?.manageTopics || ch.defaultBannedRights?.manageTopics === false)
      items.push({
        label: 'You can create topics',
        ok: !!canTopics,
        detail: canTopics ? '' : 'Make your account an admin with “Manage Topics”.',
      })
      const slow = fc?.slowmodeSeconds ?? 0
      items.push({ label: 'Slow mode is off', ok: slow === 0, detail: slow ? `Slow mode is ${slow}s. Turn it off.` : '' })
    } catch (e) {
      items.push({ label: 'Target group found', ok: false, detail: (e as Error).message })
    }
    return { ok: items.every((i) => i.ok), items }
  }

  // ---------- reads (indexer) ----------
  async savedDialogsPage(offset: { date: number; id: number; peer: tl.TypeInputPeer }) {
    return this.raw({
      _: 'messages.getSavedDialogs',
      offsetDate: offset.date,
      offsetId: offset.id,
      offsetPeer: offset.peer,
      limit: 100,
      hash: Long.ZERO,
    })
  }

  async savedHistoryPage(offsetId: number, minId: number) {
    return this.raw({
      _: 'messages.getHistory',
      peer: { _: 'inputPeerSelf' },
      offsetId,
      offsetDate: 0,
      addOffset: 0,
      limit: 100,
      maxId: 0,
      minId,
      hash: Long.ZERO,
    })
  }

  async savedRaw(ids: number[]) {
    return this.raw({ _: 'messages.getMessages', id: ids.map((id) => ({ _: 'inputMessageID' as const, id })) })
  }

  async listTopics(): Promise<{ id: number; title: string; iconColor: number; iconEmojiId: string | null; closed: boolean }[]> {
    const out: { id: number; title: string; iconColor: number; iconEmojiId: string | null; closed: boolean }[] = []
    let offsetDate = 0
    let offsetId = 0
    let offsetTopic = 0
    for (let page = 0; page < 20; page++) {
      const res = await this.raw(
        { _: 'messages.getForumTopics', peer: await this.groupPeer(), offsetDate, offsetId, offsetTopic, limit: 100 },
        true,
      )
      const topics = res.topics.filter((t): t is tl.RawForumTopic => t._ === 'forumTopic')
      for (const t of topics) out.push({ id: t.id, title: t.title, iconColor: t.iconColor, iconEmojiId: t.iconEmojiId ? String(t.iconEmojiId) : null, closed: !!t.closed })
      if (topics.length < 100) break
      const last = topics[topics.length - 1]!
      const lastMsg = res.messages.find((m) => m.id === last.topMessage)
      offsetDate = lastMsg && 'date' in lastMsg ? lastMsg.date : 0
      offsetId = last.topMessage
      offsetTopic = last.id
    }
    return out
  }

  /**
   * Posts (or edits) the topic's description note and pins it silently at the top.
   * Returns the note's message id.
   */
  async pinTopicNote(topicId: number, text: string, noteId: number | null, onSent?: (id: number) => void, title?: string): Promise<number> {
    const peer = await this.groupPeer()
    const body = topicNoteBody(title, text)
    let id = noteId
    if (id) {
      try {
        await this.raw({ _: 'messages.editMessage', peer, id, message: body.message, entities: body.entities })
      } catch (e) {
        // Same text: nothing to edit. Note gone: post a new one. Anything else (a flood wait): stop.
        const code = e instanceof TgError ? e.code : ''
        if (code === 'MESSAGE_ID_INVALID' || code === 'MESSAGE_EDIT_TIME_EXPIRED') id = null
        else if (code !== 'MESSAGE_NOT_MODIFIED') throw e
      }
    }
    if (!id) {
      const randomId = randomLong()
      const res = await this.raw({
        _: 'messages.sendMessage',
        peer,
        message: body.message,
        entities: body.entities,
        randomId,
        replyTo: { _: 'inputReplyToMessage', replyToMsgId: topicId, topMsgId: topicId },
      })
      id = idsFromUpdates(res)[randomId.toString()] ?? null
      if (!id) throw new TgError('Description sent but its id was not returned', false)
      onSent?.(id) // record it now, so a flood wait on the pin can't leave an unknown copy behind
    }
    await this.raw({ _: 'messages.updatePinnedMessage', peer, id, silent: true })
    return id
  }

  /** Our own plain-text messages in a topic (newest first, up to 100). Used to find duplicate notes. */
  async ownTopicTexts(topicId: number): Promise<{ id: number; text: string }[]> {
    const res = await this.raw(
      { _: 'messages.getReplies', peer: await this.groupPeer(), msgId: topicId, offsetId: 0, offsetDate: 0, addOffset: 0, limit: 100, maxId: 0, minId: 0, hash: Long.ZERO },
      true,
    )
    if (!('messages' in res)) return []
    return res.messages
      .filter((m): m is tl.RawMessage => m._ === 'message' && !!m.out && !m.media && !m.fwdFrom)
      .map((m) => ({ id: m.id, text: m.message }))
  }

  /** Telegram's free default topic icons (the set every client offers when creating a topic). */
  async topicIcons(): Promise<{ id: string; emoji: string; ref: MediaRef }[]> {
    const res = await this.raw({ _: 'messages.getStickerSet', stickerset: { _: 'inputStickerSetEmojiDefaultTopicIcons' }, hash: 0 }, true)
    if (res._ !== 'messages.stickerSet') return []
    const out: { id: string; emoji: string; ref: MediaRef }[] = []
    for (const d of res.documents) {
      if (d._ !== 'document') continue
      const attr = d.attributes.find((a) => a._ === 'documentAttributeCustomEmoji')
      out.push({
        id: String(d.id),
        emoji: attr && 'alt' in attr ? attr.alt : '',
        ref: {
          t: 'doc',
          id: String(d.id),
          ah: String(d.accessHash),
          fr: Buffer.from(d.fileReference).toString('base64'),
          dc: d.dcId,
          size: Number(d.size),
          mime: d.mimeType,
          thumbs: sizesOf(d.thumbs).thumbs,
        },
      })
    }
    return out
  }

  async renameTopic(id: number, title: string): Promise<void> {
    await this.raw({ _: 'messages.editForumTopic', peer: await this.groupPeer(), topicId: id, title })
  }

  /** Sets a topic's icon; null clears it (back to the colored circle). */
  async setTopicIcon(id: number, iconEmojiId: string | null): Promise<void> {
    await this.raw({ _: 'messages.editForumTopic', peer: await this.groupPeer(), topicId: id, iconEmojiId: Long.fromString(iconEmojiId ?? '0') })
  }

  /** Deletes a topic and everything in it. Callers make sure it is empty first. */
  async deleteTopic(id: number): Promise<void> {
    const peer = await this.groupPeer()
    for (;;) {
      const r = await this.raw({ _: 'messages.deleteTopicHistory', peer, topMsgId: id })
      if (!r.offset) return
    }
  }

  async createTopic(title: string, iconColor: number, iconEmojiId?: string | null): Promise<number> {
    const res = await this.raw({
      _: 'messages.createForumTopic',
      peer: await this.groupPeer(),
      title,
      iconColor,
      iconEmojiId: iconEmojiId ? Long.fromString(iconEmojiId) : undefined,
      randomId: randomLong(),
    })
    for (const u of updatesList(res)) {
      if ((u._ === 'updateNewChannelMessage' || u._ === 'updateNewMessage') && u.message._ === 'messageService') {
        if (u.message.action._ === 'messageActionTopicCreate') return u.message.id
      }
    }
    throw new TgError('Topic created but its id was not returned', false)
  }

  // ---------- Gateway (writes, one message or album per call) ----------
  async forwardToTopic(savedIds: number[], topicId: number, randomIds: string[], dropAuthor = false): Promise<Record<string, number>> {
    const res = await this.raw({
      _: 'messages.forwardMessages',
      fromPeer: { _: 'inputPeerSelf' },
      id: savedIds,
      randomId: randomIds.map((r) => Long.fromString(r)),
      toPeer: await this.groupPeer(),
      topMsgId: topicId === 1 ? undefined : topicId,
      dropAuthor: dropAuthor || undefined,
    })
    return idsFromUpdates(res)
  }

  async getGroupMessages(ids: number[]): Promise<(Snapshot | null)[]> {
    const res = await this.raw({ _: 'channels.getMessages', channel: await this.groupChannel(), id: ids.map((id) => ({ _: 'inputMessageID' as const, id })) })
    if (!('messages' in res)) return ids.map(() => null)
    return ids.map((id) => {
      const m = res.messages.find((x) => x.id === id)
      return m ? snapshotOf(m) : null
    })
  }

  async getSavedMessages(ids: number[]): Promise<(Snapshot | null)[]> {
    const res = await this.savedRaw(ids)
    if (!('messages' in res)) return ids.map(() => null)
    return ids.map((id) => {
      const m = res.messages.find((x) => x.id === id)
      return m ? snapshotOf(m) : null
    })
  }

  async deleteFromSaved(ids: number[]): Promise<void> {
    await this.raw({ _: 'messages.deleteMessages', id: ids, revoke: true })
  }

  async deleteFromGroup(ids: number[]): Promise<void> {
    await this.raw({ _: 'channels.deleteMessages', channel: await this.groupChannel(), id: ids })
  }

  async restoreFromOrigin(originPeer: string, originMsg: number): Promise<number[] | null> {
    let from: tl.TypeInputPeer
    try {
      from = await this.client.resolvePeer(Number(originPeer))
    } catch {
      return null
    }
    const rid = randomLong()
    try {
      const res = await this.raw({ _: 'messages.forwardMessages', fromPeer: from, id: [originMsg], randomId: [rid], toPeer: { _: 'inputPeerSelf' } })
      const ids = Object.values(idsFromUpdates(res))
      return ids.length ? ids : null
    } catch (e) {
      if (e instanceof FloodError) throw e
      return null
    }
  }

  async restoreFromGroup(groupIds: number[]): Promise<number[]> {
    const rids = groupIds.map(() => randomLong())
    const res = await this.raw({ _: 'messages.forwardMessages', fromPeer: await this.groupPeer(), id: groupIds, randomId: rids, toPeer: { _: 'inputPeerSelf' } })
    return Object.values(idsFromUpdates(res))
  }

  async postNote(topicId: number, replyTo: number, note: string, range: { from: number; till: number } | null, randomId: string): Promise<number> {
    let message = note
    const entities: tl.TypeMessageEntity[] = []
    if (range) {
      const internal = String(-this.cfg.targetGroupId).replace(/^100/, '')
      const link = (id: number) => `https://t.me/c/${internal}/${topicId}/${id}`
      const title = 'Note for: From | Till'
      message = `${title}\n\n${note}`
      entities.push(
        { _: 'messageEntityBold', offset: 0, length: title.length },
        { _: 'messageEntityTextUrl', offset: 10, length: 4, url: link(range.from) },
        { _: 'messageEntityTextUrl', offset: 17, length: 4, url: link(range.till) },
      )
    }
    const rid = Long.fromString(randomId)
    const res = await this.raw({
      _: 'messages.sendMessage',
      peer: await this.groupPeer(),
      message,
      entities,
      randomId: rid,
      replyTo: { _: 'inputReplyToMessage', replyToMsgId: replyTo, topMsgId: topicId },
    })
    const id = idsFromUpdates(res)[rid.toString()]
    if (!id) throw new TgError('Note sent but its id was not returned', false)
    return id
  }

  async pinInGroup(groupId: number): Promise<void> {
    await this.raw({ _: 'messages.updatePinnedMessage', peer: await this.groupPeer(), id: groupId, silent: true })
  }

  /** A chat's current profile photo in full size (or null when it has none or it's private). */
  async profilePhoto(peer: string, direct?: { accessHash: string | null; photoId: string | null }): Promise<Uint8Array | null> {
    // Direct: the access key and photo id stored when the chat was listed. Works even for people the
    // library has never cached (the usual reason a photo came back empty).
    if (direct?.photoId) {
      try {
        const n = BigInt(peer)
        const input: tl.TypeInputPeer = peer.startsWith('-100')
          ? { _: 'inputPeerChannel', channelId: Number(peer.slice(4)), accessHash: Long.fromString(direct.accessHash ?? '0') }
          : n < 0n
            ? { _: 'inputPeerChat', chatId: Number(-n) }
            : { _: 'inputPeerUser', userId: Number(n), accessHash: Long.fromString(direct.accessHash ?? '0') }
        const location: tl.TypeInputFileLocation = { _: 'inputPeerPhotoFileLocation', big: true, peer: input, photoId: Long.fromString(direct.photoId) }
        const parts: Uint8Array[] = []
        for await (const chunk of this.client.downloadAsIterable(location, { dcId: undefined })) parts.push(chunk)
        const bytes = new Uint8Array(Buffer.concat(parts))
        if (bytes.length) return bytes
      } catch (e) {
        if (mapError(e) instanceof FloodError) throw mapError(e)
      }
    }
    try {
      const chat = await this.client.getChat(Number(peer))
      if (!chat.photo) return null
      return new Uint8Array(await this.client.downloadAsBuffer(chat.photo.big))
    } catch (e) {
      const err = mapError(e)
      if (err instanceof FloodError) throw err
      return null
    }
  }

  // ---------- media ----------
  async *download(ref: MediaRef, thumbType: string, offset = 0, limit?: number): AsyncIterable<Uint8Array> {
    const common = {
      id: Long.fromString(ref.id),
      accessHash: Long.fromString(ref.ah),
      fileReference: new Uint8Array(Buffer.from(ref.fr, 'base64')),
      thumbSize: thumbType,
    }
    const location: tl.TypeInputFileLocation =
      ref.t === 'photo' ? { _: 'inputPhotoFileLocation', ...common } : { _: 'inputDocumentFileLocation', ...common }
    const size = thumbType ? ref.thumbs.find((t) => t.type === thumbType)?.size : ref.size
    try {
      // mtcute treats `limit` as an absolute end position, so a read past the first 1 MB comes back
      // empty. Read from `offset` with no limit and stop once we have `limit` bytes.
      let left = limit ?? Infinity
      for await (const chunk of this.client.downloadAsIterable(location, { dcId: ref.dc, fileSize: size, offset })) {
        if (chunk.length >= left) {
          yield chunk.subarray(0, left)
          return
        }
        left -= chunk.length
        yield chunk
      }
    } catch (e) {
      throw mapError(e)
    }
  }
}

export { peerKey }
