import { demoAvatar, demoMedia } from './pagesDemo/media.ts'

export interface Unit {
  key: string
  bookmarked: boolean
  rev: number
  ids: number[]
  peer: string
  date: number
  kind: string
  text: string
  fileName: string | null
  size: number | null
  duration: number | null
  width: number | null
  height: number | null
  linkUrl: string | null
  linkTitle: string | null
  linkSite: string | null
  author: string | null
  status: string
  topicId: number | null
  hasThumb: boolean
  hasMedia: boolean
  dupe: boolean
  /** The saved message this one replies to. */
  replyTo?: number | null
  /** Shared by every copy of the same file (same Telegram file, or same name and size). */
  dupeKey?: string | null
}

export interface Dialog {
  peer: string
  title: string
  kind: string
  hasPhoto: number
  pinned: number
  remaining: number
  total: number
}

export interface Topic {
  id: number
  title: string
  iconColor: number
  closed: number
  lastUsed: number
  iconEmojiId?: string | null
  description?: string | null
}

export interface Suggestion {
  topicId: number
  title: string
  iconColor: number
  reason: string
}

export interface Toast {
  actionId: number
  kind: 'move' | 'delete' | 'keep' | 'undo' | 'review'
  count: number
  label: string | null
  state: 'queued' | 'moving' | 'grace' | 'done' | 'failed' | 'undone' | 'kept'
  graceUntil: number | null
  error?: string
}

export interface AppState {
  demo: boolean
  /** Groq keys are configured, so Resource-ize can be offered. */
  groq?: boolean
  /** There's a group to sort into (false on a first run until Keeps creates one). */
  group?: boolean
  auth: 'ready' | 'need_setup' | 'need_phone' | 'need_code' | 'need_password'
  index: { phase: string; fetched: number; total: number; calls: number; error?: string }
  summary: {
    counts: Record<string, number>
    queued: number
    grace: number
    failed: number
    cooldownSeconds: number
    intervalMs: number
    etaSeconds: number
    dryRun: boolean
    dropAuthor?: boolean
    graceSeconds: number
    waiting: number
    toast: Toast | null
  }
  total: number
  filterCounts: Record<string, number>
}

export interface AttentionJob {
  id: number
  kind: string
  msg_ids: string
  topic_id: number | null
  error: string | null
  checks: string | null
  updated: number
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message)
  }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string }
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, res.status, data.code)
  return data as T
}

// The online demo (GitHub Pages) has no server: its pictures are drawn in the browser.
const PAGES = import.meta.env.VITE_PAGES === '1'
export const mediaUrl = (id: number, variant: 'stripped' | 'thumb' | 'preview' | 'full') =>
  PAGES ? (variant === 'stripped' ? '' : demoMedia(id, variant)) : `/api/media/${id}/${variant}`
export const topicIconUrl = (id: string) => `/api/topic-icon/${id}`
// "?v=hd": earlier versions told browsers to keep the blurry placeholder for a day; a new address skips that.
export const avatarUrl = (peer: string) => (PAGES ? demoAvatar(peer) : `/api/avatar/${encodeURIComponent(peer)}?v=hd`)
export const eventsUrl = (rev: number) => `/api/events?rev=${rev}`
export const ledgerUrl = () => `/api/ledger.csv`

export interface ResourceDraft {
  title?: string
  description: string
  tags: string[]
}

/** A resource write-up as the note text: title, description, then the tags as hashtags. */
export function formatResource(d: ResourceDraft): string {
  const tags = d.tags.map((t) => '#' + t.trim().toLowerCase().replace(/\s+/g, '-')).filter((t) => t.length > 1)
  return [d.title, d.description, tags.join(' ')].filter(Boolean).join('\n\n')
}

export const topicColor = (c: number) => '#' + c.toString(16).padStart(6, '0')
export const TOPIC_COLORS = [0x6fb9f0, 0xffd67e, 0xcb86db, 0x8eee98, 0xff93b2, 0xfb6f5f]

export const FILTER_KINDS: Record<string, string[] | null> = {
  all: null,
  media: ['photo', 'video'],
  links: ['link'],
  files: ['file'],
  gifs: ['gif', 'sticker'],
  music: ['audio'],
  voice: ['voice', 'round'],
}

/** A picture sent as a file (PNG, JPEG…): shown like a photo, opened at full quality. */
export const isImageFile = (u: Unit) => u.kind === 'file' && u.hasMedia && /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(u.fileName ?? '')

/** A video sent as a file (MP4, MOV…): played like a video. */
export const isVideoFile = (u: Unit) => u.kind === 'file' && u.hasMedia && /\.(mp4|m4v|mov|webm)$/i.test(u.fileName ?? '')
/** Long or heavy videos show still frames first instead of streaming the file. */
export const BIG_VIDEO_BYTES = 60 * 1000 * 1000

export const VISUAL = new Set(['photo', 'video', 'gif', 'sticker', 'round'])
export const SORTED = new Set(['queued', 'moving', 'grace', 'done', 'kept', 'deleted'])

export function fmtBytes(n: number | null): string {
  if (!n) return ''
  const u = ['B', 'KB', 'MB', 'GB']
  let i = 0
  let v = n
  while (v >= 1000 && i < u.length - 1) {
    v /= 1000
    i++
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`
}

export function fmtDuration(s: number | null): string {
  if (!s) return ''
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

export function fmtDate(unix: number): string {
  const d = new Date(unix * 1000)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
}

/** Day and exact time, e.g. "20 Jun 2025, 14:32", for the message header and duplicate copies. */
export function fmtDateTime(unix: number): string {
  const d = new Date(unix * 1000)
  const clock = localStorage.getItem('sorter-clock') // '12', '24' or unset (follow the system)
  const hour12 = clock === '12' ? true : clock === '24' ? false : undefined
  return `${fmtDate(unix)}, ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12 })}`
}

export const nf = new Intl.NumberFormat()

export function hostOf(url: string | null): string {
  if (!url) return ''
  try {
    return new URL(url.startsWith('http') ? url : 'https://' + url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
