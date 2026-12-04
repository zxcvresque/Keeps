import { useEffect, useMemo, useRef, useState } from 'react'
import { api, fmtDate, hostOf, topicColor, type Dialog, type Topic, type Unit } from './api.ts'
import { GlassFolder } from './GlassFolder.tsx'
import { Icon, KIND_ICON, type IconName } from './icons.tsx'

const CHAT_ICON: Record<string, IconName> = { self: 'notes', user: 'user', bot: 'user', group: 'group', channel: 'channel' }

type Row =
  | { type: 'ask'; key: string }
  | { type: 'message'; key: string; unit: Unit; title: string; sub: string }
  | { type: 'chat'; key: string; dialog: Dialog }
  | { type: 'topic'; key: string; topic: Topic }

const titleOf = (u: Unit) => (u.linkTitle || u.fileName || u.text.split('\n').find((l) => l.trim()) || hostOf(u.linkUrl) || u.kind).trim()

/** ⌘K / Ctrl-K: one search box for messages, chats and topics. */
export function Palette({
  items,
  dialogs,
  topics,
  canMove,
  onMessage,
  onChat,
  onTopic,
  onClose,
  onAll,
  aiOn = false,
}: {
  onAll(q: string): void
  /** An AI key is set: offer "Ask AI" about your data and Keeps. */
  aiOn?: boolean
  items: Unit[]
  dialogs: Dialog[]
  topics: Topic[]
  canMove: boolean
  onMessage(u: Unit): void
  onChat(peer: string): void
  onTopic(id: number): void
  onClose(): void
}) {
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [answer, setAnswer] = useState<{ q: string; text: string; ids: number[] } | null>(null)
  const [asking, setAsking] = useState(false)
  const [askError, setAskError] = useState<string | null>(null)
  const ask = async () => {
    const question = q.trim()
    if (!question) return
    setAsking(true)
    setAskError(null)
    try {
      const r = await api<{ answer: string; messageIds: number[] }>('/api/ai/ask', { question })
      setAnswer({ q: question, text: r.answer, ids: r.messageIds })
    } catch (e) {
      setAskError((e as Error).message)
    } finally {
      setAsking(false)
    }
  }
  const listRef = useRef<HTMLDivElement>(null)
  const chatTitle = useMemo(() => new Map(dialogs.map((d) => [d.peer, d.title])), [dialogs])
  // Search text per message, built once per open.
  const hay = useMemo(
    () => items.map((u) => [u, [u.text, u.fileName, u.linkTitle, u.linkUrl, u.linkSite, u.author, chatTitle.get(u.peer)].filter(Boolean).join(' ').toLowerCase()] as const),
    [items, chatTitle],
  )

  const rows = useMemo((): Row[] => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean)
    const hit = (s: string) => words.every((w) => s.includes(w))
    const open = topics.filter((t) => t.id !== 1 && !t.closed)
    if (!words.length) return canMove ? open.slice(0, 6).map((t) => ({ type: 'topic', key: `t${t.id}`, topic: t })) : []
    const out: Row[] = []
    // A question goes to the AI first; anything else lists the matches first and offers the AI last,
    // so Enter on a plain search opens a message instead of asking.
    const question = /\?\s*$|^(how|what|why|when|where|which|who|is|are|do|does|can|should|show|tell|list|count)\b/i.test(q.trim())
    if (aiOn && q.trim().length >= 3 && question) out.push({ type: 'ask', key: 'ask' })
    for (const t of open) if (canMove && hit(t.title.toLowerCase())) out.push({ type: 'topic', key: `t${t.id}`, topic: t })
    for (const d of dialogs) if (hit(d.title.toLowerCase())) out.push({ type: 'chat', key: `c${d.peer}`, dialog: d })
    let n = 0
    for (const [u, s] of hay) {
      if (!hit(s)) continue
      out.push({ type: 'message', key: `m${u.key}`, unit: u, title: titleOf(u), sub: `${chatTitle.get(u.peer) ?? 'Saved'} · ${fmtDate(u.date)}` })
      if (++n >= 40) break
    }
    const list = out.slice(0, 60)
    if (aiOn && q.trim().length >= 3 && !question) list.push({ type: 'ask', key: 'ask' })
    return list
  }, [q, hay, dialogs, topics, canMove, chatTitle, aiOn])

  useEffect(() => setActive(0), [q])
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const choose = (r: Row | undefined) => {
    if (!r) return
    if (r.type === 'ask') return void ask()
    onClose()
    if (r.type === 'message') onMessage(r.unit)
    else if (r.type === 'chat') onChat(r.dialog.peer)
    else onTopic(r.topic.id)
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => (rows.length ? (a + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length : 0))
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault()
      onClose()
      onAll(q)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(rows[active])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    }
  }

  let lastType = ''
  const HEAD = { ask: 'Ask AI', topic: 'Move to topic', chat: 'Chats', message: 'Messages' }
  return (
    <div className="palette-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search">
        <label className="palette-input">
          <Icon name="search" size={17} />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKey}
            placeholder="Search messages, chats and topics"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={rows[active] ? `pal-${rows[active]!.key}` : undefined}
          />
          <kbd>esc</kbd>
        </label>
        {(answer || askError) && (
          <div className="palette-answer" role="status">
            {askError ? (
              <p className="palette-answer-err">{askError}</p>
            ) : (
              <>
                <p className="palette-answer-q">{answer!.q}</p>
                <p className="palette-answer-text">{answer!.text}</p>
                {answer!.ids.length > 0 && (
                  <div className="palette-answer-refs">
                    {answer!.ids
                      .map((id) => items.find((u) => u.ids.includes(id)))
                      .filter((u): u is Unit => !!u)
                      .map((u) => (
                        <button key={u.key} onClick={() => { onClose(); onMessage(u) }}>
                          <Icon name={KIND_ICON[u.kind] ?? 'file'} size={12} /> {titleOf(u).slice(0, 48)}
                        </button>
                      ))}
                  </div>
                )}
                <small className="palette-answer-note">Answered from your Keeps index and settings.</small>
              </>
            )}
          </div>
        )}
        <div className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {rows.map((r, i) => {
            const head = r.type !== lastType ? HEAD[r.type] : null
            lastType = r.type
            return (
              <div key={r.key}>
                {head && <div className="palette-head">{head}</div>}
                <div
                  id={`pal-${r.key}`}
                  role="option"
                  aria-selected={i === active}
                  className="palette-row"
                  onMouseMove={() => i !== active && setActive(i)}
                  onClick={() => choose(r)}
                >
                  {r.type === 'ask' ? (
                    <>
                      <span className="palette-icon">{asking ? <span className="mini-spin" /> : <Icon name="sparkles" size={15} />}</span>
                      <span className="palette-title">{asking ? 'Thinking…' : <>Ask AI: “{q.trim()}”</>}</span>
                      <span className="palette-hint">about your saves and Keeps</span>
                    </>
                  ) : r.type === 'topic' ? (
                    <>
                      <GlassFolder color={topicColor(r.topic.iconColor)} size={22} />
                      <span className="palette-title">{r.topic.title}</span>
                      <span className="palette-hint">Move {i === active && '↩'}</span>
                    </>
                  ) : r.type === 'chat' ? (
                    <>
                      <span className="palette-icon"><Icon name={CHAT_ICON[r.dialog.kind] ?? 'group'} size={15} /></span>
                      <span className="palette-title">{r.dialog.title}</span>
                      <span className="palette-hint num">{r.dialog.remaining} left</span>
                    </>
                  ) : (
                    <>
                      <span className="palette-icon"><Icon name={KIND_ICON[r.unit.kind] ?? 'file'} size={15} /></span>
                      <span className="palette-text">
                        <span className="palette-title">{r.title}</span>
                        <span className="palette-sub">{r.sub}</span>
                      </span>
                      {r.unit.status !== 'pending' && <span className="palette-hint">{r.unit.status}</span>}
                    </>
                  )}
                </div>
              </div>
            )
          })}
          {!rows.length && <p className="palette-empty">{q ? 'Nothing matches.' : 'Type to search every message, chat and topic.'}</p>}
        </div>
        <footer className="palette-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> to choose</span>
          <span><kbd>↩</kbd> to open</span>
          <button className="palette-all" onClick={() => { onClose(); onAll(q) }}>
            <kbd>Shift</kbd><kbd>↩</kbd> {q ? 'see all results' : 'open search view'}
          </button>
        </footer>
      </div>
    </div>
  )
}
