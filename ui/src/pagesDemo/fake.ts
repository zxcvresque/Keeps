/**
 * The online demo (GitHub Pages build only): a tiny in-memory stand-in for Keeps' server, so the real
 * interface runs in the browser with the synthetic demo chats. Nothing is sent anywhere and nothing is
 * saved; a reload starts fresh. Reads come from fixtures captured from `bun run demo`; moves, keeps,
 * deletes, bookmarks and undo are simulated here, with the same events the real server sends.
 */
import fixtures from './fixtures.json'
import type { Unit, Topic } from '../api.ts'

type Json = Record<string, unknown>
type Status = string
type Action = { id: number; kind: 'move' | 'keep' | 'delete'; label: string | null; prev: { id: number; status: Status; topicId: number | null }[]; at: number; undone: boolean }

const FILTERS: Record<string, string[]> = {
  media: ['photo', 'video'],
  links: ['link'],
  files: ['file'],
  gifs: ['gif', 'sticker'],
  music: ['audio'],
  voice: ['voice', 'round'],
}
const GRACE_MS = 6000
const SORTED = new Set(['queued', 'moving', 'grace', 'done', 'kept', 'deleted'])

// ------------------------------------------------------------------ state
const items: Unit[] = (fixtures.items as unknown as Unit[]).map((u) => ({ ...u, status: 'pending', topicId: null, bookmarked: false, rev: 1 }))
const byId = new Map<number, Unit>()
for (const u of items) for (const id of u.ids) byId.set(id, u)
const topics: Topic[] = (fixtures.topics as unknown as Topic[]).map((t) => ({ ...t }))
let rev = 1
let actionSeq = 0
const actions: Action[] = []
let toast: Json | null = null
let dryRun = true
let dropAuthor = false

function statePayload() {
  const pending = items.filter((u) => u.status === 'pending')
  const msgs = (pred: (u: Unit) => boolean) => items.filter(pred).reduce((n, u) => n + u.ids.length, 0)
  const counts: Record<string, number> = {}
  for (const u of items) counts[u.status] = (counts[u.status] ?? 0) + u.ids.length
  const byKind: Record<string, number> = {}
  for (const u of pending) byKind[u.kind] = (byKind[u.kind] ?? 0) + u.ids.length
  const filterCounts: Record<string, number> = { all: msgs((u) => u.status === 'pending') }
  for (const [f, kinds] of Object.entries(FILTERS)) filterCounts[f] = kinds.reduce((a, k) => a + (byKind[k] ?? 0), 0)
  filterCounts.bookmarks = msgs((u) => u.bookmarked)
  filterCounts.sorted = msgs((u) => SORTED.has(u.status))
  filterCounts.dupes = msgs((u) => u.status === 'pending' && u.dupe)
  filterCounts.review = msgs((u) => u.status === 'review')
  const total = msgs(() => true)
  return {
    ...(fixtures.state as Json),
    demo: true,
    auth: 'ready',
    group: true,
    groq: false,
    index: { phase: 'done', fetched: total, total, calls: 0 },
    total,
    filterCounts,
    summary: {
      counts,
      queued: 0,
      grace: msgs((u) => u.status === 'grace'),
      failed: 0,
      cooldownSeconds: 0,
      intervalMs: 600,
      etaSeconds: 0,
      dryRun,
      dropAuthor,
      graceSeconds: GRACE_MS / 1000,
      waiting: 0,
      toast,
    },
  }
}

function dialogsPayload() {
  return (fixtures.dialogs as Json[]).map((d) => {
    const mine = items.filter((u) => u.peer === d.peer)
    return { ...d, remaining: mine.filter((u) => u.status === 'pending').reduce((n, u) => n + u.ids.length, 0), total: mine.reduce((n, u) => n + u.ids.length, 0) }
  })
}

