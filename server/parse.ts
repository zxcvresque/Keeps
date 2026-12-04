// Pure helpers that turn raw Telegram TL objects into rows, snapshots and fingerprints.
// Shared by the indexer (originals in Saved) and the pipeline (copies in the group),
// so both sides of a move are fingerprinted by exactly the same code.
import type { tl } from '@mtcute/core'
import type { MessageRow } from './db.ts'

export interface Snapshot {
  id: number
  topicId: number // 1 = General
  fingerprint: string
  fwdKey: string | null
}

export function peerKey(peer: tl.TypePeer | undefined | null): string | null {
  if (!peer) return null
  switch (peer._) {
    case 'peerUser':
      return String(peer.userId)
    case 'peerChat':
      return String(-peer.chatId)
    case 'peerChannel':
      return '-100' + String(peer.channelId)
    default:
      return null
  }
}

const n = (v: unknown): number | null => {
  if (v === undefined || v === null) return null
  if (typeof v === 'number') return v
  if (typeof v === 'object' && v !== null && 'toNumber' in v) return (v as { toNumber(): number }).toNumber()
  return Number(v)
}
const s = (v: unknown): string => (v === undefined || v === null ? '' : String(v))

export function entitiesSig(entities: tl.TypeMessageEntity[] | undefined): string {
  if (!entities?.length) return ''
  return entities.map((e) => `${e._}:${e.offset}:${e.length}`).join(',')
}

export function mediaSig(media: tl.TypeMessageMedia | undefined): string {
  if (!media) return ''
  switch (media._) {
    case 'messageMediaPhoto':
      return media.photo?._ === 'photo' ? `photo:${s(media.photo.id)}` : 'photo:none'
    case 'messageMediaDocument':
      return media.document?._ === 'document' ? `doc:${s(media.document.id)}:${s(media.document.size)}` : 'doc:none'
    case 'messageMediaWebPage':
      return 'web' // the URL lives in text + entities; preview rendering may differ per chat
    case 'messageMediaPoll':
      return `poll:${s(media.poll.id)}`
    case 'messageMediaGeo':
    case 'messageMediaGeoLive':
    case 'messageMediaVenue':
      return media.geo._ === 'geoPoint' ? `geo:${media.geo.lat.toFixed(5)},${media.geo.long.toFixed(5)}` : 'geo'
    case 'messageMediaContact':
      return `contact:${media.phoneNumber}`
    case 'messageMediaDice':
      return `dice:${media.emoticon}`
    default:
      return media._
  }
}

/**
 * Do two fingerprints describe the same message? A link preview counts as "no media": Telegram
 * often drops or rebuilds the preview on a forward (Instagram, for one), while text and link match.
 */
export function sameContent(a: string | null | undefined, b: string | null | undefined): boolean {
  if (a === b) return true
  const norm = (f: string | null | undefined) => {
    const [text = '', entities = '', media = ''] = (f ?? '').split('␟')
    return `${text}␟${entities}␟${media === 'web' ? '' : media}`
  }
  return norm(a) === norm(b)
}

export function fingerprintOf(msg: tl.RawMessage): string {
  return `${msg.message}␟${entitiesSig(msg.entities)}␟${mediaSig(msg.media)}`
}

export function fwdKeyOf(fwd: tl.TypeMessageFwdHeader | undefined): string | null {
  if (!fwd) return null
  const from = peerKey(fwd.fromId)
  if (from) return from
  if (fwd.fromName) return 'name:' + fwd.fromName
  return null
}

export function topicOf(msg: tl.RawMessage): number {
  const r = msg.replyTo
  if (r && r._ === 'messageReplyHeader' && r.forumTopic) return r.replyToTopId ?? r.replyToMsgId ?? 1
  return 1
}

export function snapshotOf(msg: tl.TypeMessage): Snapshot | null {
  if (msg._ !== 'message') return null
  return { id: msg.id, topicId: topicOf(msg), fingerprint: fingerprintOf(msg), fwdKey: fwdKeyOf(msg.fwdFrom) }
}

function docKind(doc: tl.RawDocument): string {
  let kind = 'file'
  for (const a of doc.attributes) {
    if (a._ === 'documentAttributeAnimated') return 'gif'
    if (a._ === 'documentAttributeSticker') kind = 'sticker'
    if (a._ === 'documentAttributeVideo') kind = a.roundMessage ? 'round' : kind === 'sticker' ? 'sticker' : 'video'
    if (a._ === 'documentAttributeAudio') kind = a.voice ? 'voice' : 'audio'
  }
  return kind
}

export function kindOf(msg: tl.RawMessage): string {
  const m = msg.media
  if (!m) {
    const hasUrl = msg.entities?.some((e) => e._ === 'messageEntityUrl' || e._ === 'messageEntityTextUrl')
    return hasUrl ? 'link' : 'text'
  }
  switch (m._) {
    case 'messageMediaPhoto':
      return 'photo'
    case 'messageMediaDocument':
      return m.document?._ === 'document' ? docKind(m.document) : 'file'
    case 'messageMediaWebPage':
      return 'link'
    case 'messageMediaPoll':
      return 'poll'
    case 'messageMediaGeo':
    case 'messageMediaGeoLive':
    case 'messageMediaVenue':
      return 'geo'
    case 'messageMediaContact':
      return 'contact'
    default:
      return 'other'
  }
}

/** Which sidebar filter a kind belongs to. */
export const FILTERS: Record<string, string[]> = {
  media: ['photo', 'video'],
  links: ['link'],
  files: ['file'],
  gifs: ['gif', 'sticker'],
  music: ['audio'],
  voice: ['voice', 'round'],
}

interface ThumbInfo {
  type: string
  w: number
  h: number
  size: number
}

