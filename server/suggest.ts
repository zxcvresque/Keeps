import type { Database } from 'bun:sqlite'

export interface Suggestion {
  topicId: number
  title: string
  iconColor: number
  reason: string
  score: number
}

const MOVED = "('queued','moving','grace','done')"
const KIND_LABEL: Record<string, string> = {
  photo: 'photos', video: 'videos', gif: 'GIFs', sticker: 'stickers', voice: 'voice notes', round: 'video messages',
  audio: 'songs', file: 'files', link: 'links', text: 'notes', poll: 'polls', geo: 'locations', contact: 'contacts',
}

function host(url: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url.startsWith('http') ? url : 'https://' + url).hostname.replace(/^www\./, '')
  } catch {
    return null
  }
}

function ext(name: string | null): string | null {
  const m = name ? /\.([a-z0-9]{1,6})$/i.exec(name) : null
  return m ? m[1]!.toLowerCase() : null
}

/** Local suggestions, learned only from the owner's own past moves. Each carries the reason that won. */
export function suggest(db: Database, id: number): Suggestion[] {
  const m = db.query('SELECT saved_peer, kind, text, file_name, link_url FROM messages WHERE id = ?').get(id) as
    | { saved_peer: string; kind: string; text: string; file_name: string | null; link_url: string | null }
    | null
  if (!m) return []
  const topics = db.query('SELECT id, title, icon_color, last_used FROM topics WHERE closed = 0').all() as {
    id: number; title: string; icon_color: number; last_used: number
  }[]
  const best = new Map<number, { score: number; reason: string; weight: number }>()
  const add = (topicId: number, score: number, reason: string) => {
    const cur = best.get(topicId) ?? { score: 0, reason, weight: 0 }
    cur.score += score
    if (score > cur.weight) {
      cur.reason = reason
      cur.weight = score
    }
    best.set(topicId, cur)
  }

  // 1. Same source chat
  const chat = (db.query('SELECT title FROM dialogs WHERE peer = ?').get(m.saved_peer) as { title: string } | null)?.title ?? 'this chat'
  const recent = db
    .query(`SELECT topic_id FROM messages WHERE saved_peer = ? AND topic_id IS NOT NULL AND status IN ${MOVED} ORDER BY rev DESC LIMIT 15`)
    .all(m.saved_peer) as { topic_id: number }[]
  const byTopic = new Map<number, number>()
  for (const r of recent) byTopic.set(r.topic_id, (byTopic.get(r.topic_id) ?? 0) + 1)
  for (const [t, n] of byTopic) add(t, (3 * n) / recent.length + n * 0.05, `${n} of last ${recent.length} from ${chat}`)

  // 2. Same link domain
  const h = host(m.link_url)
  if (h) {
    const rows = db
      .query(`SELECT topic_id, COUNT(*) AS n FROM messages WHERE link_url LIKE ? AND topic_id IS NOT NULL AND status IN ${MOVED} GROUP BY topic_id`)
      .all(`%${h}%`) as { topic_id: number; n: number }[]
    for (const r of rows) add(r.topic_id, 2.5 * Math.min(1, r.n / 3), `${r.n} ${h} link${r.n > 1 ? 's' : ''} went here`)
  }

  // 3. Same file extension
  const e = ext(m.file_name)
  if (e) {
    const rows = db
      .query(`SELECT topic_id, COUNT(*) AS n FROM messages WHERE file_name LIKE ? AND topic_id IS NOT NULL AND status IN ${MOVED} GROUP BY topic_id`)
      .all(`%.${e}`) as { topic_id: number; n: number }[]
    for (const r of rows) add(r.topic_id, 2 * Math.min(1, r.n / 3), `.${e} files go here (${r.n})`)
  }

  // 4. Same kind
  if (m.kind !== 'text') {
    const rows = db
      .query(`SELECT topic_id, COUNT(*) AS n FROM messages WHERE kind = ? AND topic_id IS NOT NULL AND status IN ${MOVED} GROUP BY topic_id`)
      .all(m.kind) as { topic_id: number; n: number }[]
    const total = rows.reduce((a, r) => a + r.n, 0)
    for (const r of rows) add(r.topic_id, (0.8 * r.n) / total, `${r.n} ${KIND_LABEL[m.kind] ?? m.kind} went here`)
  }

  // 5. Topic title mentioned in the caption or file name
  const hay = `${m.text} ${m.file_name ?? ''}`.toLowerCase()
  for (const t of topics) {
    const words = t.title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 4)
    const hit = words.find((w) => hay.includes(w))
    if (hit) add(t.id, 1.5, `Mentions “${hit}”`)
  }

  // 6. Recency, as a tie-breaker
  const last = [...topics].sort((a, b) => b.last_used - a.last_used)[0]
  if (last?.last_used) add(last.id, 0.3, 'Last used')

  const byId = new Map(topics.map((t) => [t.id, t]))
  return [...best.entries()]
    .filter(([t]) => byId.has(t))
    .map(([t, v]) => ({ topicId: t, title: byId.get(t)!.title, iconColor: byId.get(t)!.icon_color, reason: v.reason, score: v.score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
}
