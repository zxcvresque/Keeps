import { join, resolve } from 'node:path'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { BIND, ENV_FIELDS, openBrowser, allowedHosts as hostRules, loadConfig, needsSetup, runSetup, writeEnv, type Config } from './config.ts'
import { kvGet, kvSet, openDb } from './db.ts'
import { DemoGateway, demoImage, seedDemo } from './demo.ts'
import { FloodError, TgError, type Gateway } from './gateway.ts'
import { Indexer } from './indexer.ts'
import { Media, type Variant } from './media.ts'
import { FILTERS } from './parse.ts'
import { Pipeline } from './pipeline.ts'
import { suggest } from './suggest.ts'
import { aiConfig, aiKeys, AI_PRESETS, askKeeps, describeTopicText, checkKeys, suggestTopic, writeResource, type TopicContext } from './groq.ts'
import { candidates, listRules, matches, migrateRules, unitsOf, RULE_MODES, type RuleKind, type RuleMode } from './rules.ts'
import { Telegram, mapError } from './telegram.ts'

const demo = process.argv.includes('--demo')
// First run: no Telegram details yet. Serve the setup screen until they are saved, then start normally.
if (!demo && needsSetup()) await runSetup(Number(process.env.PORT || 5317), resolve(import.meta.dir, '../dist'))
const cfg: Config = demo
  ? {
      apiId: 0, apiHash: '', targetGroupId: -1000000000001, dataDir: resolve('.demo-data'),
      port: Number(process.env.PORT || 5318), graceSeconds: Number(process.env.GRACE_SECONDS || 20),
      writeIntervalMs: 600, dryRun: false, dev: process.argv.includes('--dev'),
      groqKeys: (process.env.GROQ_API || '').split(',').map((k) => k.trim()).filter(Boolean),
    }
  : loadConfig()
if (demo) mkdirSync(cfg.dataDir, { recursive: true })

// One server per data folder: two would forward and delete the same messages twice.
const lockFile = join(cfg.dataDir, 'server.lock')
if (existsSync(lockFile)) {
  const pid = Number(readFileSync(lockFile, 'utf8'))
  let alive = false
  try {
    if (pid && pid !== process.pid) alive = process.kill(pid, 0)
  } catch {}
  if (alive) {
    console.error(`\n  Keeps is already running (pid ${pid}) on this data folder: ${cfg.dataDir}\n  Open the one that's running, or stop it first.\n`)
    process.exit(1)
  }
}
writeFileSync(lockFile, String(process.pid), { mode: 0o600 })

const db = openDb(join(cfg.dataDir, demo ? 'demo.sqlite' : 'sorter.sqlite'))
migrateRules(db)
if (kvGet(db, 'dry_run') === null) kvSet(db, 'dry_run', cfg.dryRun ? '1' : '0') // first run: record the starting mode

let tg: Telegram | null = null
let gateway: Gateway
let demoGw: DemoGateway | null = null
if (demo) {
  seedDemo(db)
  demoGw = new DemoGateway(db)
  gateway = demoGw
} else {
  tg = new Telegram(cfg)
  await tg.init()
  gateway = tg
}

// ---------------------------------------------------------------- live events
type Client = { send(s: string): void; rev: number }
const clients = new Set<Client>()
let emitTimer: ReturnType<typeof setTimeout> | null = null
function emit(): void {
  if (emitTimer) return
  emitTimer = setTimeout(() => {
    emitTimer = null
    const state = JSON.stringify(statePayload())
    for (const c of clients) {
      c.send(`event: state\ndata: ${state}\n\n`)
      const changed = db.query('SELECT id, status, topic_id AS topicId, bookmarked, rev FROM messages WHERE rev > ? ORDER BY rev').all(c.rev) as {
        id: number; status: string; topicId: number | null; bookmarked: number; rev: number
      }[]
      if (changed.length) {
        c.rev = changed[changed.length - 1]!.rev
        c.send(`event: items\ndata: ${JSON.stringify(changed)}\n\n`)
      }
    }
  }, 150)
}

/** A one-off event to every open tab. */
function broadcast(event: string, data: unknown): void {
  const s = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  for (const c of clients) c.send(s)
}

const indexer = tg ? new Indexer(db, tg, emit) : null
const media = tg ? new Media(db, tg, cfg.dataDir) : null
const pipeline = new Pipeline(
  db,
  gateway,
  // The switch in the interface wins; DRY_RUN in the environment only sets the first default.
  { graceMs: cfg.graceSeconds * 1000, writeIntervalMs: cfg.writeIntervalMs, dryRun: kvGet(db, 'dry_run') === '1' },
  { onChange: emit, ingest: async (ids) => (indexer ? indexer.ingest(ids) : demoGw?.ingest(ids)), describeTopic: (id, text) => describeTopic(id, text) },
)
void pipeline.run()

// ---------- default topic icons (fetched once, cached on disk) ----------
let iconList: Awaited<ReturnType<NonNullable<typeof tg>['topicIcons']>> | null = null
const iconDir = join(cfg.dataDir, 'cache', 'topic-icons')
async function topicIcons() {
  if (iconList) return iconList
  const file = join(iconDir, 'list.json')
  if (existsSync(file)) iconList = JSON.parse(readFileSync(file, 'utf8'))
  else if (tg) {
    iconList = await tg.topicIcons()
    mkdirSync(iconDir, { recursive: true })
    writeFileSync(file, JSON.stringify(iconList))
  }
  return iconList ?? []
}
let iconQueue: Promise<unknown> = Promise.resolve()
async function serveTopicIcon(id: string): Promise<Response> {
  // One download at a time: the first open of the picker fetches ~100 small images.
  const run = iconQueue.then(() => serveTopicIconNow(id))
  iconQueue = run.catch(() => {})
  return run
}
async function serveTopicIconNow(id: string): Promise<Response> {
  const icon = (await topicIcons()).find((i) => i.id === id)
  if (!icon || !tg) return new Response('Not found', { status: 404 })
  const file = join(iconDir, id)
  if (!existsSync(file)) {
    const parts: Uint8Array[] = []
    // The icons are animated stickers; their still preview is what we show.
    const thumb = icon.ref.thumbs.at(-1)?.type ?? ''
    for await (const c of tg.download(icon.ref, thumb)) parts.push(c)
    writeFileSync(file, Buffer.concat(parts))
  }
  const bytes = readFileSync(file)
  const type = bytes.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : bytes[0] === 0xff ? 'image/jpeg' : 'image/png'
  return new Response(bytes, { headers: { 'content-type': type, 'cache-control': 'private, max-age=31536000, immutable' } })
}

/** Saves a topic's description and keeps it as a pinned note at the top of the topic. */
async function describeTopic(id: number, description: string): Promise<number | null> {
  const text = description.trim().slice(0, 4000)
  const row = db.query('SELECT note_id, title FROM topics WHERE id = ?').get(id) as { note_id: number | null; title: string } | null
  const save = (noteId: number | null) => db.query('UPDATE topics SET description = ?, note_id = ? WHERE id = ?').run(text, noteId, id)
  const noteId = tg ? await tg.pinTopicNote(id, text, row?.note_id ?? null, save, row?.title) : null
  save(noteId)
  return noteId
}

async function syncTopics(): Promise<void> {
  if (!tg || !cfg.targetGroupId) return
  const topics = await tg.listTopics()
  // Topics deleted in Telegram go away here too (General, id 1, can't be deleted).
  const live = new Set(topics.map((t) => t.id))
  if (topics.length) for (const { id } of db.query('SELECT id FROM topics WHERE id != 1').all() as { id: number }[]) if (!live.has(id)) pipeline.topicGone(id)
  db.transaction(() => {
    for (const t of topics) {
      db.query(
        `INSERT INTO topics (id, title, icon_color, icon_emoji, closed) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, icon_color = excluded.icon_color, icon_emoji = excluded.icon_emoji, closed = excluded.closed`,
      ).run(t.id, t.title, t.iconColor, t.iconEmojiId, t.closed ? 1 : 0)
    }
  })()
}

async function onReady(): Promise<void> {
  await syncTopics().catch(() => {})
  await indexer?.run()
  void indexer?.backfillReplies().catch(() => {})
}

