import { useMemo, useState } from 'react'
import { FILTER_KINDS, fmtDate, hostOf, isImageFile, nf, VISUAL, type Dialog, type Unit } from './api.ts'
import { Icon, KIND_ICON } from './icons.tsx'
import { Progressive } from './Stage.tsx'

const KINDS: [string, string, string][] = [
  ['all', 'Everything', 'messages'],
  ['media', 'Photos & videos', 'photos & videos'],
  ['links', 'Links', 'links'],
  ['files', 'Files', 'files'],
  ['voice', 'Voice', 'voice notes'],
]

type Period = 'any' | 'today' | 'week' | 'month' | 'year' | 'lastyear' | 'custom'
const PERIODS: [Period, string][] = [
  ['any', 'Any time'],
  ['today', 'Today'],
  ['week', 'Past 7 days'],
  ['month', 'Past 30 days'],
  ['year', 'This year'],
  ['lastyear', 'Last year'],
  ['custom', 'Dates…'],
]

const STOP = new Set('the and for with this that from have your you are was but not all can just what when how about into more http https www com html org net example synthetic demo file files video photo link'.split(' '))

function range(p: Period, from: string, to: string): [number, number] {
  const now = new Date()
  const day = 86_400
  const t = Math.floor(now.getTime() / 1000)
  const startOfDay = Math.floor(new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000)
  switch (p) {
    case 'today': return [startOfDay, Infinity]
    case 'week': return [t - 7 * day, Infinity]
    case 'month': return [t - 30 * day, Infinity]
    case 'year': return [new Date(now.getFullYear(), 0, 1).getTime() / 1000, Infinity]
    case 'lastyear': return [new Date(now.getFullYear() - 1, 0, 1).getTime() / 1000, new Date(now.getFullYear(), 0, 1).getTime() / 1000]
    case 'custom': return [from ? new Date(from).getTime() / 1000 : 0, to ? new Date(to).getTime() / 1000 + day : Infinity]
    default: return [0, Infinity]
  }
}

const titleOf = (u: Unit) => (u.linkTitle || u.fileName || u.text.split('\n').find((l) => l.trim()) || hostOf(u.linkUrl) || u.kind).trim()

