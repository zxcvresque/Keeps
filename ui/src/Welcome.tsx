import { useEffect, useState } from 'react'
import { ThemeButton } from './Toolbar.tsx'
import { KeepsMark } from './KeepsMark.tsx'
import { topicColor, type Topic, type Unit } from './api.ts'
import { GlassFolder, type Paper } from './GlassFolder.tsx'
import { Icon, KIND_ICON } from './icons.tsx'
import { reducedMotion } from './motion.ts'

/** Counts up to `to` once, eased out. Skips straight to the end under reduced motion. */
function useCountUp(to: number, ms = 1100): number {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!to) return
    if (reducedMotion()) return setN(to)
    let raf = 0
    const start = performance.now()
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / ms)
      setN(Math.round(to * (1 - (1 - p) ** 3))) // ease-out cubic
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [to, ms])
  return n
}

const FALLBACK: { id: number; title: string; color: string }[] = [
  { id: -1, title: 'Read later', color: '#6fb9f0' },
  { id: -2, title: 'Courses', color: '#cb86db' },
  { id: -3, title: 'Recipes', color: '#ffd67e' },
]

const CAPTIONS = [
  { icon: 'check', text: 'Copied, then checked' },
  { icon: 'undo', text: 'Undo brings it back' },
  { icon: 'warn', text: 'Dry run: nothing deleted' },
] as const

/** A short title for a message, for the paper cards. */
function paperOf(u: Unit): Paper | null {
  const text = (u.linkTitle || u.fileName || u.text.split('\n').find((l) => l.trim()) || '').trim()
  if (!text) return null
  return { icon: KIND_ICON[u.kind] ?? 'file', text: text.length > 34 ? text.slice(0, 32) + '…' : text }
}

/** Shown once, right after indexing finishes, before the first real screen. */
export function Welcome({ total, chats, topics, items, onStart, onSkip }: { total: number; chats: number; topics: Topic[]; items: Unit[]; onStart(): void; onSkip(): void }) {
  const shown = useCountUp(total)
  const ownTopics = topics.filter((t) => t.id !== 1 && !t.closed)
  const own = ownTopics.slice(0, 3)
  const folders = own.length >= 3 ? own.map((t) => ({ id: t.id, title: t.title, color: topicColor(t.iconColor) })) : FALLBACK
  // Real titles from your own messages: from that topic when it has some, else from the backlog.
  const loose = items.map(paperOf).filter((p): p is Paper => !!p)
  const papersFor = (topicId: number, i: number): Paper[] => {
    const inTopic = items.filter((u) => u.topicId === topicId).map(paperOf).filter((p): p is Paper => !!p)
    const pool = inTopic.length >= 2 ? inTopic : loose.slice(i * 2)
    return pool.slice(0, 2)
  }
  return (
    <div className="welcome">
      <header className="welcome-top">
        <span className="welcome-brand">
          <KeepsMark /> Keeps
        </span>
        <span className="top-tools">
          <span className="welcome-pill">
            <i /> Runs on your device
          </span>
          <ThemeButton className="shore-theme" />
        </span>
      </header>

      <main className="welcome-main">
        <h1 className="welcome-h">
          Your Saved Messages are a{' '}
          <em>
            <span>total mess.</span>
          </em>
        </h1>
        <p className="welcome-sub">Keeps files them into the topics of your own group, one decision at a time, and only lets a message leave Saved once its copy is checked.</p>

        <div className="welcome-bar num">
          <span>
            <b>{shown.toLocaleString()}</b> saved
          </span>
          <span>
            <b>{chats.toLocaleString()}</b> chats
          </span>
          <span>
            <b>{ownTopics.length}</b> topics
          </span>
          <span className="welcome-dry">
            <i /> Dry run on
          </span>
          <button className="btn btn-default" onClick={onStart}>
            Take the tour
          </button>
        </div>

        <div className="welcome-folders" aria-hidden="true">
          {folders.map((f, i) => (
            <figure key={f.id} className="welcome-fig" data-fly-topic={f.id > 0 ? f.id : undefined} style={{ animationDelay: `${260 + i * 110}ms` }}>
              <GlassFolder color={f.color} size={268} papers={papersFor(f.id, i)} className="welcome-folder">
                <svg viewBox="0 0 24 24">
                  <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                </svg>
                <span className="welcome-folder-name">{f.title}</span>
              </GlassFolder>
              <figcaption>
                <Icon name={CAPTIONS[i]!.icon} size={14} /> {CAPTIONS[i]!.text}
              </figcaption>
            </figure>
          ))}
        </div>

        <button className="welcome-skip" onClick={onSkip}>
          Skip, I’ll explore <Icon name="chevron" size={12} />
        </button>
      </main>
    </div>
  )
}
