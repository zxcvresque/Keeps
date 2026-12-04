import { forwardRef, useEffect, useMemo, useState } from 'react'
import { api, TOPIC_COLORS, topicColor, topicIconUrl, type Suggestion, type Topic } from './api.ts'
import { Icon } from './icons.tsx'
import { GroqPick } from './GroqPick.tsx'
import { GlassFolder } from './GlassFolder.tsx'

/** A topic's mark: its Telegram icon when it has one, otherwise the colored circle. */
/** A topic's mark: a small glass folder in the topic's color, with its Telegram icon on the front when it has one. */
export function TopicMark({ color, icon }: { color: number; icon?: string | null }) {
  return (
    <GlassFolder color={topicColor(color)} size={24} className="topic-mark">
      {icon && <img className="topic-icon" src={topicIconUrl(icon)} alt="" />}
    </GlassFolder>
  )
}

function Row({
  id,
  title,
  color,
  icon,
  hint,
  keycap,
  onClick,
  disabled,
  active,
}: {
  id: number
  title: string
  color: number
  icon?: string | null
  hint?: string
  keycap?: string
  onClick(): void
  disabled: boolean
  active?: boolean
}) {
  return (
    <li>
      <button className={`topic-row ${active ? 'active' : ''}`} onClick={onClick} disabled={disabled} data-topic-id={id}>
        <TopicMark color={color} icon={icon} />
        <span className="topic-main">
          <span className="topic-title">{title}</span>
          {hint && <span className="topic-hint">{hint}</span>}
        </span>
        {keycap && <kbd>{keycap}</kbd>}
      </button>
    </li>
  )
}

export const Inspector = forwardRef<
  HTMLInputElement,
  {
    topics: Topic[]
    /** Keys 1–9: pinned topics stay on their key, the rest follow recent use. */
    hotkeys: ({ t: Topic; pinned: boolean } | null)[]
    onPinKey(slot: number, id: number | null): void
    suggestions: Suggestion[]
    disabled: boolean
    targetCount: number
    onMove(id: number): void
    onCreate(title: string, color: number, description: string, iconEmojiId: string | null): void
    onKeep(): void
    onSkip(): void
    onDelete(): void
    onBookmark(): void
    bookmarked: boolean
    note: string
    onNote(v: string): void
    noteRef: React.RefObject<HTMLTextAreaElement | null>
    /** The message Groq would look at (the current one), or null. */
    groqFor?: number | null
    resource: {
      available: boolean
      on: boolean
      busy: boolean
      error: string | null
      image: string | null
      canWrite: boolean
      onToggle(): void
      onWrite(): void
      onImage(dataUrl: string | null): void
    }
  }