export function sizesOf(list: tl.TypePhotoSize[] | undefined): { thumbs: ThumbInfo[]; stripped: Uint8Array | null } {
  const thumbs: ThumbInfo[] = []
  let stripped: Uint8Array | null = null
  for (const p of list ?? []) {
    if (p._ === 'photoStrippedSize') stripped = p.bytes
    else if (p._ === 'photoSize') thumbs.push({ type: p.type, w: p.w, h: p.h, size: p.size })
    else if (p._ === 'photoCachedSize') thumbs.push({ type: p.type, w: p.w, h: p.h, size: p.bytes.length })
    else if (p._ === 'photoSizeProgressive')
      thumbs.push({ type: p.type, w: p.w, h: p.h, size: p.sizes[p.sizes.length - 1] ?? 0 })
  }
  thumbs.sort((a, b) => a.w * a.h - b.w * b.h)
  return { thumbs, stripped }
}

export interface MediaRef {
  t: 'photo' | 'doc'
  id: string
  ah: string
  fr: string // base64 file reference
  dc: number
  size: number
  mime: string
  thumbs: ThumbInfo[]
}

function b64(u: Uint8Array): string {
  return Buffer.from(u).toString('base64')
}

function photoRef(photo: tl.TypePhoto | undefined): { ref: MediaRef; stripped: Uint8Array | null; w: number; h: number } | null {
  if (!photo || photo._ !== 'photo') return null
  const { thumbs, stripped } = sizesOf(photo.sizes)
  const largest = thumbs[thumbs.length - 1]
  return {
    ref: {
      t: 'photo',
      id: s(photo.id),
      ah: s(photo.accessHash),
      fr: b64(photo.fileReference),
      dc: photo.dcId,
      size: largest?.size ?? 0,
      mime: 'image/jpeg',
      thumbs,
    },
    stripped,
    w: largest?.w ?? 0,
    h: largest?.h ?? 0,
  }
}

export type Names = Map<string, string>

export function parseSaved(msg: tl.RawMessage, names: Names): Omit<MessageRow, 'status' | 'topic_id'> {
  const row: Omit<MessageRow, 'status' | 'topic_id'> = {
    id: msg.id,
    saved_peer: peerKey(msg.savedPeerId) ?? 'self',
    date: msg.date,
    grouped_id: msg.groupedId ? s(msg.groupedId) : null,
    text: msg.message,
    entities: JSON.stringify(msg.entities ?? []),
    kind: kindOf(msg),
    file_name: null,
    mime: null,
    size: null,
    duration: null,
    width: null,
    height: null,
    link_url: null,
    link_title: null,
    link_site: null,
    fwd_author: null,
    fwd_from_key: fwdKeyOf(msg.fwdFrom),
    origin_peer: peerKey(msg.fwdFrom?.savedFromPeer),
    origin_msg: msg.fwdFrom?.savedFromMsgId ?? null,
    stripped: null,
    media: null,
    media_key: null,
    fingerprint: fingerprintOf(msg),
    reply_to: msg.replyTo?._ === 'messageReplyHeader' && !msg.replyTo.forumTopic ? (msg.replyTo.replyToMsgId ?? null) : null,
  }
  const fwd = msg.fwdFrom
  if (fwd) {
    const key = peerKey(fwd.fromId)
    row.fwd_author = (key && names.get(key)) || fwd.fromName || fwd.postAuthor || fwd.savedFromName || null
  }
  const m = msg.media
  if (m?._ === 'messageMediaPhoto') {
    const p = photoRef(m.photo)
    if (p) {
      row.media = JSON.stringify(p.ref)
      row.stripped = p.stripped
      row.width = p.w
      row.height = p.h
      row.size = p.ref.size
      row.media_key = 'photo:' + p.ref.id
    }
  } else if (m?._ === 'messageMediaDocument' && m.document?._ === 'document') {
    const d = m.document
    const { thumbs, stripped } = sizesOf(d.thumbs)
    const ref: MediaRef = {
      t: 'doc',
      id: s(d.id),
      ah: s(d.accessHash),
      fr: b64(d.fileReference),
      dc: d.dcId,
      size: n(d.size) ?? 0,
      mime: d.mimeType,
      thumbs,
    }
    row.media = JSON.stringify(ref)
    row.stripped = stripped
    row.mime = d.mimeType
    row.size = ref.size
    row.media_key = 'doc:' + ref.id
    for (const a of d.attributes) {
      if (a._ === 'documentAttributeFilename') row.file_name = a.fileName
      if (a._ === 'documentAttributeVideo') {
        row.duration = Math.round(a.duration)
        row.width = a.w
        row.height = a.h
      }
      if (a._ === 'documentAttributeImageSize') {
        row.width = a.w
        row.height = a.h
      }
      if (a._ === 'documentAttributeAudio') {
        row.duration = a.duration
        if (!row.file_name && (a.performer || a.title)) row.file_name = [a.performer, a.title].filter(Boolean).join(' – ')
      }
    }
  } else if (m?._ === 'messageMediaWebPage' && m.webpage._ === 'webPage') {
    const w = m.webpage
    row.link_url = w.url
    row.link_title = w.title ?? null
    row.link_site = w.siteName ?? null
    const p = photoRef(w.photo)
    if (p) {
      row.media = JSON.stringify(p.ref)
      row.stripped = p.stripped
      row.width = p.w
      row.height = p.h
    }
  }
  if (row.kind === 'link' && !row.link_url) {
    const e = msg.entities?.find((x) => x._ === 'messageEntityTextUrl' || x._ === 'messageEntityUrl')
    if (e?._ === 'messageEntityTextUrl') row.link_url = e.url
    else if (e) row.link_url = msg.message.slice(e.offset, e.offset + e.length)
  }
  return row
}