function progressPayload(tz: number) {
  const dayOf = (ms: number) => new Date(ms - tz * 60_000).toISOString().slice(0, 10)
  const per = new Map<string, number>()
  for (const a of actions) if (!a.undone) per.set(dayOf(a.at), (per.get(dayOf(a.at)) ?? 0) + a.prev.length)
  const days = Array.from({ length: 14 }, (_, i) => {
    const day = dayOf(Date.now() - (13 - i) * 86_400_000)
    return { day, n: per.get(day) ?? 0 }
  })
  const remaining = items.filter((u) => u.status === 'pending').reduce((n, u) => n + u.ids.length, 0)
  const done = days.reduce((n, d) => n + d.n, 0)
  return { ...(fixtures.progress as Json), days, remaining, total: items.reduce((n, u) => n + u.ids.length, 0), pace: done, etaDays: done ? Math.ceil(remaining / done) : null, topics: new Set(items.filter((u) => u.topicId).map((u) => u.topicId)).size }
}

function pendingOnly<T extends { ids?: number[]; units?: number[][]; pending?: number }>(list: T[]): T[] {
  return list
    .map((c) => {
      if (!c.units) return c
      const units = c.units.filter((ids) => byId.get(ids[0]!)?.status === 'pending')
      return { ...c, units, ids: units.flat(), pending: units.reduce((n, u) => n + u.length, 0) }
    })
    .filter((c) => (c.pending ?? 1) > 0)
}

// A light stand-in for Keeps' learned suggestions: by kind, file name and site.
function suggest(id: number) {
  const u = byId.get(id)
  if (!u) return []
  const t = (title: string) => topics.find((x) => x.title === title)
  const text = `${u.text} ${u.fileName ?? ''} ${u.linkSite ?? ''}`.toLowerCase()
  const picks: [string, string][] = []
  if (/\.mkv|\.mp4|s0\de0\d|subs|trailer|poster|episode/.test(text) || u.kind === 'video') picks.push(['Movies & Series', 'Videos and episodes go here'])
  if (/github|npm|cli|api|\.zip|\.log|build|dev|code/.test(text)) picks.push(['Dev Tools', 'Looks like a dev link or file'])
  if (/\.apk|android|app/.test(text)) picks.push(['Android Apps', 'An app or APK'])
  if (/book|read|chapter|\.pdf|\.epub|article/.test(text)) picks.push(['Reading List', 'Something to read'])
  if (/design|font|color|palette|figma|inspo|ui/.test(text) || u.kind === 'photo') picks.push(['Design Inspo', 'Images and design links'])
  if (/recipe|snack|cook|food|taste/.test(text)) picks.push(['Recipes', 'Food and recipes'])
  const seen = new Set<number>()
  return picks
    .map(([title, reason]) => ({ topic: t(title), reason }))
    .filter((p): p is { topic: Topic; reason: string } => !!p.topic && !seen.has(p.topic.id) && !!seen.add(p.topic.id))
    .slice(0, 3)
    .map(({ topic, reason }) => ({ topicId: topic.id, title: topic.title, iconColor: topic.iconColor, reason }))
}

// ------------------------------------------------------------------ live events (fake EventSource)
const sources = new Set<FakeEventSource>()
let emitTimer: ReturnType<typeof setTimeout> | null = null
function emit() {
  if (emitTimer) return
  emitTimer = setTimeout(() => {
    emitTimer = null
    const state = JSON.stringify(statePayload())
    for (const s of sources) {
      s.fire('state', state)
      const changed = items
        .filter((u) => u.rev > s.rev)
        .flatMap((u) => u.ids.map((id) => ({ id, status: u.status, topicId: u.topicId, bookmarked: u.bookmarked ? 1 : 0, rev: u.rev })))
        .sort((a, b) => a.rev - b.rev)
      if (changed.length) {
        s.rev = changed[changed.length - 1]!.rev
        s.fire('items', JSON.stringify(changed))
      }
    }
  }, 120)
}

class FakeEventSource extends EventTarget {
  readonly url: string
  readyState = 1
  rev: number
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: Event) => void) | null = null
  onopen: ((e: Event) => void) | null = null
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  constructor(url: string | URL) {
    super()
    this.url = String(url)
    this.rev = Number(new URL(this.url, location.href).searchParams.get('rev') ?? 0)
    sources.add(this)
    setTimeout(() => emit(), 0)
  }
  fire(type: string, data: string) {
    if (this.readyState === 2) return
    this.dispatchEvent(new MessageEvent(type, { data }))
  }
  close() {
    this.readyState = 2
    sources.delete(this)
  }
}