>(function Inspector({ topics, hotkeys, onPinKey, suggestions, disabled, targetCount, onMove, onCreate, onKeep, onSkip, onDelete, onBookmark, bookmarked, note, onNote, noteRef, resource, groqFor = null }, ref) {
  const [editKeys, setEditKeys] = useState(false)
  const [q, setQ] = useState('')
  const [color, setColor] = useState(TOPIC_COLORS[0]!)
  const [desc, setDesc] = useState('')
  const [descBusy, setDescBusy] = useState(false)
  const [iconId, setIconId] = useState<string | null>(null)
  const [icons, setIcons] = useState<{ id: string; emoji: string }[] | null>(null)
  const iconOf = useMemo(() => new Map(topics.map((t) => [t.id, t.iconEmojiId ?? null])), [topics])
  const [cursor, setCursor] = useState(0)
  const query = q.trim().toLowerCase()
  const matches = useMemo(
    () => (query ? topics.filter((t) => !t.closed && t.title.toLowerCase().includes(query)) : []),
    [topics, query],
  )
  const exact = topics.some((t) => t.title.toLowerCase() === query)
  const canCreate = !!query && !exact
  // Telegram's default topic icons, loaded the first time the create row shows.
  useEffect(() => {
    if (canCreate && !icons) void api<{ id: string; emoji: string }[]>('/api/topic-icons').then(setIcons).catch(() => setIcons([]))
  }, [canCreate, icons])

  const pick = (id: number) => {
    onMove(id)
    setQ('')
    ;(document.activeElement as HTMLElement | null)?.blur()
  }
  const create = () => {
    onCreate(q.trim(), color, desc, iconId)
    setQ('')
    setDesc('')
    setIconId(null)
    ;(document.activeElement as HTMLElement | null)?.blur()
  }

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const total = matches.length + (canCreate ? 1 : 0)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCursor((c) => Math.min(total - 1, c + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCursor((c) => Math.max(0, c - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (cursor < matches.length) matches[cursor] && pick(matches[cursor].id)
      else if (canCreate) create()
    } else if (e.key === 'Escape') {
      setQ('')
      e.currentTarget.blur()
    }
  }

  const unit = targetCount > 1 ? `${targetCount} items` : 'this'
  return (
    <aside className="inspector" aria-label="Move to topic" data-tour="inspector">
      <div className="topic-search">
        <Icon name="search" size={14} />
        <input
          ref={ref}
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            setCursor(0)
          }}
          onKeyDown={onKey}
          placeholder="Move to topic…"
          aria-label="Search or create a topic"
          spellCheck={false}
        />
        {!q && <kbd>/</kbd>}
      </div>

      {query ? (
        <section className="topic-section">
          <h2 className="insp-h">Topics</h2>
          <ul className="topic-list">
            {matches.map((t, i) => (
              <Row key={t.id} id={t.id} title={t.title} color={t.iconColor} icon={t.iconEmojiId} onClick={() => pick(t.id)} disabled={disabled} active={cursor === i} />
            ))}
            {canCreate && (
              <li>
                <button className={`topic-row create ${cursor === matches.length ? 'active' : ''}`} onClick={create} disabled={disabled}>
                  <span className="plus">
                    <Icon name="plus" size={12} />
                  </span>
                  <span className="topic-main">
                    <span className="topic-title">Create “{q.trim()}”</span>
                    <span className="topic-hint">New topic in the group, then move {unit} there</span>
                  </span>
                  <kbd>↩</kbd>
                </button>
                {/* The color only shows when the topic has no icon, so it is offered only then. */}
                {!iconId && <div className="color-pick" role="radiogroup" aria-label="Topic color (used when there is no icon)">
                  {TOPIC_COLORS.map((c) => (
                    <button
                      key={c}
                      role="radio"
                      aria-checked={c === color}
                      aria-label={`Color ${topicColor(c)}`}
                      className={`swatch-btn ${c === color ? 'on' : ''}`}
                      style={{ background: topicColor(c) }}
                      onClick={() => setColor(c)}
                    />
                  ))}
                </div>}
                {icons && icons.length > 0 && (
                  <div className="icon-pick" role="radiogroup" aria-label="Topic icon">
                    <button role="radio" aria-checked={!iconId} className={`icon-btn ${!iconId ? 'on' : ''}`} onClick={() => setIconId(null)} title="No icon (colored circle)">
                      <span className="dot" style={{ background: topicColor(color) }} />
                    </button>
                    {icons.map((ic) => (
                      <button
                        key={ic.id}
                        role="radio"
                        aria-checked={iconId === ic.id}
                        aria-label={ic.emoji || 'Icon'}
                        title={ic.emoji}
                        className={`icon-btn ${iconId === ic.id ? 'on' : ''}`}
                        onClick={() => setIconId(ic.id)}
                      >
                        <img src={topicIconUrl(ic.id)} alt="" loading="lazy" />
                      </button>
                    ))}
                  </div>
                )}
                <textarea
                  className="topic-desc"
                  value={desc}
                  onChange={(e) => setDesc(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      create()
                    }
                  }}
                  rows={2}
                  placeholder="What goes here? (optional, pinned at the top of the topic)"
                  aria-label="Topic description"
                />
                {resource.available && (
                  <button
                    type="button"
                    className="btn btn-small desc-ai"
                    disabled={descBusy || !q.trim()}
                    onClick={async () => {
                      setDescBusy(true)
                      try {
                        const r = await api<{ description: string }>('/api/ai/describe', { title: q.trim(), messageId: groqFor ?? undefined })
                        setDesc(r.description)
                      } catch (e) {
                        setDesc((d) => d || `(${(e as Error).message})`)
                      } finally {
                        setDescBusy(false)
                      }
                    }}
                  >
                    {descBusy ? <span className="mini-spin" /> : <Icon name="sparkles" size={12} />} {descBusy ? 'Writing…' : 'Suggest with AI'}
                  </button>
                )}
              </li>
            )}
          </ul>
        </section>
      ) : (
        <>
          <section className="topic-section">
            <h2 className="insp-h">Suggested</h2>
            {resource.available && groqFor !== null && (
              <GroqPick query={{ id: groqFor }} topics={topics} onUse={onMove} onCreate={(title, color, desc) => onCreate(title, color, desc, null)} />
            )}
            {suggestions.length ? (
              <ul className="topic-list">
                {suggestions.map((s, i) => (
                  <Row key={s.topicId} id={s.topicId} title={s.title} color={s.iconColor} icon={iconOf.get(s.topicId)} hint={s.reason} keycap={i === 0 ? '↩' : undefined} onClick={() => onMove(s.topicId)} disabled={disabled} />
                ))}
              </ul>
            ) : (
              <p className="insp-empty">Suggestions appear after a few moves. They learn from your own choices, on this device.</p>
            )}
          </section>
          <section className="topic-section">
            <h2 className="insp-h insp-h-row">
              Keys 1–9
              {topics.length > 0 && (
                <button className="insp-h-btn" onClick={() => setEditKeys((v) => !v)} aria-pressed={editKeys}>
                  {editKeys ? 'Done' : 'Edit keys'}
                </button>
              )}
            </h2>
            {editKeys ? (
              <ul className="topic-list hotkey-edit">
                {hotkeys.map((h, i) => (
                  <li key={i} className="hotkey-slot">
                    <kbd>{i + 1}</kbd>
                    <select
                      value={h?.pinned ? String(h.t.id) : ''}
                      onChange={(e) => onPinKey(i, e.target.value ? Number(e.target.value) : null)}
                      aria-label={`Topic for key ${i + 1}`}
                    >
                      <option value="">{h && !h.pinned ? `Auto · ${h.t.title}` : 'Auto (recent topic)'}</option>
                      {topics
                        .filter((t) => !t.closed)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.title}
                          </option>
                        ))}
                    </select>
                  </li>
                ))}
                <p className="insp-empty">Pinned keys stay put. Auto keys follow the topics you used last.</p>
              </ul>
            ) : hotkeys.some(Boolean) ? (
              <ul className="topic-list">
                {hotkeys.map((h, i) =>
                  h ? <Row key={h.t.id} id={h.t.id} title={h.t.title} color={h.t.iconColor} icon={h.t.iconEmojiId} keycap={String(i + 1)} hint={h.pinned ? 'Pinned' : undefined} onClick={() => onMove(h.t.id)} disabled={disabled} /> : null,
                )}
              </ul>
            ) : (
              <ul className="topic-list">
                {!topics.length && <p className="insp-empty">No topics yet. Type a name above to create the first one.</p>}
              </ul>
            )}
          </section>
        </>
      )}

      <div className="move-note">
        {resource.available && (
          <div className="resource-row">
            <button
              className={`resource-toggle ${resource.on ? 'on' : ''}`}
              role="switch"
              aria-checked={resource.on}
              onClick={resource.onToggle}
              title="Resource: Groq writes a title, description and tags into the note. Groq is only used while this is on."
            >
              <Icon name="sparkles" size={14} /> Resource
            </button>
            {resource.on && (
              <button className="btn btn-small resource-write" onClick={resource.onWrite} disabled={resource.busy || !resource.canWrite}>
                {resource.busy ? <span className="mini-spin" /> : <Icon name="sparkles" size={12} />}
                {resource.busy ? 'Writing…' : note ? 'Rewrite' : 'Write with Groq'}
              </button>
            )}
          </div>
        )}
        {resource.image && (
          <div className="pasted">
            <img src={resource.image} alt="Pasted image" />
            <span>Pasted image{resource.on ? ', sent to Groq as context' : ''}</span>
            <button className="tool-btn" onClick={() => resource.onImage(null)} aria-label="Remove pasted image">
              <Icon name="close" size={12} />
            </button>
          </div>
        )}
        {resource.error && <p className="resource-error">{resource.error}</p>}
        <textarea
          ref={noteRef}
          value={note}
          onChange={(e) => onNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') e.currentTarget.blur()
          }}
          onPaste={(e) => {
            const file = [...e.clipboardData.items].find((it) => it.type.startsWith('image/'))?.getAsFile()
            if (!file) return
            e.preventDefault()
            const reader = new FileReader()
            reader.onload = () => resource.onImage(String(reader.result))
            reader.readAsDataURL(file)
          }}
          rows={note ? Math.min(9, note.split('\n').length + 1) : 1}
          placeholder={targetCount > 1 ? `Note for these ${targetCount} (M)` : 'Note for this move (M)'}
          aria-label="Note for the next move"
        />
        {note && (
          <p className="move-note-hint">
            {targetCount > 1
              ? 'Sent after the last copy, as a reply to the first, titled “Note for: From | Till” with links to both.'
              : 'Sent as a reply under the copy.'}{' '}
            {resource.on ? 'Edit it as you like, then pick a topic.' : 'Pick a topic to move.'}
          </p>
        )}
      </div>
      <div className="insp-actions">
        <button className={`btn ${bookmarked ? 'btn-on' : ''}`} onClick={onBookmark} aria-pressed={bookmarked} title="Bookmarked messages are pinned in their topic, and go to Review instead of being deleted">
          <Icon name="bookmark" size={14} /> {bookmarked ? 'Bookmarked' : 'Bookmark'} <kbd>B</kbd>
        </button>
        <button className="btn" onClick={onKeep} disabled={disabled}>
          <Icon name="keep" size={14} /> Keep <kbd>E</kbd>
        </button>
        <button className="btn" onClick={onSkip}>
          <Icon name="skip" size={14} /> Skip <kbd>S</kbd>
        </button>
        <button className="btn btn-destructive" onClick={onDelete} disabled={disabled}>
          <Icon name="trash" size={14} /> Delete <kbd>⌫</kbd>
        </button>
      </div>
    </aside>
  )
})