// New saves show up on their own: a cheap "anything newer?" read every minute (one request when nothing is new).
let refreshing = false
async function refreshSaved(): Promise<number> {
  if (!indexer || refreshing || tg?.authState !== 'ready' || indexer.progress.phase !== 'done') return 0
  refreshing = true
  try {
    const n = await indexer.refresh()
    if (n) {
      applyAutoRules()
      broadcast('new', { count: n })
    }
    return n
  } catch {
    return 0
  } finally {
    refreshing = false
  }
}
setInterval(() => void refreshSaved(), 60_000)

/** Send everything a rule matches to its topic (or delete it, for a "delete" rule). Returns how many units were queued. */
function applyRule(id: number): number {
  const r = db.query('SELECT kind, value, topic_id AS topicId, mode FROM rules WHERE id = ?').get(id) as { kind: RuleKind; value: string; topicId: number; mode: RuleMode } | null
  if (!r) return 0
  if (r.mode === 'delete') {
    // Bookmarked ones go to Review instead, as usual.
    const units = unitsOf(db, matches(db, r))
    if (units.length) pipeline.remove(units, false)
    return units.length
  }
  const t = db.query('SELECT title FROM topics WHERE id = ?').get(r.topicId) as { title: string } | null
  if (!t) return 0
  const units = unitsOf(db, matches(db, r))
  if (units.length) pipeline.move(units, r.topicId, t.title)
  return units.length
}
function applyAutoRules(): void {
  for (const { id } of db.query("SELECT id FROM rules WHERE mode = 'auto'").all() as { id: number }[]) applyRule(id)
}