// ------------------------------------------------------------------ actions
function touch(u: Unit, status: Status, topicId: number | null = u.topicId) {
  u.status = status
  u.topicId = topicId
  u.rev = ++rev
}

function start(kind: Action['kind'], units: number[][], label: string | null, status: Status, topicId: number | null = null): number {
  const list = units.map((ids) => byId.get(ids[0]!)).filter((u): u is Unit => !!u)
  const a: Action = { id: ++actionSeq, kind, label, prev: list.map((u) => ({ id: u.ids[0]!, status: u.status, topicId: u.topicId })), at: Date.now(), undone: false }
  actions.push(a)
  const count = list.reduce((n, u) => n + u.ids.length, 0)
  if (kind === 'keep') {
    for (const u of list) touch(u, 'kept', null)
    toast = { actionId: a.id, kind, count, label, state: 'kept', graceUntil: null }
  } else {
    for (const u of list) touch(u, 'grace', topicId)
    toast = { actionId: a.id, kind, count, label, state: 'grace', graceUntil: Date.now() + GRACE_MS }
    setTimeout(() => {
      if (a.undone) return
      for (const u of list) if (u.status === 'grace') touch(u, status, topicId)
      if ((toast as { actionId?: number } | null)?.actionId === a.id) toast = { ...toast, state: 'done', graceUntil: null }
      emit()
    }, GRACE_MS)
  }
  emit()
  return a.id
}

function undo(messageId?: number): string | null {
  const a = [...actions].reverse().find((x) => !x.undone && (messageId === undefined || x.prev.some((p) => byId.get(p.id)?.ids.includes(messageId))))
  if (!a) return null
  a.undone = true
  for (const p of a.prev) {
    const u = byId.get(p.id)
    if (u) touch(u, p.status, p.topicId)
  }
  const n = a.prev.length
  const label = a.kind === 'move' ? `Moved ${n} to ${a.label}` : a.kind === 'delete' ? `Deleted ${n}` : `Kept ${n}`
  toast = { actionId: a.id, kind: 'undo', count: 0, label, state: 'undone', graceUntil: null }
  emit()
  return label
}

// ------------------------------------------------------------------ the fake server
const ok = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const notHere = (what: string) => ok({ error: `${what} works when you run Keeps yourself. This online demo has no account, server or keys.` }, 400)