/** A big, visual search over everything indexed: what you typed, what kind, and when. */
export function SearchView({ items, dialogs, initial, onOpen, onClose }: { items: Unit[]; dialogs: Dialog[]; initial: string; onOpen(u: Unit): void; onClose(): void }) {
  const [q, setQ] = useState(initial)
  const [kind, setKind] = useState('all')
  const [period, setPeriod] = useState<Period>('any')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [limit, setLimit] = useState(23)
  const chatTitle = useMemo(() => new Map(dialogs.map((d) => [d.peer, d.title])), [dialogs])
  const hay = useMemo(
    () => items.filter((u) => u.status !== 'external').map((u) => [u, [u.text, u.fileName, u.linkTitle, u.linkUrl, u.linkSite, u.author, chatTitle.get(u.peer)].filter(Boolean).join(' ').toLowerCase()] as const),
    [items, chatTitle],
  )

  // "Try searching" words: the most common sites and words in your own saves.
  const tries = useMemo(() => {
    const counts = new Map<string, number>()
    for (const [u, s] of hay.slice(0, 4000)) {
      const site = hostOf(u.linkUrl).split('.').slice(-2, -1)[0]
      if (site && site.length > 2) counts.set(site, (counts.get(site) ?? 0) + 3)
      for (const w of new Set(s.match(/[a-z][a-z]{3,14}/g) ?? [])) if (!STOP.has(w)) counts.set(w, (counts.get(w) ?? 0) + 1)
    }
    return [...counts.entries()].filter(([, n]) => n >= 3).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([w]) => w)
  }, [hay])

  const results = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const kinds = FILTER_KINDS[kind]
    const [lo, hi] = range(period, from, to)
    return hay.filter(([u, s]) => (!kinds || kinds.includes(u.kind) || (kind === 'media' && isImageFile(u))) && u.date >= lo && u.date < hi && words.every((w) => s.includes(w))).map(([u]) => u)
  }, [hay, q, kind, period, from, to])

  const noun = KINDS.find((k) => k[0] === kind)![2]
  const periodLabel = period === 'any' ? '' : period === 'custom' ? [from, to].filter(Boolean).join(' – ') : PERIODS.find((p) => p[0] === period)![1].toLowerCase()
  const idle = !q && period === 'any' && kind === 'all'
  // Before you type: the latest saves, newest first.
  const shown = (idle ? [...results].sort((a, b) => b.date - a.date) : results).slice(0, limit)
  const more = results.length - shown.length

  return (
    <div className="sv" role="dialog" aria-modal="true" aria-label="Search">
      <header className="sv-top">
        <button className="btn btn-plain sv-back" onClick={onClose}>
          <Icon name="chevron" size={13} /> Back to sorting
        </button>
        <span className="sv-found num">{q || period !== 'any' || kind !== 'all' ? `${nf.format(results.length)} found` : `${nf.format(hay.length)} indexed`}</span>
      </header>

      <h1 className="sv-h">
        {!idle ? (
          <>
            <span className="num">{nf.format(results.length)}</span> {noun}
            {q && (
              <>
                {' '}of <em>{q}</em>
              </>
            )}
            {periodLabel && <span className="sv-when"> · {periodLabel}</span>}.
          </>
        ) : (
          <>
            Find anything you <em>saved.</em>
          </>
        )}
      </h1>

      <div className="sv-filters">
        <div className="sv-chips" role="radiogroup" aria-label="Kind">
          {KINDS.map(([k, label]) => (
            <button key={k} role="radio" aria-checked={kind === k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>
              {label}
            </button>
          ))}
        </div>
        <div className="sv-chips" role="radiogroup" aria-label="When">
          {PERIODS.map(([p, label]) => (
            <button key={p} role="radio" aria-checked={period === p} className={period === p ? 'on' : ''} onClick={() => setPeriod(p)}>
              {label}
            </button>
          ))}
          {period === 'custom' && (
            <span className="sv-dates">
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
              <span>to</span>
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
            </span>
          )}
        </div>
      </div>

      <div className="sv-grid">
        {shown.map((u, i) => (
          <button key={u.key} className="sv-tile" style={{ animationDelay: `${Math.min(i, 20) * 18}ms` }} onClick={() => onOpen(u)} title={`${titleOf(u)} · ${chatTitle.get(u.peer) ?? 'Saved'} · ${fmtDate(u.date)}`}>
            {((VISUAL.has(u.kind) || u.kind === 'link') && u.hasMedia) || isImageFile(u) ? (
              <Progressive unit={u} variant="thumb" />
            ) : (
              <span className="sv-tile-text">
                <Icon name={KIND_ICON[u.kind] ?? 'file'} size={16} />
                <span>{titleOf(u)}</span>
              </span>
            )}
          </button>
        ))}
        {more > 0 && (
          <button className="sv-tile sv-more num" onClick={() => setLimit((l) => l + 48)}>
            +{more >= 1000 ? `${(more / 1000).toFixed(1)}k` : more}
          </button>
        )}
        {!shown.length && (q || period !== 'any') && <p className="sv-empty">Nothing matches. Try fewer words or a wider period.</p>}
      </div>

      <div className="sv-bar">
        <label className="sv-input">
          <Icon name="search" size={18} />
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setLimit(23) }} onKeyDown={(e) => e.key === 'Escape' && (q ? setQ('') : onClose())} placeholder="Search by word, site or file name" />
          {q && <span className="num sv-count">{nf.format(results.length)} found</span>}
          {q && (
            <button className="sv-clear" onClick={() => setQ('')} aria-label="Clear search">
              <Icon name="close" size={12} />
            </button>
          )}
        </label>
        {!q && tries.length > 0 && (
          <p className="sv-tries">
            Try searching{' '}
            {tries.map((w) => (
              <button key={w} onClick={() => setQ(w)}>
                {w}
              </button>
            ))}
          </p>
        )}
      </div>
    </div>
  )
}
