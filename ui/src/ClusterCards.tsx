import { useEffect, useRef, useState } from 'react'
import { api, nf, topicColor, type Topic } from './api.ts'
import { Icon } from './icons.tsx'
import { WHAT } from './Rules.tsx'

interface Cluster {
  kind: 'site' | 'name' | 'author'
  value: string
  ids: number[]
  units: number[][]
  topicId: number | null
  topicTitle: string | null
  seen: number
  sample: { id: number; kind: string; text: string | null; fileName: string | null; linkTitle: string | null }[]
}

/**
 * Phone: one card per group of similar unsorted messages. File the whole group in a topic,
 * review it one by one, or skip it. Swipe right to file, left to skip.
 */
export function ClusterCards({ topics, quick, onReview, onClose, onMoved, buzz }: {
  topics: Topic[]
  /** Topics to offer first (suggested and recent). */
  quick: Topic[]
  onReview(ids: number[], label: string): void
  onClose(): void
  onMoved(): void
  buzz(ms?: number): void
}) {
  const [cards, setCards] = useState<Cluster[] | null>(null)
  const [i, setI] = useState(0)
  const [picking, setPicking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dx, setDx] = useState(0)
  const start = useRef<number | null>(null)
  useEffect(() => {
    void api<Cluster[]>('/api/clusters').then(setCards).catch((e) => setError((e as Error).message))
  }, [])
  const c = cards?.[i]
  const next = () => { setPicking(false); setI((x) => x + 1) }
  const file = async (topicId: number) => {
    if (!c) return
    setBusy(true)
    setError(null)
    try {
      await api('/api/move', { units: c.units, topicId })
      buzz(20)
      onMoved()
      next()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const choices = [...(c?.topicId ? topics.filter((t) => t.id === c.topicId) : []), ...quick].filter((t, k, all) => !t.closed && all.findIndex((x) => x.id === t.id) === k)
  return (
    <div className="clusters" role="dialog" aria-label="Groups">
      <header className="clusters-head">
        <button className="tool-btn" onClick={onClose} aria-label="Back">
          <Icon name="chevron" size={14} className="flip" />
        </button>
        <strong>Groups</strong>
        <span className="num">{cards ? `${Math.min(i + 1, cards.length)} of ${cards.length}` : ''}</span>
      </header>
      {!cards ? (
        <p className="clusters-empty">{error ?? 'Finding groups…'}</p>
      ) : !c ? (
        <div className="clusters-empty">
          <Icon name="check" size={28} />
          <p>No more groups. Everything left is one of a kind.</p>
          <button className="btn" onClick={onClose}>Back to sorting</button>
        </div>
      ) : (
        <>
          <article
            key={c.kind + c.value}
            className={`cluster-card ${dx > 60 ? 'go-file' : dx < -60 ? 'go-skip' : ''}`}
            style={dx ? { transform: `translateX(${dx}px) rotate(${dx / 30}deg)`, transition: 'none' } : undefined}
            onTouchStart={(e) => { if (!picking) start.current = e.touches[0]!.clientX }}
            onTouchMove={(e) => { if (start.current != null) setDx(e.touches[0]!.clientX - start.current) }}
            onTouchEnd={() => {
              start.current = null
              const d = dx
              setDx(0)
              if (d > 90) { buzz(); setPicking(true) } else if (d < -90) { buzz(); next() }
            }}
          >
            <p className="cluster-count num">{nf.format(c.ids.length)}</p>
            <h2 className="cluster-what">{WHAT[c.kind](c.value)}</h2>
            {c.topicTitle && <p className="cluster-hint">{c.seen} like these went to <b>{c.topicTitle}</b> before</p>}
            <ul className="cluster-sample">
              {c.sample.map((m) => (
                <li key={m.id}>{m.linkTitle || m.fileName || m.text?.slice(0, 80) || m.kind}</li>
              ))}
              {c.ids.length > c.sample.length && <li className="more num">+{nf.format(c.ids.length - c.sample.length)} more</li>}
            </ul>
            {error && <p className="env-err">{error}</p>}
            {picking ? (
              <div className="cluster-pick">
                <p>File all {nf.format(c.ids.length)} in…</p>
                <div className="m-quick-grid">
                  {choices.slice(0, 6).map((t) => (
                    <button key={t.id} disabled={busy} onClick={() => void file(t.id)}>
                      <i style={{ background: topicColor(t.iconColor) }} />
                      <span>{t.title}</span>
                    </button>
                  ))}
                </div>
                <button className="btn btn-plain" onClick={() => setPicking(false)}>Cancel</button>
              </div>
            ) : (
              <div className="cluster-actions">
                <button className="btn btn-default" onClick={() => setPicking(true)}>File all in…</button>
                <button className="btn" onClick={() => onReview(c.ids, WHAT[c.kind](c.value))}>Review one by one</button>
                <button className="btn btn-plain" onClick={next}>Skip</button>
              </div>
            )}
          </article>
          <p className="clusters-tip">Swipe right to file the group, left to skip. Every move can be undone.</p>
        </>
      )}
    </div>
  )
}