async function handle(path: string, method: string, body: Json): Promise<Response> {
  const url = new URL(path, location.href)
  const p = url.pathname.replace(/^.*?\/api\//, '/api/')
  if (method === 'GET') {
    if (p === '/api/state') return ok(statePayload())
    if (p === '/api/items') return ok({ rev, items })
    if (p === '/api/dialogs') return ok(dialogsPayload())
    if (p === '/api/topics') return ok([...topics].sort((a, b) => (b.lastUsed ?? 0) - (a.lastUsed ?? 0) || a.title.localeCompare(b.title)))
    if (p === '/api/progress') return ok(progressPayload(Number(url.searchParams.get('tz') ?? 0)))
    if (p === '/api/clusters') return ok(pendingOnly(fixtures.clusters as Json[] as { units?: number[][] }[]))
    if (p === '/api/rules') return ok([])
    if (p === '/api/rules/candidates') return ok(fixtures.candidates)
    if (p === '/api/suggest') return ok(suggest(Number(url.searchParams.get('id'))))
    if (p === '/api/cache') return ok({ bytes: 0, files: 0, device: 'device' })
    if (p === '/api/env') return ok(fixtures.env)
    if (p === '/api/attention') return ok([])
    if (p === '/api/bin') return ok({ copies: 0, waiting: 0 })
    if (p === '/api/backup') return ok({ last: null, dir: '' })
    if (p === '/api/setup') return ok({ ok: true, items: [{ label: 'Online demo: synthetic chats, nothing is sent or saved', ok: true, detail: '' }] })
    if (p === '/api/topic-icons') return ok([])
    const msg = /^\/api\/message\/(\d+)$/.exec(p)
    if (msg) return ok({ text: byId.get(Number(msg[1]))?.text ?? '', entities: [] })
    if (/^\/api\/links\/\d+$/.test(p)) return ok({ copy: null, source: null, saved: null })
    if (p === '/api/ledger.csv') return new Response('time,action,topic,messages\n', { headers: { 'content-type': 'text/csv' } })
    return ok({ error: 'Not found' }, 404)
  }
  // writes
  if (p === '/api/move') {
    const t = topics.find((x) => x.id === Number(body.topicId))
    if (!t) return ok({ error: 'Unknown topic' }, 400)
    t.lastUsed = Date.now()
    return ok({ actionId: start('move', body.units as number[][], t.title, 'done', t.id) })
  }
  if (p === '/api/keep') return ok({ actionId: start('keep', (body.ids as number[]).map((id) => [id]), null, 'kept') })
  if (p === '/api/delete') return ok({ actionId: start('delete', body.units as number[][], null, 'deleted') })
  if (p === '/api/undo') return ok({ undone: undo(body.messageId as number | undefined) })
  if (p === '/api/bookmark') {
    for (const id of body.ids as number[]) {
      const u = byId.get(id)
      if (u) {
        u.bookmarked = !!body.on
        if (!body.on && u.status === 'review') u.status = 'pending'
        u.rev = ++rev
      }
    }
    emit()
    return ok({ ok: true })
  }
  if (p === '/api/dry-run') {
    dryRun = !!body.on
    emit()
    return ok({ dryRun })
  }
  if (p === '/api/settings/drop-author') {
    dropAuthor = !!body.on
    emit()
    return ok({ on: dropAuthor })
  }
  if (p === '/api/topics') {
    const title = String(body.title ?? '').trim().slice(0, 128)
    if (!title) return ok({ error: 'Topic name is empty' }, 400)
    const id = 100 + topics.length
    topics.push({ id, title, iconColor: Number(body.iconColor ?? 0x6fb9f0), closed: 0, lastUsed: Date.now(), description: (body.description as string) ?? null, iconEmojiId: null })
    return ok({ id, title, iconColor: body.iconColor })
  }
  if (p === '/api/topics/rename') {
    const t = topics.find((x) => x.id === Number(body.id))
    if (t) t.title = String(body.title ?? t.title).trim() || t.title
    return ok({ id: body.id, title: t?.title })
  }
  if (p === '/api/topics/icon') return ok({ id: body.id, iconEmojiId: body.iconEmojiId ?? null })
  if (p === '/api/topics/describe') {
    const t = topics.find((x) => x.id === Number(body.id))
    if (t) t.description = String(body.description ?? '')
    return ok({ id: body.id, noteId: null })
  }
  if (p === '/api/topics/delete') {
    const i = topics.findIndex((x) => x.id === Number(body.id))
    if (i >= 0) topics.splice(i, 1)
    return ok({ ok: true })
  }
  if (p === '/api/dismiss' || p === '/api/retry' || p === '/api/refresh' || p === '/api/index' || p === '/api/rules/dismiss') return ok({ ok: true })
  if (p === '/api/backup') return ok({ file: 'demo.json', dir: '' })
  if (p === '/api/cache') return ok({ bytes: 0, files: 0 })
  if (p.startsWith('/api/rules')) return notHere('Auto-sort rules')
  if (p.startsWith('/api/ai/') || p === '/api/groq/topic' || p === '/api/resourceize') return notHere('The AI helper')
  if (p === '/api/env') return notHere('Settings')
  return notHere('This')
}

/** Routes the app's /api calls to the fake. Call before the app renders. */
export function installFake(): void {
  const realFetch = window.fetch.bind(window)
  const fake = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!/\/api\//.test(new URL(href, location.href).pathname)) return realFetch(input, init)
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    let body: Json = {}
    try {
      body = init?.body ? (JSON.parse(String(init.body)) as Json) : {}
    } catch {
      body = {}
    }
    await new Promise((r) => setTimeout(r, 60 + Math.random() * 80)) // feel like a real request
    return handle(href, method, body)
  }
  window.fetch = fake as typeof fetch
  ;(window as unknown as { EventSource: typeof EventSource }).EventSource = FakeEventSource as unknown as typeof EventSource
}
