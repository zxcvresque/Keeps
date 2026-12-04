import { useEffect, useRef, useState, type ReactNode } from 'react'
import { fmtBytes, fmtDate, fmtDateTime, fmtDuration, hostOf, isImageFile, mediaUrl, nf, SORTED, topicColor, VISUAL, type Dialog, type Topic, type Unit } from './api.ts'
import { Icon, KIND_ICON, KIND_LABEL } from './icons.tsx'
import { TgText } from './TgText.tsx'
import { OpenInTelegram } from './OpenInTelegram.tsx'

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g

/** Caption text with plain links made clickable. */
export function Linkified({ text }: { text: string }) {
  const parts: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(URL_RE)) {
    if (m.index! > last) parts.push(text.slice(last, m.index))
    parts.push(
      <a key={m.index} href={m[0]} target="_blank" rel="noreferrer noopener">
        {m[0]}
      </a>,
    )
    last = m.index! + m[0].length
  }
  parts.push(text.slice(last))
  return <>{parts}</>
}

/** Blurred inline thumbnail first, the real preview crossfades over it. */
export function Progressive({ unit, variant, className }: { unit: Unit; variant: 'thumb' | 'preview' | 'full'; className?: string }) {
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const id = unit.ids[0]!
  const imgRef = useRef<HTMLImageElement>(null)
  useEffect(() => {
    // A picture from the browser cache can finish loading before this runs: keep it shown.
    const img = imgRef.current
    setLoaded(!!img && img.complete && img.naturalWidth > 0)
    setFailed(false)
    setAttempt(0)
  }, [id, variant])
  // A load can fail for passing reasons (a Telegram wait, the sorter restarting): retry with backoff.
  const onError = () => {
    if (attempt >= 5) return setFailed(true)
    setTimeout(() => setAttempt((a) => a + 1), 1500 * 2 ** attempt)
  }
  return (
    <span className={`progressive ${className ?? ''}`}>
      {unit.hasThumb && <img className="stripped" src={mediaUrl(id, 'stripped')} alt="" aria-hidden="true" />}
      {!failed && (
        <img
          ref={imgRef}
          className={`real ${loaded ? 'loaded' : ''}`}
          src={mediaUrl(id, variant) + (attempt ? `?retry=${attempt}` : '')}
          alt={unit.text ? unit.text.slice(0, 120) : KIND_LABEL[unit.kind]}
          onLoad={() => setLoaded(true)}
          onError={onError}
          draggable={false}
        />
      )}
      {failed && !unit.hasThumb && (
        <span className="media-missing">
          <Icon name={KIND_ICON[unit.kind] ?? 'file'} size={28} />
          Preview unavailable
        </span>
      )}
    </span>
  )
}

function FileCard({ unit }: { unit: Unit }) {
  const ext = unit.fileName?.split('.').pop()?.toUpperCase()
  return (
    <div className="file-card">
      <span className="file-icon">
        <Icon name={KIND_ICON[unit.kind] ?? 'file'} size={28} />
        {ext && ext.length <= 5 && unit.kind === 'file' && <span className="file-ext">{ext}</span>}
      </span>
      <span className="file-meta">
        <span className="file-name">{unit.fileName ?? KIND_LABEL[unit.kind]}</span>
        <span className="file-sub num">{[KIND_LABEL[unit.kind], fmtBytes(unit.size), fmtDuration(unit.duration)].filter(Boolean).join(' · ')}</span>
      </span>
    </div>
  )
}

function LinkCard({ unit }: { unit: Unit }) {
  return (
    <a className="link-card" href={unit.linkUrl ?? '#'} target="_blank" rel="noreferrer noopener">
      {unit.hasMedia && <Progressive unit={unit} variant="preview" className="link-image" />}
      <span className="link-body">
        <span className="link-site">{unit.linkSite ?? hostOf(unit.linkUrl)}</span>
        {unit.linkTitle && <span className="link-title">{unit.linkTitle}</span>}
        <span className="link-url">{unit.linkUrl}</span>
      </span>
    </a>
  )
}

const STATUS_TEXT: Record<string, string> = {
  review: 'In Review · bookmarked, sent to delete',
  queued: 'Queued',
  moving: 'Moving…',
  grace: 'Verified · leaving Saved soon',
  done: 'Moved · removed from Saved',
  kept: 'Kept in Saved',
  deleted: 'Deleted from Saved',
  failed: 'Needs attention · still in Saved',
}

