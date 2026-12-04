import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fmtDate, fmtDuration, hostOf, isImageFile, topicColor, VISUAL, type Dialog, type Topic, type Unit } from './api.ts'
import { Icon, KIND_ICON, KIND_LABEL } from './icons.tsx'
import { Linkified, Progressive } from './Stage.tsx'
import { reducedMotion } from './motion.ts'

const BEHIND = 30
const AHEAD = 60

function ThumbFace({ u }: { u: Unit }) {
  if (VISUAL.has(u.kind) && u.hasMedia) return <Progressive unit={u} variant="thumb" />
  if ((u.kind === 'link' && u.hasMedia) || isImageFile(u)) return <Progressive unit={u} variant="thumb" />
  const label = u.kind === 'link' ? hostOf(u.linkUrl) : u.kind === 'file' ? u.fileName?.split('.').pop()?.toUpperCase() : u.kind === 'text' ? u.text.slice(0, 40) : fmtDuration(u.duration)
  return (
    <span className={`thumb-tile kind-${u.kind}`}>
      <Icon name={KIND_ICON[u.kind] ?? 'file'} size={18} />
      {label && <span className="tile-label">{label}</span>}
    </span>
  )
}

function Peek({ u, rect, chat }: { u: Unit; rect: DOMRect; chat: Dialog | undefined }) {
  const width = 520
  const left = Math.max(12, Math.min(window.innerWidth - width - 12, rect.left + rect.width / 2 - width / 2))
  const origin = rect.left + rect.width / 2 - left
  const visual = ((VISUAL.has(u.kind) || u.kind === 'link') && u.hasMedia) || isImageFile(u)
  return (
    <div className="popover peek" style={{ left, bottom: window.innerHeight - rect.top + 10, width, transformOrigin: `${origin}px 100%` }} role="tooltip">
      {visual ? (
        <div className="peek-media">
          <Progressive unit={u} variant="preview" />
        </div>
      ) : u.kind === 'link' ? (
        <div className="peek-link">
          <span className="link-site">{u.linkSite ?? hostOf(u.linkUrl)}</span>
          {u.linkTitle && <span className="link-title">{u.linkTitle}</span>}
        </div>
      ) : null}
      <div className="peek-body">
        <span className="peek-meta">
          <strong>{chat?.title ?? 'Saved'}</strong> · {KIND_LABEL[u.kind]} · {fmtDate(u.date)}
          {u.ids.length > 1 && <> · {u.ids.length} items</>}
        </span>
        {(u.text || u.fileName) && (
          <p className="peek-text">
            <Linkified text={(u.text || u.fileName || '').slice(0, 280)} />
          </p>
        )}
        <span className="peek-hint">Click to open · Space for Quick Look</span>
      </div>
    </div>
  )
}

export function Filmstrip({
  view,
  curIndex,
  selected,
  topicById,
  chatByPeer,
  onClick,
  onOpen,
}: {
  view: Unit[]
  curIndex: number
  selected: Set<string>
  topicById: Map<number, Topic>
  chatByPeer: Map<string, Dialog>
  onClick(u: Unit, e: React.MouseEvent): void
  onOpen(u: Unit, rect: DOMRect): void
}) {
  const stripRef = useRef<HTMLDivElement>(null)
  const [peek, setPeek] = useState<{ u: Unit; rect: DOMRect } | null>(null)
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const start = Math.max(0, curIndex - BEHIND)
  const end = Math.min(view.length, curIndex + AHEAD + 1)
  const slice = view.slice(start, end)

  useLayoutEffect(() => {
    const el = stripRef.current?.querySelector('.thumb.current') as HTMLElement | null
    el?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' })
  }, [curIndex, view])

  useEffect(() => setPeek(null), [curIndex])

  const enter = (u: Unit, el: HTMLElement) => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    hoverTimer.current = setTimeout(() => setPeek({ u, rect: el.getBoundingClientRect() }), 250)
  }
  const leave = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    setPeek(null)
  }

  // Drag the strip sideways to scroll it; a drag never counts as a click.
  const drag = useRef<{ x: number; left: number; moved: boolean } | null>(null)
  const dragged = useRef(false)
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !stripRef.current) return
    drag.current = { x: e.clientX, left: stripRef.current.scrollLeft, moved: false }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    const el = stripRef.current
    if (!d || !el) return
    const dx = e.clientX - d.x
    if (!d.moved && Math.abs(dx) > 4) {
      d.moved = true
      el.setPointerCapture(e.pointerId)
      el.classList.add('dragging')
      leave()
    }
    if (d.moved) el.scrollLeft = d.left - dx
  }
  const endDrag = () => {
    if (drag.current?.moved) dragged.current = true
    drag.current = null
    stripRef.current?.classList.remove('dragging')
  }

  return (
    <div className="filmstrip-wrap" data-tour="filmstrip">
      <div className="filmstrip" ref={stripRef} role="listbox" aria-label="Messages before and after the current one" aria-multiselectable="true"
        onMouseLeave={leave}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClickCapture={(e) => {
          if (dragged.current) {
            dragged.current = false
            e.stopPropagation()
            e.preventDefault()
          }
        }}
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
        }}
      >
        {start > 0 && <span className="strip-more num">+{start}</span>}
        {slice.map((u, i) => {
          const idx = start + i
          const topic = u.topicId ? topicById.get(u.topicId) : undefined
          const sorted = u.status !== 'pending' && u.status !== 'failed'
          return (
            <button
              key={u.key}
              data-thumb={u.key}
              role="option"
              aria-selected={selected.has(u.key)}
              aria-current={idx === curIndex}
              aria-label={`${KIND_LABEL[u.kind]}${u.text ? ': ' + u.text.slice(0, 60) : ''}`}
              className={`thumb ${idx === curIndex ? 'current' : ''} ${selected.has(u.key) ? 'selected' : ''} ${sorted ? 'sorted' : ''} st-${u.status}`}
              onClick={(e) => onClick(u, e)}
              onDoubleClick={(e) => onOpen(u, (e.currentTarget as HTMLElement).getBoundingClientRect())}
              onMouseEnter={(e) => enter(u, e.currentTarget)}
              onFocus={leave}
              tabIndex={-1}
            >
              <ThumbFace u={u} />
              {u.ids.length > 1 && (
                <span className="thumb-badge album">
                  <Icon name="album" size={10} />
                  {u.ids.length}
                </span>
              )}
              {selected.has(u.key) && (
                <span className="thumb-badge check">
                  <Icon name="check" size={10} />
                </span>
              )}
              {u.status === 'failed' && <span className="thumb-badge fail">!</span>}
              {u.bookmarked && (
                <span className="thumb-badge mark" aria-label="Bookmarked">
                  <Icon name="bookmark" size={10} />
                </span>
              )}
              {u.status === 'kept' && (
                <span className="thumb-badge keep">
                  <Icon name="keep" size={10} />
                </span>
              )}
              {topic && sorted && u.status !== 'kept' && <span className="topic-line" style={{ background: topicColor(topic.iconColor) }} />}
              {u.status === 'deleted' && <span className="topic-line deleted-line" />}
            </button>
          )
        })}
        {end < view.length && <span className="strip-more num">+{view.length - end}</span>}
      </div>
      {peek && <Peek u={peek.u} rect={peek.rect} chat={chatByPeer.get(peek.u.peer)} />}
    </div>
  )
}