// Daily backup of the index (decisions, topics, ledger), never the Telegram session. Keeps the last 7.
const backupDir = join(cfg.dataDir, 'backups')
function backup(force = false): string | null {
  mkdirSync(backupDir, { recursive: true, mode: 0o700 })
  const day = new Date().toISOString().slice(0, 10)
  const file = join(backupDir, `${demo ? 'demo' : 'sorter'}-${day}.sqlite`)
  if (existsSync(file) && !force) return null
  if (existsSync(file)) unlinkSync(file)
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`)
  chmodSync(file, 0o600)
  const old = readdirSync(backupDir).filter((f) => f.endsWith('.sqlite')).sort().slice(0, -7)
  for (const f of old) unlinkSync(join(backupDir, f))
  return file
}
function lastBackup(): string | null {
  if (!existsSync(backupDir)) return null
  return readdirSync(backupDir).filter((f) => f.endsWith('.sqlite')).sort().at(-1) ?? null
}
try {
  backup()
} catch (e) {
  console.error('Backup failed:', (e as Error).message)
}
setInterval(() => {
  try {
    backup()
  } catch {}
}, 3_600_000)
if (tg?.authState === 'ready') void onReady()

/**
 * The message's own picture as a data: URL for Groq's vision model (photo, video frame, link preview,
 * image file), from the cached ≤1280px preview. Null when there is none; text alone is then used.
 */
async function pictureOf(id: number): Promise<string | null> {
  if (!media) return null
  const m = db.query('SELECT kind, media IS NOT NULL AS has, mime FROM messages WHERE id = ?').get(id) as { kind: string; has: number; mime: string | null } | null
  if (!m?.has || !/^(photo|video|gif|round|link|file)$/.test(m.kind) || (m.kind === 'file' && !m.mime?.startsWith('image/'))) return null
  try {
    const res = await media.serve(id, 'preview', new Request('http://local/'))
    const type = (res.headers.get('content-type') ?? 'image/jpeg').split(';')[0]!
    const bytes = new Uint8Array(await res.arrayBuffer())
    return res.ok && /^image\/(png|jpeg|webp|gif)$/.test(type) && bytes.length <= 4_000_000 ? `data:${type};base64,${Buffer.from(bytes).toString('base64')}` : null
  } catch {
    return null
  }
}

/** A message as one line of text for Groq. */
function describe(id: number): string {
  const r = db.query('SELECT kind, text, file_name, link_title, link_site, link_url, fwd_author FROM messages WHERE id = ?').get(id) as Record<string, string | null> | null
  if (!r) return ''
  return [`[${r.kind}]`, r.link_title && `link "${r.link_title}"`, (r.link_site || r.link_url) && `on ${r.link_site || r.link_url}`, r.file_name && `file ${r.file_name}`, r.fwd_author && `from ${r.fwd_author}`, r.text && `"${String(r.text).slice(0, 300)}"`].filter(Boolean).join(' ')
}

/** Every open topic with its description and the latest things filed there: how the owner sorts. */
function topicContext(): TopicContext[] {
  const topics = db.query('SELECT id, title, description FROM topics WHERE closed = 0 AND id != 1').all() as { id: number; title: string; description: string | null }[]
  const ex = db.query("SELECT COALESCE(NULLIF(link_title, ''), file_name, substr(text, 1, 80), kind) AS t FROM messages WHERE topic_id = ? AND status IN ('done','grace','queued','moving') ORDER BY rev DESC LIMIT 5")
  return topics.map((t) => ({ ...t, examples: (ex.all(t.id) as { t: string }[]).map((e) => e.t.split('\n')[0]!) }))
}

/** How Keeps works, for Ask AI: kept short and true to the interface. */
const KEEPS_GUIDE = `How Keeps works:
- Each saved message gets one decision: move to a topic (1-9 recent topics, Enter = top suggestion, / or Cmd+F to find or create a topic), Keep in Saved (E), Skip (S), Delete (Backspace). Cmd+Z undoes, even after a delete.
- A move copies the message to the topic, checks the copy five ways, waits a grace window, then deletes it from Saved. Dry run (on until switched off in the progress bar popover) copies and checks but never deletes.
- Sidebar: Library lists (All, Photos & Videos, Links, Files, GIFs & Stickers, Music, Voice, Duplicates), Decided lists (Sorted, Bookmarked, Review), Auto sort rules, and saved chats.
- Duplicates list: copies with the same file name and size side by side, with Keep only this one, Keep all, Delete all.
- Auto sort: when 5+ unsorted messages share a site, file-name pattern or source, Keeps suggests a rule: Yes auto-sort, Review first, Delete all (reviewed first), Not now, Snooze all (bring back via Auto sort > Suggestions).
- Search: Cmd+K for messages, chats and topics, Shift+Enter for the full search view with kind and date filters. ? shows all shortcuts.
- B bookmarks (pinned in its topic; a delete sends it to Review). M writes a note posted under the copy.
- Settings (gear): Reduce motion, time format, Configuration (Telegram details, AI provider and keys, pacing), backups. The toolbar pill Sender: shown/hidden decides whether copies keep "Forwarded from".
- AI (optional): Ask AI in the topic panel suggests a topic; the Resource switch writes a title, description and tags into the note.`

/** Everything Ask AI may use to answer: numbers, topics, rules, settings, and messages matching the question. */
function askFacts(question: string): string {
  const st = statePayload()
  const kinds = db.query("SELECT kind, COUNT(*) AS n FROM messages WHERE status = 'pending' GROUP BY kind ORDER BY n DESC").all() as { kind: string; n: number }[]
  const topics = db.query("SELECT t.title, COUNT(m.id) AS n FROM topics t LEFT JOIN messages m ON m.topic_id = t.id AND m.status IN ('queued','moving','grace','done') WHERE t.closed = 0 AND t.id != 1 GROUP BY t.id ORDER BY n DESC").all() as { title: string; n: number }[]
  const chats = db.query("SELECT d.title, COUNT(*) AS n FROM messages m JOIN dialogs d ON d.peer = m.saved_peer WHERE m.status = 'pending' GROUP BY m.saved_peer ORDER BY n DESC LIMIT 12").all() as { title: string; n: number }[]
  const rules = listRules(db).map((r) => `${r.mode} rule on ${r.kind} "${r.value}": ${r.ids.length} waiting`)
  const s = pipeline.summary()
  const stop = new Set(['what','which','where','when','how','many','much','the','and','are','have','with','from','that','this','show','find','does','did','can','was','for','about','keeps','messages','message','saved','there','any','all','my'])
  const words = (question.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}._-]{2,}/gu) ?? []).filter((w) => !stop.has(w)).slice(0, 6)
  let hits: Record<string, unknown>[] = []
  if (words.length) {
    const where = words.map(() => "(lower(m.text) LIKE ? OR lower(COALESCE(m.file_name,'')) LIKE ? OR lower(COALESCE(m.link_title,'')) LIKE ? OR lower(COALESCE(m.link_url,'')) LIKE ?)").join(' OR ')
    const args = words.flatMap((w) => Array(4).fill(`%${w}%`))
    hits = db.query(`SELECT m.id, m.date, m.kind, m.status, substr(COALESCE(NULLIF(m.link_title,''), m.file_name, m.text), 1, 140) AS title, d.title AS chat, t.title AS topic
      FROM messages m LEFT JOIN dialogs d ON d.peer = m.saved_peer LEFT JOIN topics t ON t.id = m.topic_id
      WHERE m.status != 'restored' AND (${where}) ORDER BY m.date DESC LIMIT 25`).all(...args) as Record<string, unknown>[]
  }
  // Exact counts per word of the question (so "how many github links" is answered from all of them, not the sample).
  const one = "(lower(m.text) LIKE ?1 OR lower(COALESCE(m.file_name,'')) LIKE ?1 OR lower(COALESCE(m.link_title,'')) LIKE ?1 OR lower(COALESCE(m.link_url,'')) LIKE ?1)"
  const counts = words.map((w) => {
    const like = `%${w}%`
    const tot = db.query(`SELECT COUNT(*) AS n, SUM(m.status = 'pending') AS open FROM messages m WHERE m.status != 'restored' AND ${one}`).get(like) as { n: number; open: number | null }
    const byKind = db.query(`SELECT m.kind, COUNT(*) AS n FROM messages m WHERE m.status != 'restored' AND ${one} GROUP BY m.kind ORDER BY n DESC LIMIT 5`).all(like) as { kind: string; n: number }[]
    const byTopic = db.query(`SELECT t.title, COUNT(*) AS n FROM messages m JOIN topics t ON t.id = m.topic_id WHERE m.status IN ('queued','moving','grace','done') AND ${one} GROUP BY t.id ORDER BY n DESC LIMIT 6`).all(like) as { title: string; n: number }[]
    return `"${w}": ${tot.n} messages in all (${tot.open ?? 0} not decided yet); by kind: ${byKind.map((k) => `${k.kind} ${k.n}`).join(', ') || 'none'}; moved to topics: ${byTopic.map((t) => `${t.title} ${t.n}`).join(', ') || 'none yet'}`
  })
  const sites = db.query("SELECT lower(replace(replace(substr(link_url, instr(link_url, '://') + 3), 'www.', ''), '/', ' ')) AS u FROM messages WHERE link_url IS NOT NULL AND status != 'restored'").all() as { u: string }[]
  const siteCount = new Map<string, number>()
  for (const { u } of sites) { const h = u.split(' ')[0]!; siteCount.set(h, (siteCount.get(h) ?? 0) + 1) }
  const topSites = [...siteCount.entries()].sort((x, y) => y[1] - x[1]).slice(0, 25).map(([h, n]) => `${h} ${n}`).join(', ')
  const day = (u: number) => new Date(u * 1000).toISOString().slice(0, 10)
  return [
    `Sidebar lists, not decided yet (these are the numbers for questions about a kind of message): All ${st.filterCounts.all}, Photos & Videos ${st.filterCounts.media ?? 0}, Links ${st.filterCounts.links ?? 0}, Files ${st.filterCounts.files ?? 0}, GIFs & Stickers ${st.filterCounts.gifs ?? 0}, Music ${st.filterCounts.music ?? 0}, Voice ${st.filterCounts.voice ?? 0} (voice notes and round video messages), Duplicates ${st.filterCounts.dupes ?? 0}.`,
    counts.length ? `Messages whose text, file name or link contains each word (use for "how many mention X", not for kinds):\n${counts.map((c) => `- ${c}`).join('\n')}` : '',
    `Links by site (all messages): ${topSites}`,
    `Today: ${new Date().toISOString().slice(0, 10)}`,
    `Totals: ${st.total} messages indexed, ${st.filterCounts.all} not decided yet, ${st.filterCounts.sorted} decided, ${st.filterCounts.bookmarks} bookmarked, ${st.filterCounts.review} in Review, ${st.filterCounts.dupes ?? 0} duplicates waiting.`,
    `Not decided, by kind: ${kinds.map((k) => `${k.kind} ${k.n}`).join(', ')}`,
    `Topics (messages moved there): ${topics.map((t) => `${t.title} ${t.n}`).join('; ')}`,
    `Chats with most left: ${chats.map((c) => `${c.title} ${c.n}`).join('; ')}`,
    `Auto sort rules: ${rules.join('; ') || 'none'}`,
    `Settings: dry run ${s.dryRun ? 'on' : 'off'}; sender name on copies ${pipeline.dropAuthor() ? 'hidden' : 'shown'}; grace window ${s.graceSeconds}s; about ${(s.intervalMs / 1000).toFixed(1)}s between writes; queue ${s.queued}, needs attention ${s.failed}; AI provider ${aiConfig().provider}.`,
    KEEPS_GUIDE,
    hits.length ? `A sample of messages matching the question (the 25 newest, not all of them):\n${hits.map((h) => `- id ${h.id}, ${day(h.date as number)}, ${h.kind}, ${h.status}${h.topic ? ` in topic ${h.topic}` : ''}, from ${h.chat ?? 'Saved'}: ${String(h.title).replace(/\s+/g, ' ')}`).join('\n')}` : 'No messages matched words of the question.',
  ].join('\n')
}

/** Profile photos: one download at a time, a second apart, and never twice at once for the same chat. */
const avatarJobs = new Map<string, Promise<void>>()
let avatarQueue: Promise<void> = Promise.resolve()
function refreshAvatar(peer: string, file: string): Promise<void> {
  const running = avatarJobs.get(peer)
  if (running) return running
  const job = (avatarQueue = avatarQueue.then(async () => {
    try {
      const d = db.query('SELECT access_hash, photo_id FROM dialogs WHERE peer = ?').get(peer) as { access_hash: string | null; photo_id: string | null } | null
      const bytes = await tg!.profilePhoto(peer, d ? { accessHash: d.access_hash, photoId: d.photo_id } : undefined)
      mkdirSync(join(cfg.dataDir, 'cache', 'avatars'), { recursive: true })
      // No photo (or private): an empty file remembers that for 30 minutes, so we don't keep asking.
      await Bun.write(file, bytes ?? new Uint8Array())
    } catch {
      // A wait or a hiccup: the placeholder stays, and the next look tries again.
    }
    await Bun.sleep(1000)
  })).finally(() => avatarJobs.delete(peer))
  avatarJobs.set(peer, job)
  return job
}

// ---------------------------------------------------------------- payloads
function statePayload() {
  const counts = db.query("SELECT kind, COUNT(*) AS n FROM messages WHERE status = 'pending' GROUP BY kind").all() as { kind: string; n: number }[]
  const byKind = Object.fromEntries(counts.map((c) => [c.kind, c.n]))
  const filterCounts: Record<string, number> = { all: counts.reduce((a, c) => a + c.n, 0) }
  for (const [f, kinds] of Object.entries(FILTERS)) filterCounts[f] = kinds.reduce((a, k) => a + (byKind[k] ?? 0), 0)
  filterCounts.bookmarks = (db.query("SELECT COUNT(*) AS n FROM messages WHERE bookmarked = 1 AND status NOT IN ('restored', 'external')").get() as { n: number }).n
  filterCounts.sorted = (db.query("SELECT COUNT(*) AS n FROM messages WHERE status IN ('queued', 'moving', 'grace', 'done', 'kept', 'deleted')").get() as { n: number }).n
  // Pending files that share a name and size (or the very same Telegram file) with another save.
  filterCounts.dupes = (db.query(`SELECT COUNT(*) AS n FROM messages m WHERE m.status = 'pending' AND (
      (m.media_key IS NOT NULL AND (SELECT COUNT(*) FROM messages x WHERE x.media_key = m.media_key AND x.status != 'restored') > 1) OR
      (m.file_name IS NOT NULL AND m.size > 0 AND (SELECT COUNT(*) FROM messages y WHERE y.file_name = m.file_name AND y.size = m.size AND y.status != 'restored') > 1))`).get() as { n: number }).n
  filterCounts.review = (db.query("SELECT COUNT(*) AS n FROM messages WHERE status = 'review'").get() as { n: number }).n
  const total = (db.query("SELECT COUNT(*) AS n FROM messages WHERE status NOT IN ('restored')").get() as { n: number }).n
  return {
    demo,
    auth: tg ? tg.authState : 'ready',
    index: indexer?.progress ?? { phase: 'done', fetched: total, total, calls: 0 },
    summary: pipeline.summary(),
    total,
    filterCounts,
    groq: aiKeys().length > 0,
    /** False until there is a group to sort into: the first run then asks for its name and photo. */
    group: !!cfg.targetGroupId,
  }
}

function dialogsPayload() {
  return db
    .query(
      `SELECT d.peer, d.title, d.kind, d.stripped IS NOT NULL AS hasPhoto, d.pinned,
        (SELECT COUNT(*) FROM messages m WHERE m.saved_peer = d.peer AND m.status = 'pending') AS remaining,
        (SELECT COUNT(*) FROM messages m WHERE m.saved_peer = d.peer AND m.status != 'restored') AS total
       FROM dialogs d ORDER BY d.pinned DESC, d.top_message DESC, d.title`,
    )
    .all()
}

interface Unit {
  key: string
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
  dupeKey: string | null
  replyTo: number | null
  bookmarked: boolean
  rev: number
}

function itemsPayload(): Unit[] {
  const rows = db
    .query(
      `SELECT m.id, m.saved_peer, m.date, m.grouped_id, substr(m.text, 1, 600) AS text, m.kind, m.file_name, m.size, m.duration,
        m.width, m.height, m.reply_to, m.link_url, m.link_title, m.link_site, m.fwd_author, m.status, m.topic_id, m.bookmarked, m.rev, m.bookmarked,
        m.stripped IS NOT NULL AS has_thumb, m.media IS NOT NULL AS has_media,
        (m.media_key IS NOT NULL AND (SELECT COUNT(*) FROM messages x WHERE x.media_key = m.media_key AND x.status != 'restored') > 1) AS dupe,
        -- Same file name and size as another saved file: very likely the same file saved twice.
        (m.file_name IS NOT NULL AND m.size > 0 AND (SELECT COUNT(*) FROM messages y WHERE y.file_name = m.file_name AND y.size = m.size AND y.status != 'restored') > 1) AS name_dupe,
        COALESCE(m.media_key, m.file_name || '|' || m.size) AS dupe_key
       FROM messages m WHERE m.status != 'restored' ORDER BY m.date DESC, m.id DESC`,
    )
    .all() as Record<string, never>[]
  const units: Unit[] = []
  const byGroup = new Map<string, Unit>()
  for (const r of rows) {
    const gid = r.grouped_id as string | null
    const existing = gid ? byGroup.get(gid) : undefined
    if (existing) {
      existing.ids.push(r.id)
      if (!existing.text && r.text) existing.text = r.text
      if (r.bookmarked) existing.bookmarked = true
      existing.rev = Math.max(existing.rev, r.rev as number)
      continue
    }
    const u: Unit = {
      key: gid ? `g${gid}` : `m${r.id}`,
      ids: [r.id],
      peer: r.saved_peer,
      date: r.date,
      kind: r.kind,
      text: r.text,
      fileName: r.file_name,
      size: r.size,
      duration: r.duration,
      width: r.width,
      height: r.height,
      linkUrl: r.link_url,
      linkTitle: r.link_title,
      linkSite: r.link_site,
      author: r.fwd_author,
      status: r.status,
      topicId: r.topic_id,
      hasThumb: !!r.has_thumb,
      hasMedia: !!r.has_media,
      bookmarked: !!r.bookmarked,
      rev: r.rev,
      replyTo: (r.reply_to as number | null) ?? null,
      dupe: !!r.dupe || !!r.name_dupe,
      dupeKey: r.dupe || r.name_dupe ? (r.dupe_key as string) : null,
    }
    units.push(u)
    if (gid) byGroup.set(gid, u)
  }
  for (const u of units) u.ids.sort((a, b) => a - b)
  // Album items in their original order (the query reads newest first).
  for (const u of units) if (u.ids.length > 1) u.ids.sort((a, b) => a - b)
  return units
}

function ledgerCsv(): string {
  const channel = String(cfg.targetGroupId).replace(/^-100/, '')
  const rows = db
    .query(
      `SELECT j.id, j.kind, j.msg_ids, j.new_ids, j.state, j.created, j.updated, t.title AS topic
       FROM jobs j LEFT JOIN topics t ON t.id = j.topic_id WHERE j.kind != 'undo' ORDER BY j.id`,
    )
    .all() as { id: number; kind: string; msg_ids: string; new_ids: string | null; state: string; created: number; updated: number; topic: string | null }[]
  const esc = (v: unknown) => `"${String(v ?? '').replaceAll('"', '""')}"`
  const lines = [['job', 'action', 'saved_ids', 'topic', 'state', 'copy_links', 'decided', 'finished'].join(',')]
  for (const r of rows) {
    const links = r.new_ids ? (JSON.parse(r.new_ids) as number[]).map((n) => `https://t.me/c/${channel}/${n}`).join(' ') : ''
    lines.push(
      [r.id, r.kind, JSON.parse(r.msg_ids).join(' '), r.topic, r.state, links, new Date(r.created).toISOString(), new Date(r.updated).toISOString()]
        .map(esc)
        .join(','),
    )
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------- http
const ffmpeg = Bun.which('ffmpeg')
const json = (data: unknown, status = 200) => Response.json(data, { status })
const { hosts: allowedHosts, origins: allowedOrigins } = hostRules(cfg.port, cfg.dev)
const dist = resolve(import.meta.dir, '../dist')

function errorResponse(e: unknown): Response {
  if (e instanceof FloodError) return json({ error: `Telegram asked us to wait ${e.seconds}s.`, code: 'FLOOD_WAIT', seconds: e.seconds }, 429)
  if (e instanceof TgError) return json({ error: e.code, code: e.code }, 400)
  return json({ error: (e as Error).message ?? String(e) }, 500)
}

const server = Bun.serve({
  hostname: BIND,
  port: cfg.port,
  idleTimeout: 255,
  async fetch(req) {
    const url = new URL(req.url)
    // DNS-rebinding and cross-site protection: only our own host and origin may talk to the API.
    if (!allowedHosts.has(req.headers.get('host') ?? '')) return new Response('Forbidden host', { status: 403 })
    const origin = req.headers.get('origin')
    if (origin && !allowedOrigins.has(origin)) return new Response('Forbidden origin', { status: 403 })

    if (!url.pathname.startsWith('/api/')) {
      if (!existsSync(dist)) return new Response('UI not built. Run `bun run build` or use `bun run dev:ui`.', { status: 503 })
      if (url.pathname.includes('..')) return new Response('Not found', { status: 404 })
      const file = Bun.file(join(dist, url.pathname === '/' ? 'index.html' : url.pathname))
      if (url.pathname.endsWith('.webmanifest') && (await file.exists())) return new Response(file, { headers: { 'content-type': 'application/manifest+json' } })
      return new Response((await file.exists()) ? file : Bun.file(join(dist, 'index.html')))
    }

    const body = async <T>() => (req.method === 'POST' ? ((await req.json()) as T) : ({} as T))
    const p = url.pathname
    try {
      if (p === '/api/state') return json(statePayload())
      // Where this message can be opened in Telegram: its copy in your group, the original post, and Saved.
      const links_ = /^\/api\/links\/(\d+)$/.exec(p)
      if (links_) {
        const id = Number(links_[1])
        const m = db.query('SELECT origin_peer, origin_msg FROM messages WHERE id = ?').get(id) as { origin_peer: string | null; origin_msg: number | null } | null
        if (!m) return json({ error: 'Not found' }, 404)
        const group = String(cfg.targetGroupId).replace(/^-100/, '')
        const job = db.query(`SELECT j.new_ids, j.topic_id FROM jobs j JOIN actions a ON a.id = j.action_id
          WHERE j.kind = 'move' AND j.new_ids IS NOT NULL AND a.undone = 0 AND (',' || replace(replace(replace(j.msg_ids, '[', ''), ']', ''), ' ', '') || ',') LIKE ? ORDER BY j.id DESC LIMIT 1`).get(`%,${id},%`) as { new_ids: string; topic_id: number | null } | null
        const copyId = job ? (JSON.parse(job.new_ids) as number[])[0] : null
        const copy = copyId ? `https://t.me/c/${group}/${job!.topic_id && job!.topic_id !== 1 ? `${job!.topic_id}/` : ''}${copyId}` : null
        const source = m.origin_peer?.startsWith('-100') && m.origin_msg ? `https://t.me/c/${m.origin_peer.slice(4)}/${m.origin_msg}` : null
        const me = tg?.meId
        const saved = me ? `tg://openmessage?user_id=${me}&message_id=${id}` : null
        return json({ copy, source, saved })
      }
      // One message's full text with its Telegram formatting (bold, links behind words, quotes...), for the preview.
      const msg_ = /^\/api\/message\/(\d+)$/.exec(p)
      if (msg_) {
        const r = db.query('SELECT text, entities FROM messages WHERE id = ?').get(Number(msg_[1])) as { text: string; entities: string } | null
        if (!r) return json({ error: 'Not found' }, 404)
        return json({ text: r.text, entities: JSON.parse(r.entities || '[]') })
      }
      if (p === '/api/events') {
        let client: Client
        let ping: ReturnType<typeof setInterval>
        const stream = new ReadableStream({
          start(controller) {
            const enc = new TextEncoder()
            const rev = Number(url.searchParams.get('rev') ?? 0)
            client = { rev, send: (s) => controller.enqueue(enc.encode(s)) }
            clients.add(client)
            ping = setInterval(() => client.send(': ping\n\n'), 20_000)
            emit()
          },
          cancel() {
            clearInterval(ping)
            clients.delete(client)
          },
        })
        return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } })
      }
      if (p === '/api/items') {
        const rev = (db.query("SELECT value FROM kv WHERE key = 'rev'").get() as { value: string }).value
        return json({ rev: Number(rev), items: itemsPayload() })
      }
      if (p === '/api/dialogs') return json(dialogsPayload())
      if (p === '/api/topics/describe' && req.method === 'POST') {
        const { id, description, removeOld } = await body<{ id: number; description: string; removeOld?: number[] }>()
        if (!String(description ?? '').trim()) return json({ error: 'Description is empty' }, 400)
        if (tg && removeOld?.length) await tg.deleteFromGroup(removeOld) // clear duplicate notes
        return json({ id, noteId: await describeTopic(id, description) })
      }
      if (p === '/api/topics/icon' && req.method === 'POST') {
        const { id, iconEmojiId } = await body<{ id: number; iconEmojiId: string | null }>()
        if (tg) await tg.setTopicIcon(id, iconEmojiId)
        db.query('UPDATE topics SET icon_emoji = ? WHERE id = ?').run(iconEmojiId, id)
        return json({ id, iconEmojiId })
      }
      if (p === '/api/topics/dedupe' && req.method === 'POST') {
        // Delete extra copies of each topic's description, keeping the recorded (pinned) one.
        const rows = db.query('SELECT id, description, note_id FROM topics WHERE note_id IS NOT NULL').all() as { id: number; description: string; note_id: number }[]
        const removed: Record<number, number[]> = {}
        for (const r of rows) {
          if (!tg) break
          const title = (db.query('SELECT title FROM topics WHERE id = ?').get(r.id) as { title: string } | null)?.title
          const same = (t: string) => t.trim() === r.description.trim() || t.trim() === `${title}\n${r.description.trim()}`
          const extra = (await tg.ownTopicTexts(r.id)).filter((m) => m.id !== r.note_id && same(m.text)).map((m) => m.id)
          if (extra.length) {
            await tg.deleteFromGroup(extra)
            removed[r.id] = extra
          }
          await new Promise((ok) => setTimeout(ok, 1500))
        }
        return json({ removed })
      }
      if (p === '/api/topics/rename' && req.method === 'POST') {
        const { id, title } = await body<{ id: number; title: string }>()
        const clean = String(title ?? '').trim().slice(0, 128)
        if (!clean) return json({ error: 'Topic name is empty' }, 400)
        if (tg) await tg.renameTopic(id, clean)
        db.query('UPDATE topics SET title = ? WHERE id = ?').run(clean, id)
        return json({ id, title: clean })
      }
      if (p === '/api/topics/delete' && req.method === 'POST') {
        const { id } = await body<{ id: number }>()
        if (id === 1) return json({ error: 'General cannot be deleted' }, 400)
        const used = db.query("SELECT COUNT(*) AS n FROM messages WHERE topic_id = ? AND status NOT IN ('pending', 'kept')").get(id) as { n: number }
        const jobs = db.query('SELECT COUNT(*) AS n FROM jobs WHERE topic_id = ?').get(id) as { n: number }
        if (used.n || jobs.n) return json({ error: 'This topic already has moved messages; it was not deleted' }, 409)
        if (tg) await tg.deleteTopic(id)
        db.query('DELETE FROM topics WHERE id = ?').run(id)
        return json({ id, deleted: true })
      }
      if (p === '/api/topics') {
        if (req.method === 'POST') {
          const { title, iconColor, description, iconEmojiId } = await body<{ title: string; iconColor: number; description?: string; iconEmojiId?: string | null }>()
          const clean = title.trim().slice(0, 128)
          if (!clean) return json({ error: 'Topic name is empty' }, 400)
          const id = tg ? await tg.createTopic(clean, iconColor, iconEmojiId) : 100 + (db.query('SELECT COUNT(*) AS n FROM topics').get() as { n: number }).n
          db.query('INSERT OR REPLACE INTO topics (id, title, icon_color, icon_emoji, last_used) VALUES (?, ?, ?, ?, ?)').run(id, clean, iconColor, iconEmojiId ?? null, Date.now())
          if (description?.trim()) await describeTopic(id, description)
          return json({ id, title: clean, iconColor })
        }
        if (url.searchParams.get('refresh')) await syncTopics()
        // The Keeps bin is a safety net, not a place to file things: keep it out of every topic list.
        const bin = Number(kvGet(db, 'bin_topic') ?? 0)
        return json(db.query('SELECT id, title, icon_color AS iconColor, closed, last_used AS lastUsed, description, icon_emoji AS iconEmojiId FROM topics WHERE id != ? ORDER BY last_used DESC, title').all(bin))
      }
      if (p === '/api/bin') {
        // Safety copies of deleted messages that undo would otherwise have no way to bring back.
        const bin = Number(kvGet(db, 'bin_topic') ?? 0)
        const rows = bin ? (db.query("SELECT new_ids, state FROM jobs WHERE kind = 'delete' AND topic_id = ? AND new_ids IS NOT NULL").all(bin) as { new_ids: string; state: string }[]) : []
        const done = rows.filter((r) => r.state === 'done')
        if (req.method === 'POST') {
          // Empty: remove copies whose delete is finished. Those deletes can no longer be undone.
          const ids = done.flatMap((r) => JSON.parse(r.new_ids) as number[])
          for (let i = 0; i < ids.length; i += 100) await gateway.deleteFromGroup(ids.slice(i, i + 100))
          db.query("UPDATE jobs SET new_ids = NULL WHERE kind = 'delete' AND topic_id = ? AND state = 'done'").run(bin)
          return json({ removed: ids.length })
        }
        return json({ copies: done.reduce((n, r) => n + (JSON.parse(r.new_ids) as number[]).length, 0), waiting: rows.length - done.length })
      }
      if (p === '/api/suggest') return json(suggest(db, Number(url.searchParams.get('id'))))
      if (p === '/api/attention') return json(pipeline.attention())
      if (p === '/api/setup') return json(tg ? await tg.setupCheck() : { ok: true, items: [{ label: 'Demo mode: synthetic data, no Telegram account', ok: true, detail: '' }] })
      if (p === '/api/ledger.csv')
        return new Response(ledgerCsv(), { headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="tg-saved-ledger.csv"' } })

      // A few still frames from a long video, read with ffmpeg through our own range-streaming route,
      // so only the bytes around each frame are fetched from Telegram, never the whole file.
      const frame_ = /^\/api\/media\/(\d+)\/frame\/([0-4])$/.exec(p)
      if (frame_) {
        if (demo || !ffmpeg) return new Response(null, { status: 404 })
        const id = Number(frame_[1]), n = Number(frame_[2])
        const file = join(cfg.dataDir, 'cache', `${id}-frame${n}.jpg`)
        if (!existsSync(file)) {
          const row = db.query('SELECT duration FROM messages WHERE id = ?').get(id) as { duration: number | null } | null
          if (!row?.duration) return new Response(null, { status: 404 })
          const at = (row.duration * (0.08 + n * 0.21)).toFixed(1)
          const proc = Bun.spawn([ffmpeg, '-v', 'error', '-ss', at, '-i', `http://127.0.0.1:${server.port}/api/media/${id}/full`, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', '-y', file], { stdout: 'ignore', stderr: 'pipe' })
          const timer = setTimeout(() => proc.kill(), 45_000)
          await proc.exited
          clearTimeout(timer)
          if (!existsSync(file)) return new Response(null, { status: 502 })
        }
        return new Response(Bun.file(file, { type: 'image/jpeg' }), { headers: { 'cache-control': 'private, max-age=86400' } })
      }
      const media_ = /^\/api\/media\/(\d+)\/(stripped|thumb|preview|full)$/.exec(p)
      if (media_) {
        const id = Number(media_[1])
        if (demo) {
          if (media_[2] === 'stripped') return new Response(null, { status: 404 })
          return new Response(demoImage(id, media_[2]!), { headers: { 'content-type': 'image/svg+xml' } })
        }
        return await media!.serve(id, media_[2] as Variant, req)
      }
      if (p === '/api/topic-icons') {
        const list = await topicIcons()
        return json(list.map((i) => ({ id: i.id, emoji: i.emoji, mime: i.ref.mime, thumbs: i.ref.thumbs.map((t) => t.type) })))
      }
      const icon = /^\/api\/topic-icon\/(\d+)$/.exec(p)
      if (icon) return await serveTopicIcon(icon[1]!)
      const avatar = /^\/api\/avatar\/(.+)$/.exec(p)
      if (avatar) {
        const peer = decodeURIComponent(avatar[1]!)
        if (!/^-?\d+$/.test(peer)) return new Response(null, { status: 404 })
        // The real photo, cached on disk: served at once, refreshed in the background when older
        // than 30 minutes and someone looks at it. Only the blurry placeholder until the first download.
        const file = join(cfg.dataDir, 'cache', 'avatars', `${peer}.jpg`)
        const fresh = existsSync(file) && Date.now() - Bun.file(file).lastModified < 30 * 60_000
        if (tg && !fresh) {
          const job = refreshAvatar(peer, file)
          // First look: wait briefly for the real photo, else show the placeholder and let it arrive.
          if (!existsSync(file)) await Promise.race([job, Bun.sleep(2500)])
        }
        if (existsSync(file) && Bun.file(file).size > 0) return new Response(Bun.file(file, { type: 'image/jpeg' }), { headers: { 'cache-control': 'private, max-age=1800' } })
        const row = db.query('SELECT stripped FROM dialogs WHERE peer = ?').get(peer) as { stripped: Uint8Array | null } | null
        if (!row?.stripped) return new Response(null, { status: 404 })
        const { strippedPhotoToJpg } = await import('@mtcute/core/utils.js')
        // The blurry placeholder is never cached by the browser, so the real photo replaces it next time.
        return new Response(new Uint8Array(strippedPhotoToJpg(row.stripped)), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } })
      }

      if (p === '/api/progress') {
        // Decisions per local day over the last 14 days, from the action log (undone actions don't count).
        const since = Date.now() - 14 * 86_400_000
        const acts = db.query("SELECT kind, msg_ids, created FROM actions WHERE undone = 0 AND kind IN ('move','delete','keep') AND created >= ?").all(since) as { kind: string; msg_ids: string; created: number }[]
        const tz = Number(url.searchParams.get('tz') ?? 0) // minutes, as Date.getTimezoneOffset()
        const dayOf = (ms: number) => new Date(ms - tz * 60_000).toISOString().slice(0, 10)
        const perDay = new Map<string, number>()
        for (const a of acts) perDay.set(dayOf(a.created), (perDay.get(dayOf(a.created)) ?? 0) + (JSON.parse(a.msg_ids) as unknown[]).length)
        const days = Array.from({ length: 14 }, (_, i) => dayOf(Date.now() - (13 - i) * 86_400_000)).map((d) => ({ day: d, n: perDay.get(d) ?? 0 }))
        const remaining = (db.query("SELECT COUNT(*) AS n FROM messages WHERE status = 'pending'").get() as { n: number }).n
        const total = (db.query("SELECT COUNT(*) AS n FROM messages WHERE status NOT IN ('restored','external')").get() as { n: number }).n
        const active = days.slice(-7).filter((d) => d.n > 0)
        const pace = active.length ? Math.round(active.reduce((a, d) => a + d.n, 0) / active.length) : 0
        const chats = db.query("SELECT d.title, d.peer, d.kind, d.stripped IS NOT NULL AS hasPhoto, COUNT(*) AS n FROM messages m JOIN dialogs d ON d.peer = m.saved_peer WHERE m.status = 'pending' GROUP BY m.saved_peer ORDER BY n DESC LIMIT 5").all()
        const topics = db.query("SELECT t.title, t.icon_color AS iconColor, COUNT(*) AS n FROM messages m JOIN topics t ON t.id = m.topic_id WHERE m.status IN ('done','grace','queued','moving') GROUP BY m.topic_id ORDER BY n DESC LIMIT 6").all()
        return json({ days, remaining, total, pace, etaDays: pace ? Math.ceil(remaining / pace) : null, chats, topics })
      }
      if (p === '/api/rules') return json(listRules(db))
      if (p === '/api/rules/candidates') return json(candidates(db))
      if (p === '/api/clusters') {
        // Groups of unsorted messages that share a site, file-name pattern or source, with their move units,
        // so a whole group can be filed in one go (and undone like any move).
        const topicTitle = db.query('SELECT title FROM topics WHERE id = ?')
        return json(
          candidates(db)
            .slice(0, 12)
            .map((c) => {
              const ids = matches(db, c)
              const sample = ids.length
                ? (db.query(`SELECT id, kind, text, file_name AS fileName, link_title AS linkTitle FROM messages WHERE id IN (${ids.slice(0, 4).map(() => '?').join(',')})`).all(...ids.slice(0, 4)) as unknown[])
                : []
              const t = c.topicId ? (topicTitle.get(c.topicId) as { title: string } | null) : null
              return { ...c, ids, units: unitsOf(db, ids), sample, topicTitle: t?.title ?? null }
            })
            .filter((c) => c.ids.length > 0),
        )
      }
      if (p === '/api/rules/add' && req.method === 'POST') {
        const r = await body<{ kind: RuleKind; value: string; topicId: number; mode: RuleMode }>()
        if (!['site', 'name', 'author'].includes(r.kind) || !RULE_MODES.includes(r.mode) || !r.value) return json({ error: 'Bad rule' }, 400)
        if (r.mode === 'delete') r.topicId = 0
        else if (!db.query('SELECT 1 FROM topics WHERE id = ?').get(r.topicId)) return json({ error: 'Unknown topic' }, 400)
        const { id } = db.query('INSERT OR REPLACE INTO rules (kind, value, topic_id, mode, created) VALUES (?, ?, ?, ?, ?) RETURNING id').get(r.kind, r.value, r.topicId, r.mode, Date.now()) as { id: number }
        const moved = r.mode === 'auto' ? applyRule(id) : 0
        return json({ id, moved })
      }
      if (p === '/api/rules/apply' && req.method === 'POST') return json({ moved: applyRule((await body<{ id: number }>()).id) })
      if (p === '/api/rules/mode' && req.method === 'POST') {
        const { id, mode } = await body<{ id: number; mode: RuleMode }>()
        const changed = db.query("UPDATE rules SET mode = ? WHERE id = ? AND mode != 'delete'").run(mode === 'auto' ? 'auto' : 'review', id).changes
        return json({ moved: changed && mode === 'auto' ? applyRule(id) : 0 })
      }
      if (p === '/api/rules/delete' && req.method === 'POST') {
        db.query('DELETE FROM rules WHERE id = ?').run((await body<{ id: number }>()).id)
        return json({ ok: true })
      }
      if (p === '/api/rules/dismiss' && req.method === 'POST') {
        const { kind, value } = await body<{ kind: string; value: string }>()
        db.query('INSERT OR IGNORE INTO rule_dismissed (kind, value) VALUES (?, ?)').run(kind, value)
        return json({ ok: true })
      }
      if (p === '/api/settings/drop-author' && req.method === 'POST') {
        pipeline.setDropAuthor(!!(await body<{ on: boolean }>()).on)
        return json({ on: pipeline.dropAuthor() })
      }
      if (p === '/api/ai/check') return json(demo ? [] : await checkKeys())
      if (p === '/api/env' && req.method === 'POST') {
        // Edit .env from Settings. Empty secret = unchanged; "-" clears a value. Values are never logged.
        if (demo) return json({ error: 'Not available in the demo' }, 400)
        const input = await body<Record<string, string>>()
        const values: Record<string, string> = {}
        for (const f of ENV_FIELDS) {
          if (!(f.key in input)) continue
          const v = String(input[f.key]).trim()
          if (v === '' && f.secret) continue
          if (v === '-') {
            if (f.key.startsWith('TG_') || f.key === 'TARGET_GROUP_ID') return json({ error: `${f.label} can't be empty` }, 400)
            values[f.key] = ''
            continue
          }
          if (v === '' || v === (process.env[f.key] ?? '')) continue
          const ok = f.check(v)
          if (ok !== true) return json({ error: `${f.label}: ${ok}`, field: f.key }, 400)
          values[f.key] = v
        }
        if (values.AI_API_KEYS !== undefined && process.env.GROQ_API) values.GROQ_API = '' // one place for keys from now on
        writeEnv(values)
        const restart = ENV_FIELDS.some((f) => f.key in values && !f.live)
        emit()
        return json({ saved: Object.keys(values).filter((k) => k !== 'GROQ_API'), restart })
      }
      if (p === '/api/env') {
        const keyOf = (k: string) => process.env[k] ?? (k === 'AI_API_KEYS' ? process.env.GROQ_API : undefined)
        return json({
          demo,
          ai: { ...aiConfig(), keys: aiKeys().length },
          presets: Object.fromEntries(Object.entries(AI_PRESETS).map(([k, v]) => [k, { label: v.label, model: v.model, visionModel: v.visionModel }])),
          fields: ENV_FIELDS.map((f) => {
            const v = keyOf(f.key)
            return {
              key: f.key, group: f.group, label: f.label, secret: f.secret, live: f.live, set: !!v,
              // Secrets never leave the server: only that they're set and their last 4 characters.
              value: f.secret ? '' : (v ?? ''),
              hint: f.secret && v ? (f.key === 'AI_API_KEYS' ? v.split(',').map((k) => '…' + k.trim().slice(-4)).join(', ') : '…' + v.slice(-4)) : '',
            }
          }),
        })
      }
      if (p === '/api/refresh') return json({ count: await refreshSaved() })
      if (p === '/api/backup' && req.method === 'POST') return json({ file: (backup(true) ?? '').split('/').pop(), dir: backupDir })
      if (p === '/api/backup') return json({ last: lastBackup(), dir: backupDir })
      if (p === '/api/cache' && req.method === 'POST') return json(media?.clearCache() ?? { bytes: 0, files: 0 })
      if (p === '/api/cache') return json({ ...(media?.cacheSize() ?? { bytes: 0, files: 0 }), device: hostDevice() })
      if (p === '/api/group/photo' && req.method !== 'POST') {
        // The current group's photo as Telegram has it now (read back after a change).
        if (demo || !tg) return new Response(null, { status: 204 })
        const bytes = await tg.groupPhoto()
        return bytes ? new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store' } }) : new Response(null, { status: 204 })
      }
      if (req.method !== 'POST') return json({ error: 'Not found' }, 404)
      // ---- writes
      if (p === '/api/group/photo') {
        // Sets the photo of the group Keeps already sorts into. A PNG/JPEG data URL (at most ~2 MB).
        const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String((await body<{ dataUrl?: string }>()).dataUrl ?? ''))
        if (!m || m[2]!.length > 2_800_000) return json({ error: 'The photo must be a PNG or JPEG under 2 MB.' }, 400)
        if (demo) return json({ ok: true })
        try {
          await tg!.setGroupPhoto(Buffer.from(m[2]!, 'base64'))
        } catch (e) {
          return json({ error: `Telegram could not set the photo: ${String((e as Error)?.message ?? e)}` }, 400)
        }
        return json({ ok: true })
      }
      if (p === '/api/auth/phone') {
        const phone = String((await body<{ phone: string }>()).phone ?? '')
        if (!/^\+?\d[\d\s()-]{6,}$/.test(phone.trim())) return json({ error: 'That phone number does not look right. Start with + and the country code, like +44 7700 900123.', code: 'phone_invalid' }, 400)
        try { return json({ state: await tg!.sendCode(phone) }) } catch (e) { return authError(e) }
      }
      if (p === '/api/auth/resend') {
        try { return json({ state: await tg!.resendCode() }) } catch (e) { return authError(e) }
      }
      if (p === '/api/auth/restart') return json({ state: tg!.restartLogin() })
      if (p === '/api/auth/code') {
        const code = String((await body<{ code: string }>()).code ?? '').replace(/\D/g, '')
        if (code.length < 5) return json({ error: 'The code is 5 or 6 digits. Check the message from Telegram.', code: 'code_short' }, 400)
        try {
          const state = await tg!.signIn(code)
          if (state === 'ready') void onReady()
          return json({ state })
        } catch (e) { return authError(e) }
      }
      if (p === '/api/auth/password') {
        try {
          const state = await tg!.checkPassword((await body<{ password: string }>()).password)
          if (state === 'ready') void onReady()
          return json({ state })
        } catch (e) { return authError(e) }
      }
      if (p === '/api/group/create') {
        // First run: Keeps makes the forum group itself. The photo arrives as a PNG/JPEG data URL (at most ~2 MB).
        const { title, photo } = await body<{ title?: string; photo?: string }>()
        const name = String(title ?? '').trim()
        if (!name || name.length > 128) return json({ error: 'Give the group a name (up to 128 characters).' }, 400)
        const m = photo ? /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(photo) : null
        if (photo && (!m || m[2]!.length > 2_800_000)) return json({ error: 'The photo must be a PNG or JPEG under 2 MB.' }, 400)
        if (demo) return json({ id: cfg.targetGroupId })
        let id: number
        try {
          id = await tg!.createGroup(name, m ? Buffer.from(m[2]!, 'base64') : undefined)
        } catch (e) {
          const msg = String((e as Error)?.message ?? e)
          // Telegram caps how many groups and channels one account can be in (about 500).
          if (/CHANNELS_TOO_MUCH/i.test(msg))
            return json({ code: 'too_many_groups', error: "You're in as many groups and channels as Telegram allows. Leave one in Telegram, then try again." }, 400)
          const wait = /FLOOD_WAIT_(\d+)/.exec(msg)
          if (wait) return json({ error: `Telegram asks Keeps to wait ${wait[1]} seconds before making a group. Try again after that.` }, 429)
          return json({ error: `Telegram could not make the group: ${msg}` }, 400)
        }
        writeEnv({ TARGET_GROUP_ID: String(id) })
        await syncTopics().catch(() => {})
        emit()
        return json({ id })
      }
      if (p === '/api/group/use') {
        // Or point Keeps at a forum group you already have.
        const id = String((await body<{ groupId?: string }>()).groupId ?? '').trim()
        if (!/^-100\d{5,}$/.test(id)) return json({ error: 'Group ID starts with -100, followed by digits.' }, 400)
        if (demo) return json({ id: cfg.targetGroupId })
        tg!.useGroup(Number(id))
        try {
          await syncTopics()
        } catch (e) {
          tg!.useGroup(0)
          return json({ error: `Keeps could not open that group: ${(e as Error).message}` }, 400)
        }
        writeEnv({ TARGET_GROUP_ID: id })
        emit()
        return json({ id: Number(id) })
      }
      if (p === '/api/index') {
        void indexer?.run()
        return json({ ok: true })
      }
      if (p === '/api/ai/describe' && req.method === 'POST') {
        // Suggest a topic description from its name, what's already in it, or the message about to go in.
        const { title, topicId, messageId } = await body<{ title: string; topicId?: number; messageId?: number }>()
        if (!title?.trim()) return json({ error: 'Name the topic first' }, 400)
        const examples = topicId
          ? (db.query("SELECT COALESCE(NULLIF(link_title,''), file_name, substr(text, 1, 120), kind) AS t FROM messages WHERE topic_id = ? AND status IN ('done','grace','queued','moving') ORDER BY rev DESC LIMIT 10").all(topicId) as { t: string }[]).map((x) => x.t)
          : []
        if (messageId) examples.unshift(describe(messageId))
        try {
          return json({ description: await describeTopicText(aiKeys(), title.trim(), examples) })
        } catch (e) {
          return json({ error: (e as Error).message }, 502)
        }
      }
      if (p === '/api/ai/ask' && req.method === 'POST') {
        // Only when asked from Cmd+K. Answers from this index and these settings, nothing else.
        const { question } = await body<{ question: string }>()
        if (!question?.trim()) return json({ error: 'Ask a question' }, 400)
        try {
          return json(await askKeeps(aiKeys(), askFacts(question), question))
        } catch (e) {
          return json({ error: (e as Error).message }, 502)
        }
      }
      if (p === '/api/groq/topic' && req.method === 'POST') {
        // Only on request. One message (with its picture), or a whole suggested rule's messages.
        const q = await body<{ id?: number; kind?: RuleKind; value?: string }>()
        const ids = q.id ? [q.id] : q.kind && q.value ? matches(db, { kind: q.kind, value: q.value }).slice(0, 8) : []
        if (!ids.length) return json({ error: 'Nothing to suggest for' }, 400)
        try {
          return json(await suggestTopic(aiKeys(), topicContext(), ids.map(describe), q.id ? await pictureOf(q.id) : null))
        } catch (e) {
          return json({ error: (e as Error).message }, 502)
        }
      }
      if (p === '/api/resourceize' && req.method === 'POST') {
        // Only called when the Resource switch is on in the interface.
        const { id, image } = await body<{ id: number; image?: string | null }>()
        const row = db.query('SELECT kind, text, file_name, link_url, link_title, link_site FROM messages WHERE id = ?').get(id) as {
          kind: string; text: string; file_name: string | null; link_url: string | null; link_title: string | null; link_site: string | null
        } | null
        if (!row) return json({ error: 'Message not found' }, 404)
        if (image && (!/^data:image\/(png|jpeg|webp|gif);base64,/.test(image) || image.length > 6_000_000)) return json({ error: 'Pasted image must be PNG, JPEG, WebP or GIF under about 4 MB' }, 400)
        // No pasted image: let the model look at the message's own picture.
        const seen = image ?? (await pictureOf(id))
        try {
          const draft = await writeResource(aiKeys(), {
            // A plain note gets tidied; anything else (link, file, photo...) is a resource.
            kind: row.kind === 'text' && !row.link_url ? 'text' : 'resource',
            what: row.kind, fileName: row.file_name,
            url: row.link_url, linkTitle: row.link_title, linkSite: row.link_site, text: row.text,
            imageDataUrl: seen,
          })
          return json(draft)
        } catch (e) {
          return json({ error: (e as Error).message }, 502)
        }
      }
      if (p === '/api/move') {
        const { units, topicId, note } = await body<{ units: number[][]; topicId: number; note?: string }>()
        const t = db.query('SELECT title FROM topics WHERE id = ?').get(topicId) as { title: string } | null
        if (!t) return json({ error: 'Unknown topic' }, 400)
        return json({ actionId: pipeline.move(units, topicId, t.title, note) })
      }
      if (p === '/api/delete') {
        const { units, confirmed } = await body<{ units: number[][]; confirmed?: boolean }>()
        return json({ actionId: pipeline.remove(units, !!confirmed) })
      }
      if (p === '/api/bookmark') {
        const { ids, on } = await body<{ ids: number[]; on: boolean }>()
        if (!ids.length) return json({ ok: true })
        const marks = ids.map(() => '?').join(',')
        db.query(`UPDATE messages SET bookmarked = ?, status = status WHERE id IN (${marks})`).run(on ? 1 : 0, ...ids)
        // Not deleting any more: Review items go back to undecided when unbookmarked.
        if (!on) db.query(`UPDATE messages SET status = 'pending' WHERE status = 'review' AND id IN (${marks})`).run(...ids)
        // Already copied to a topic: pin the copy now.
        if (on) {
          const jobs = db
            .query(`SELECT DISTINCT j.new_ids FROM jobs j, json_each(j.msg_ids) e WHERE j.kind = 'move' AND j.state IN ('grace', 'deleting', 'done') AND e.value IN (${marks})`)
            .all(...ids) as { new_ids: string | null }[]
          for (const j of jobs) {
            const first = (JSON.parse(j.new_ids ?? '[]') as number[])[0]
            if (first) void pipeline.pin(first).catch(() => {})
          }
        }
        emit()
        return json({ ok: true })
      }
      if (p === '/api/keep') return json({ actionId: pipeline.keep((await body<{ ids: number[] }>()).ids) })
      if (p === '/api/dry-run') {
        const on = !!(await body<{ on: boolean }>()).on
        pipeline.setDryRun(on)
        kvSet(db, 'dry_run', on ? '1' : '0')
        return json({ dryRun: on })
      }
      if (p === '/api/undo') return json({ undone: pipeline.undo((await body<{ messageId?: number }>()).messageId) })
      if (p === '/api/retry') return json({ ok: pipeline.retry((await body<{ jobId: number }>()).jobId) })
      if (p === '/api/dismiss') return json({ ok: pipeline.dismiss((await body<{ jobId: number }>()).jobId) })
      return json({ error: 'Not found' }, 404)
    } catch (e) {
      return errorResponse(e)
    }
  },
})