export function Stage({
  unit,
  index,
  count,
  chat,
  topic,
  scopeTitle,
  filter,
  onShowAll,
  hideSorted,
  onToggleHideSorted,
  oldestFirst,
  onToggleOrder,
  onUndo,
  onOpen,
  extra,
}: {
  unit: Unit | null
  index: number
  count: number
  chat: Dialog | null
  topic: Topic | null
  scopeTitle: string | null
  filter: string
  onShowAll(): void
  hideSorted: boolean
  onToggleHideSorted(): void
  oldestFirst: boolean
  onToggleOrder(): void
  onUndo(): void
  onOpen(rect: DOMRect | null, index?: number): void
  /** Reply links and duplicate review, shown under the message. */
  extra?: ReactNode
}) {
  const mediaRef = useRef<HTMLButtonElement>(null)

  if (!unit) {
    return (
      <section className="stage stage-empty" data-tour="stage">
        <Icon
          name={filter === 'bookmarks' ? 'bookmark' : filter === 'review' ? 'warn' : 'check'}
          size={28}
          className={`empty-icon ${filter === 'bookmarks' ? 'empty-icon-bookmarks' : filter === 'review' ? 'empty-icon-review' : 'empty-icon-sorted'}`}
        />
        {(() => {
          const where = scopeTitle ? ` in ${scopeTitle}` : ''
          const [title, body] =
            filter === 'sorted'
              ? [`Nothing sorted${where} yet`, 'Messages you move, keep or delete show up here, newest first.']
              : filter === 'bookmarks'
                ? [`No bookmarks${where}`, 'Press B on a message to bookmark it. It gets pinned in the topic you move it to.']
                : filter === 'review'
                  ? [`Nothing to review${where}`, 'Bookmarked messages you delete wait here instead of being deleted.']
                  : hideSorted
                    ? ['Nothing undecided here', `Every message in this view${where} has a decision. Untick Hide sorted to see them.`]
                    : ['Nothing here', `No messages match this view${where}.`]
          return (
            <>
              <h2>{title}</h2>
              <p>{body}</p>
            </>
          )
        })()}
        {filter !== 'all' && (
          <button className="btn" onClick={onShowAll}>
            Show all messages{scopeTitle ? ` in ${scopeTitle}` : ''}
          </button>
        )}
      </section>
    )
  }
  const visual = (VISUAL.has(unit.kind) && unit.hasMedia) || isImageFile(unit)
  const album = unit.ids.length > 1
  return (
    <section className="stage" aria-label="Current message" data-tour="stage">
      <header className="stage-head">
        <span className="origin">
          <strong>{chat?.title ?? 'Saved'}</strong>
          {unit.author && unit.author !== chat?.title && <> · forwarded from {unit.author}</>} · <time dateTime={new Date(unit.date * 1000).toISOString()}>{fmtDateTime(unit.date)}</time>
        </span>
        <span className="stage-pos">
          {STATUS_TEXT[unit.status] && (
            <span className={`status-pill st-${unit.status}`}>
              {topic && (unit.status !== 'kept' && unit.status !== 'deleted') && <span className="dot" style={{ background: topicColor(topic.iconColor) }} />}
              {STATUS_TEXT[unit.status]}
              {topic && unit.status !== 'kept' && unit.status !== 'deleted' && <> · {topic.title}</>}
            </span>
          )}
          {SORTED.has(unit.status) && (
            <button className="btn btn-small" onClick={onUndo} title="Undo the action this message was part of (a batch is undone together)">
              <Icon name="undo" size={12} /> Undo
            </button>
          )}
          {unit.bookmarked && (
            <span className="status-pill st-bookmark">
              <Icon name="bookmark" size={11} /> Bookmarked
            </span>
          )}
          <OpenInTelegram id={unit.ids[0]!} />
          <span className="num">
            {nf.format(index + 1)} of {nf.format(count)}
          </span>
          <label className="toggle">
            <input type="checkbox" checked={oldestFirst} onChange={onToggleOrder} />
            Oldest first
          </label>
          <label className="toggle">
            <input type="checkbox" checked={hideSorted} onChange={onToggleHideSorted} />
            Hide sorted
          </label>
        </span>
      </header>
      <div className="stage-body" key={unit.key}>
        {visual ? (
          <button className="stage-media" ref={mediaRef} onClick={() => onOpen(mediaRef.current?.getBoundingClientRect() ?? null)} aria-label="Open in Quick Look (Space)">
            {album ? (
              // Every item of the album, like Telegram's album grid. Click one to open it in Quick Look.
              <span className={`album-grid n${Math.min(unit.ids.length, 4)}`}>
                {unit.ids.slice(0, 4).map((id, i) => (
                  <span
                    key={id}
                    className="album-cell"
                    onClick={(e) => {
                      e.stopPropagation()
                      onOpen((e.currentTarget as HTMLElement).getBoundingClientRect(), i)
                    }}
                  >
                    <Progressive unit={{ ...unit, ids: [id] }} variant="preview" />
                    {i === 3 && unit.ids.length > 4 && <b className="album-more num">+{unit.ids.length - 4}</b>}
                  </span>
                ))}
              </span>
            ) : (
              <Progressive unit={unit} variant="preview" />
            )}
            {(unit.kind === 'video' || unit.kind === 'round' || unit.kind === 'gif') && (
              <span className="play-badge">
                <Icon name="play" size={18} />
                {unit.kind === 'gif' ? 'GIF' : fmtDuration(unit.duration)}
              </span>
            )}
            {album && (
              <span className="album-badge">
                <Icon name="album" size={13} /> {unit.ids.length} items · moves together
              </span>
            )}
          </button>
        ) : unit.kind === 'link' ? (
          <LinkCard unit={unit} />
        ) : unit.kind === 'text' ? null : (
          <button className="stage-file" onClick={() => onOpen(null)} aria-label="Open in Quick Look (Space)">
            <FileCard unit={unit} />
          </button>
        )}
        {unit.text && !['text', 'link'].includes(unit.kind) && <span className="caption-label">Caption</span>}
        {unit.text && (
          <p className={`caption ${unit.kind === 'text' ? 'caption-note' : ''}`}>
            <TgText key={unit.key} id={unit.ids[0]!} fallback={unit.text} />
          </p>
        )}
        {extra}
        {(unit.width || unit.size) && visual && (
          <p className="meta num">
            {[KIND_LABEL[unit.kind], unit.width && unit.height ? `${unit.width}×${unit.height}` : '', fmtBytes(unit.size)].filter(Boolean).join(' · ')}
            {unit.dupe && <span className="dupe"> · Saved more than once</span>}
          </p>
        )}
      </div>
    </section>
  )
}
