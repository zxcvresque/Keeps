import type { Database } from 'bun:sqlite'

/**
 * Auto-sort rules. A rule matches unsorted messages by link site, file-name pattern or forwarded-from
 * author and sends them to one topic, either straight away ("auto") or after a look ("review"),
 * or collects them for deletion ("delete", always reviewed first, never applied on new saves).
 */
export type RuleKind = 'site' | 'name' | 'author'
export type RuleMode = 'auto' | 'review' | 'delete'
export const RULE_MODES: RuleMode[] = ['auto', 'review', 'delete']
export interface Rule { id: number; kind: RuleKind; value: string; topicId: number; mode: RuleMode; created: number }

const MIN_REPEATS = 5

export function migrateRules(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, value TEXT NOT NULL,
      topic_id INTEGER NOT NULL, mode TEXT NOT NULL, created INTEGER NOT NULL, UNIQUE(kind, value)
    );
    CREATE TABLE IF NOT EXISTS rule_dismissed (kind TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (kind, value));
  `)
  // Rules saved with the old letters-only name pattern ("grp …") get today's exact one ("grp7…").
  const old = db.query("SELECT id, value FROM rules WHERE kind = 'name'").all() as { id: number; value: string }[]
  if (!old.length) return
  const names = db.query('SELECT DISTINCT file_name FROM messages WHERE file_name IS NOT NULL').all() as { file_name: string }[]
  for (const r of old) {
    const now = new Set(names.filter((n) => legacyNamePattern(n.file_name) === r.value).map((n) => namePattern(n.file_name)).filter(Boolean))
    if (now.size === 1) {
      const v = [...now][0]!
      if (v !== r.value) db.query('UPDATE OR IGNORE rules SET value = ? WHERE id = ?').run(v, r.id)
    }
  }
}

interface Row { id: number; grouped_id: string | null; link_url: string | null; file_name: string | null; fwd_author: string | null; status: string; topic_id: number | null }

function host(url: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url.startsWith('http') ? url : 'https://' + url).hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    return null
  }
}

/** "image_2022-12-11_20-24-33.png" and "image_2023-01-02_09-10-11.png" share the key "image .png". */
/** Parts of a file name that change from copy to copy: numbers, dates, S01E02, S6, E01, 1080p, x264, v2, years. */
const VARYING = /^(\d+|s\d+(e\d+)?|e\d+|ep\d+|\d+p|\d{3,4}x\d{3,4}|[xh]26[45]|v\d+|\d{4}-\d{2}-\d{2}|\d+of\d+)$/

/**
 * "[grp7] Harbor Lights S2 - 01.mkv" and "[grp7] Harbor Lights S2 - 02.mkv" share
 * "grp7 harbor lights .mkv". Words keep their digits (grp7, mp3); only the varying parts drop out.
 */
export function namePattern(file: string | null): string | null {
  if (!file) return null
  const dot = file.lastIndexOf('.')
  const ext = dot > 0 ? file.slice(dot + 1).toLowerCase() : ''
  const words = (dot > 0 ? file.slice(0, dot) : file)
    .toLowerCase()
    .split(/[\s_\-.,()[\]{}+~·|]+/)
    .filter((w) => w && /[a-z]/.test(w) && !VARYING.test(w) && w.length >= 2)
  const stem = words.join(' ')
  if (stem.length < 3) return null
  return ext ? `${stem} .${ext}` : stem
}

/** The first version of the pattern (letters only), so rules saved with it keep matching. */
function legacyNamePattern(file: string | null): string | null {
  if (!file) return null
  const dot = file.lastIndexOf('.')
  const ext = dot > 0 ? file.slice(dot + 1).toLowerCase() : ''
  const stem = (dot > 0 ? file.slice(0, dot) : file).toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 2).join(' ')
  if (stem.length < 3) return null
  return ext ? `${stem} .${ext}` : stem
}

function keysOf(r: Row): [RuleKind, string][] {
  const out: [RuleKind, string][] = []
  const h = host(r.link_url)
  if (h) out.push(['site', h])
  const n = namePattern(r.file_name)
  if (n) out.push(['name', n])
  if (r.fwd_author) out.push(['author', r.fwd_author])
  return out
}

function allRows(db: Database): Row[] {
  return db.query("SELECT id, grouped_id, link_url, file_name, fwd_author, status, topic_id FROM messages WHERE status NOT IN ('restored', 'external')").all() as Row[]
}

const MOVED = new Set(['queued', 'moving', 'grace', 'done'])

/** Repeats worth a rule: 5+ unsorted messages sharing a key, with the topic most of their kind went to before. */
export function candidates(db: Database) {
  const rows = allRows(db)
  const rules = new Set((db.query('SELECT kind, value FROM rules').all() as { kind: string; value: string }[]).map((r) => `${r.kind}\0${r.value}`))
  const dismissed = new Set((db.query('SELECT kind, value FROM rule_dismissed').all() as { kind: string; value: string }[]).map((r) => `${r.kind}\0${r.value}`))
  const groups = new Map<string, { kind: RuleKind; value: string; pending: number; topics: Map<number, number> }>()
  for (const r of rows) {
    for (const [kind, value] of keysOf(r)) {
      const k = `${kind}\0${value}`
      if (rules.has(k) || dismissed.has(k)) continue
      let g = groups.get(k)
      if (!g) groups.set(k, (g = { kind, value, pending: 0, topics: new Map() }))
      if (r.status === 'pending') g.pending++
      else if (MOVED.has(r.status) && r.topic_id) g.topics.set(r.topic_id, (g.topics.get(r.topic_id) ?? 0) + 1)
    }
  }
  return [...groups.values()]
    .filter((g) => g.pending >= MIN_REPEATS)
    .map((g) => {
      // Only guess a topic when past moves agree: at least 2, and 70% of them to the same topic.
      const decided = [...g.topics.values()].reduce((x, n) => x + n, 0)
      const best = [...g.topics.entries()].sort((a, b) => b[1] - a[1])[0]
      const sure = best && best[1] >= 2 && best[1] / decided >= 0.7
      return { kind: g.kind, value: g.value, pending: g.pending, topicId: sure ? best[0] : null, seen: sure ? best[1] : 0 }
    })
    // Specific keys (a site, a file-name pattern) beat a whole forwarded-from source; confident guesses first.
    .sort((a, b) => Number(b.kind !== 'author') - Number(a.kind !== 'author') || Number(!!b.topicId) - Number(!!a.topicId) || b.pending - a.pending)
    .slice(0, 20)
}

/** Unsorted message ids a rule matches. */
export function matches(db: Database, rule: Pick<Rule, 'kind' | 'value'>): number[] {
  return allRows(db)
    .filter((r) => r.status === 'pending' && (keysOf(r).some(([k, v]) => k === rule.kind && v === rule.value) || (rule.kind === 'name' && legacyNamePattern(r.file_name) === rule.value)))
    .map((r) => r.id)
}

/** Message ids grouped into move units (albums stay together). */
export function unitsOf(db: Database, ids: number[]): number[][] {
  if (!ids.length) return []
  const rows = db.query(`SELECT id, grouped_id FROM messages WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(...ids) as { id: number; grouped_id: string | null }[]
  const byGroup = new Map<string, number[]>()
  const out: number[][] = []
  for (const r of rows) {
    if (!r.grouped_id) out.push([r.id])
    else {
      let g = byGroup.get(r.grouped_id)
      if (!g) {
        byGroup.set(r.grouped_id, (g = []))
        out.push(g)
      }
      g.push(r.id)
    }
  }
  return out
}

export function listRules(db: Database) {
  const rules = db.query('SELECT id, kind, value, topic_id AS topicId, mode, created FROM rules ORDER BY created').all() as Rule[]
  const out = rules.map((r) => ({ ...r, ids: matches(db, r) }))
  // A delete review is one job: once nothing is left in it, it's done. Drop it, and don't suggest it again.
  for (const r of out.filter((x) => x.mode === 'delete' && !x.ids.length)) {
    db.query('DELETE FROM rules WHERE id = ?').run(r.id)
    db.query('INSERT OR IGNORE INTO rule_dismissed (kind, value) VALUES (?, ?)').run(r.kind, r.value)
  }
  return out.filter((x) => !(x.mode === 'delete' && !x.ids.length))
}