const uiPort = cfg.dev ? 5173 : server.port
const link = `http://127.0.0.1:${uiPort}`
console.log(`\n  Tg-Saved Sorter${demo ? ' (demo, synthetic data)' : ''}${pipeline.summary().dryRun ? ' (DRY RUN: nothing is deleted)' : ''}\n  Open: ${link}\n`)
// Let the desktop launcher find this run's address (owner-only file, removed on exit).
const linkFile = join(cfg.dataDir, demo ? 'demo-link' : 'current-link')
await Bun.write(linkFile, link)
chmodSync(linkFile, 0o600)
const cleanup = () => {
  for (const f of [linkFile, lockFile])
    try {
      unlinkSync(f)
    } catch {}
}
process.on('exit', cleanup)
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => process.exit(0))
openBrowser(link)

/** What the computer running Keeps is called in plain words, for "kept on your Mac". Unknown: just "device". */
function hostDevice(): string {
  switch (process.platform as string) {
    case 'darwin': return 'Mac'
    case 'win32': return 'PC'
    case 'linux': return process.env.ANDROID_ROOT || process.env.PREFIX?.includes('com.termux') ? 'phone' : 'computer'
    case 'android': return 'phone'
    default: return 'device'
  }
}

/** Telegram's sign-in errors in plain words, each with a code the sign-in screen can act on. */
function authError(e: unknown): Response {
  const err = mapError(e)
  if (err instanceof FloodError) {
    const mins = Math.ceil(err.seconds / 60)
    return json({ error: `Too many tries. Telegram asks you to wait ${err.seconds < 120 ? `${err.seconds} seconds` : `about ${mins} minutes`} before trying again.`, code: 'flood', seconds: err.seconds }, 429)
  }
  const text = err.message
  const say = (error: string, code: string) => json({ error, code }, 400)
  if (/PHONE_CODE_INVALID|PHONE_CODE_EMPTY/.test(text)) return say('That code is not right. Check the newest message from Telegram and try again.', 'code_invalid')
  if (/PHONE_CODE_EXPIRED/.test(text)) return say('That code has expired. Send a new one.', 'code_expired')
  if (/PASSWORD_HASH_INVALID/.test(text)) return say('Wrong password. It is your Telegram cloud password (two-step verification).', 'password_invalid')
  if (/PHONE_NUMBER_INVALID|PHONE_NUMBER_UNOCCUPIED/.test(text)) return say('Telegram does not know this number. Check it, starting with + and the country code.', 'phone_invalid')
  if (/PHONE_NUMBER_BANNED|USER_DEACTIVATED/.test(text)) return say('Telegram has blocked this number, so Keeps cannot sign in with it.', 'phone_banned')
  if (/PHONE_NUMBER_FLOOD|PHONE_PASSWORD_FLOOD/.test(text)) return say('Too many tries for this number. Wait a while, then try again.', 'flood')
  if (/API_ID_INVALID|API_ID_PUBLISHED_FLOOD/.test(text)) return say('Telegram did not accept the API ID and hash. Check them on my.telegram.org.', 'api_invalid')
  if (/AUTH_RESTART|PHONE_CODE_HASH_EMPTY|SESSION_EXPIRED/.test(text)) return say('Telegram asked to start over. Send a new code.', 'code_expired')
  if (/timed? ?out|ECONN|network|fetch failed/i.test(text)) return say('Could not reach Telegram. Check your internet connection and try again.', 'network')
  return say(`Telegram could not sign in: ${text}`, 'unknown')
}
