import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { BIG_VIDEO_BYTES, fmtBytes, fmtDate, fmtDateTime, fmtDuration, isImageFile, isVideoFile, mediaUrl, type Dialog, type Unit } from './api.ts'
import { Icon, KIND_ICON, KIND_LABEL } from './icons.tsx'
import { Linkified, Progressive } from './Stage.tsx'
import { reducedMotion } from './motion.ts'
import './quicklook.css'

const TEXT_EXT = new Set(['txt', 'md', 'log', 'csv', 'json'])
const TEXT_PREVIEW_CAP = 300_000 // characters; longer files are truncated, with a note to download

/** A PDF or text file's content, fetched only once "Preview" is clicked. */
function FilePreview({ id, fileName, kind, onBack }: { id: number; fileName: string | null; kind: 'pdf' | 'text'; onBack(): void }) {
  const [text, setText] = useState<{ body: string; truncated: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (kind !== 'text') return
    let cancelled = false
    setText(null)
    setError(null)
    fetch(mediaUrl(id, 'full'))
      .then((r) => {
        if (!r.ok) throw new Error(`Couldn't load the file (${r.status})`)
        return r.text()
      })
      .then((body) => {
        if (cancelled) return
        setText({ body: body.slice(0, TEXT_PREVIEW_CAP), truncated: body.length > TEXT_PREVIEW_CAP })
      })
      .catch((e: Error) => !cancelled && setError(e.message))
    return () => {
      cancelled = true
    }
  }, [id, kind])

  return (
    <div className="ql-preview">
      <button className="tool-btn ql-preview-back" onClick={onBack} aria-label="Hide preview" title="Hide preview">
        <Icon name="close" size={14} />
      </button>
      {kind === 'pdf' ? (
        <iframe className="ql-pdf" src={mediaUrl(id, 'full')} title={fileName ?? 'PDF'} />
      ) : error ? (
        <p className="ql-preview-error">{error}</p>
      ) : !text ? (
        <p className="ql-preview-loading">Loading…</p>
      ) : (
        <div className="ql-text">
          <pre>{text.body}</pre>
          {text.truncated && <p className="ql-preview-note">Shown up to the first {TEXT_PREVIEW_CAP.toLocaleString()} characters. Download for the rest.</p>}
        </div>
      )}
    </div>
  )
}

/** Five still frames across a big video, fetched one by one; "Play anyway" streams it. */
function VideoFrames({ id, onPlay }: { id: number; onPlay(): void }) {
  const [big, setBig] = useState(0)
  const [failed, setFailed] = useState<Set<number>>(new Set())
  return (
    <div className="ql-frames">
      <div className="ql-frame-main">
        {failed.has(big) ? <p className="ql-preview-error">Couldn't read this part of the video.</p> : <img key={big} src={`/api/media/${id}/frame/${big}`} alt={`Frame ${big + 1} of 5`} onError={() => setFailed((f) => new Set(f).add(big))} />}
      </div>
      <div className="ql-frame-strip">
        {[0, 1, 2, 3, 4].map((n) => (
          <button key={n} className={`ql-frame-thumb ${n === big ? 'on' : ''}`} onClick={() => setBig(n)} aria-label={`Show frame ${n + 1}`}>
            {!failed.has(n) && <img src={`/api/media/${id}/frame/${n}`} alt="" loading="lazy" onError={() => setFailed((f) => new Set(f).add(n))} />}
          </button>
        ))}
        <button className="btn btn-default ql-play-anyway" onClick={onPlay}>
          Play anyway
        </button>
      </div>
      <p className="ql-preview-note">Large video: showing 5 frames instead of loading the whole file.</p>
    </div>
  )
}

const MIN_ZOOM = 1 // fit
const MAX_ZOOM = 8
const STEP = 1.5
const clampZoom = (s: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s))

type View = { s: number; x: number; y: number; rot: number; smooth: boolean }
const FIT: View = { s: 1, x: 0, y: 0, rot: 0, smooth: false }

function Svg({ d }: { d: string }) {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d={d} stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
const MINUS = 'M5 12H19'
const ROT_LEFT = 'M3 12a9 9 0 1 0 2.64-6.36L3 8.3M3 3v5.3h5.3'
const ROT_RIGHT = 'M21 12a9 9 0 1 1-2.64-6.36L21 8.3M21 3v5.3h-5.3'
const FIT_ICON = 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'

/**
 * A photo that can be zoomed (Ctrl/Cmd+scroll, pinch, double-click, toolbar, keys), panned by dragging
 * once zoomed, and rotated in quarter turns. Mount it with a key per image so each one starts fitted.
 */
function ZoomableImage({ unit, variant }: { unit: Unit; variant: 'preview' | 'full' }) {
  const boxRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [view, setView] = useState<View>(FIT)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<{ dist: number; mid: { x: number; y: number } } | null>(null)
  const [dragging, setDragging] = useState(false)

  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const sizeRef = useRef(size)
  sizeRef.current = size

  /** Keeps the zoomed picture covering the viewport instead of drifting off into empty space. */
  const clampPan = useCallback((v: View): View => {
    if (v.s <= MIN_ZOOM) return { ...v, s: MIN_ZOOM, x: 0, y: 0 }
    const { w, h } = sizeRef.current
    const img = boxRef.current?.querySelector<HTMLImageElement>('img.real')
    const turned = Math.abs(v.rot / 90) % 2 === 1
    let fw = w
    let fh = h
    if (img?.naturalWidth && img.naturalHeight) {
      const nw = turned ? img.naturalHeight : img.naturalWidth
      const nh = turned ? img.naturalWidth : img.naturalHeight
      const k = Math.min(w / nw, h / nh)
      fw = nw * k
      fh = nh * k
    }
    const bx = Math.max(0, (fw * v.s - w) / 2)
    const by = Math.max(0, (fh * v.s - h) / 2)
    return { ...v, x: Math.min(bx, Math.max(-bx, v.x)), y: Math.min(by, Math.max(-by, v.y)) }
  }, [])

  /** Zooms to `next` keeping the viewport point (px, py), measured from the centre, still. */
  const zoomAt = useCallback(
    (next: (s: number) => number, px: number, py: number, smooth: boolean) =>
      setView((v) => {
        const s = clampZoom(next(v.s))
        const k = s / v.s
        return clampPan({ ...v, s, x: px - k * (px - v.x), y: py - k * (py - v.y), smooth })
      }),
    [clampPan],
  )

  const fromCentre = (clientX: number, clientY: number) => {
    const r = boxRef.current!.getBoundingClientRect()
    return { x: clientX - r.left - r.width / 2, y: clientY - r.top - r.height / 2 }
  }

  const zoomIn = useCallback(() => zoomAt((s) => s * STEP, 0, 0, true), [zoomAt])
  const zoomOut = useCallback(() => zoomAt((s) => s / STEP, 0, 0, true), [zoomAt])
  const fit = useCallback(() => setView((v) => ({ ...FIT, rot: v.rot, smooth: true })), [])
  const rotate = useCallback((dir: 1 | -1) => setView((v) => ({ ...FIT, rot: v.rot + dir * 90, smooth: true })), [])

  // Ctrl/Cmd+scroll and trackpad pinch (a wheel event with ctrlKey). Needs a non-passive listener to stop page zoom.
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY
      const factor = Math.exp(-Math.max(-30, Math.min(30, dy)) * 0.01)
      const p = fromCentre(e.clientX, e.clientY)
      zoomAt((s) => s * factor, p.x, p.y, false)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  // Keys. Space and Esc stay with the app, which closes Quick Look on them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.key === '+' || e.key === '=') zoomIn()
      else if (e.key === '-' || e.key === '_') zoomOut()
      else if (e.key === '0') fit()
      else if (e.key === 'r' || e.key === 'R') rotate(e.shiftKey ? -1 : 1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoomIn, zoomOut, fit, rotate])

  const pinchState = () => {
    const [a, b] = [...pointers.current.values()]
    if (!a || !b) return null
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: fromCentre((a.x + b.x) / 2, (a.y + b.y) / 2) }
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.ql-zoom-bar')) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    e.currentTarget.setPointerCapture(e.pointerId)
    gesture.current = pointers.current.size >= 2 ? pinchState() : null
    setDragging(true)
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const prev = pointers.current.get(e.pointerId)
    if (!prev) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.current.size >= 2) {
      const now = pinchState()
      const was = gesture.current
      gesture.current = now
      if (!now || !was || !was.dist) return
      const k = now.dist / was.dist
      setView((v) => {
        const s = clampZoom(v.s * k)
        const r = s / v.s
        // Zoom around the old midpoint, then follow the midpoint's movement.
        const x = was.mid.x - r * (was.mid.x - v.x) + (now.mid.x - was.mid.x)
        const y = was.mid.y - r * (was.mid.y - v.y) + (now.mid.y - was.mid.y)
        return clampPan({ ...v, s, x, y, smooth: false })
      })
      return
    }
    const dx = e.clientX - prev.x
    const dy = e.clientY - prev.y
    setView((v) => (v.s > MIN_ZOOM ? clampPan({ ...v, x: v.x + dx, y: v.y + dy, smooth: false }) : v))
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId)
    gesture.current = pointers.current.size >= 2 ? pinchState() : null
    if (pointers.current.size === 0) setDragging(false)
  }
  const onDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.ql-zoom-bar')) return
    const p = fromCentre(e.clientX, e.clientY)
    if (view.s > MIN_ZOOM) fit()
    else zoomAt(() => 2, p.x, p.y, true)
  }

  const turned = Math.abs(view.rot / 90) % 2 === 1
  const zoomed = view.s > MIN_ZOOM + 0.001
  return (
    <div
      ref={boxRef}
      className={`ql-zoom ${zoomed ? 'zoomed' : ''} ${dragging ? 'dragging' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
    >
      <div
        className={`ql-zoom-stage ${view.smooth ? 'smooth' : ''}`}
        style={{
          width: turned ? size.h : size.w,
          height: turned ? size.w : size.h,
          transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.s}) rotate(${view.rot}deg)`,
        }}
      >
        <Progressive unit={unit} variant={variant} className="ql-image" />
      </div>
      <div className="ql-zoom-bar" role="toolbar" aria-label="Zoom and rotate" onDoubleClick={(e) => e.stopPropagation()}>
        <button className="tool-btn" onClick={zoomOut} disabled={!zoomed} aria-label="Zoom out (−)" title="Zoom out (−)">
          <Svg d={MINUS} />
        </button>
        <button className="ql-zoom-level num" onClick={fit} aria-label="Zoom level, click to fit (0)" title="Fit (0)">
          {Math.round(view.s * 100)}%
        </button>
        <button className="tool-btn" onClick={zoomIn} disabled={view.s >= MAX_ZOOM} aria-label="Zoom in (+)" title="Zoom in (+)">
          <Icon name="plus" />
        </button>
        <span className="ql-zoom-sep" aria-hidden="true" />
        <button className="tool-btn" onClick={() => rotate(-1)} aria-label="Rotate left (Shift+R)" title="Rotate left (Shift+R)">
          <Svg d={ROT_LEFT} />
        </button>
        <button className="tool-btn" onClick={() => rotate(1)} aria-label="Rotate right (R)" title="Rotate right (R)">
          <Svg d={ROT_RIGHT} />
        </button>
        <button className="tool-btn" onClick={() => setView({ ...FIT, smooth: true })} disabled={!zoomed && view.rot % 360 === 0} aria-label="Reset zoom and rotation" title="Reset">
          <Svg d={FIT_ICON} />
        </button>
      </div>
    </div>
  )
}

/** Fullscreen preview that grows out of the thumbnail it was opened from and returns along the same path. */
export function QuickLook({ unit, from, chat, onClose, startIndex = 0 }: { unit: Unit; from: DOMRect | null; chat: Dialog | null; onClose(): void; startIndex?: number }) {
  const frameRef = useRef<HTMLDivElement>(null)
  const [albumIndex, setAlbumIndex] = useState(startIndex)
  const [closing, setClosing] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const id = unit.ids[Math.min(albumIndex, unit.ids.length - 1)]!
  const single: Unit = { ...unit, ids: [id] }
  const ext = (unit.fileName ?? '').split('.').pop()?.toLowerCase() ?? ''
  const previewKind = ext === 'pdf' ? 'pdf' : TEXT_EXT.has(ext) ? 'text' : null
  useEffect(() => setPreviewing(false), [id])

  useLayoutEffect(() => {
    const el = frameRef.current
    if (!el || !from || reducedMotion()) return
    const to = el.getBoundingClientRect()
    const sx = from.width / to.width
    const sy = from.height / to.height
    el.animate(
      [
        { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${sx}, ${sy})`, opacity: 0.4 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 340, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
    )
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const close = () => {
    const el = frameRef.current
    if (!el || !from || closing || reducedMotion()) return onClose()
    setClosing(true)
    const to = el.getBoundingClientRect()
    el.animate(
      [{ transform: 'none', opacity: 1 }, { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: 0.3 }],
      { duration: 240, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
    ).onfinish = onClose
  }

  const playable = unit.kind === 'video' || unit.kind === 'gif' || unit.kind === 'round' || isVideoFile(unit)
  const [playBig, setPlayBig] = useState(false)
  const big = playable && !playBig && (unit.size ?? 0) > BIG_VIDEO_BYTES && !!unit.duration
  const audio = unit.kind === 'audio' || unit.kind === 'voice'
  return (
    <div className={`quicklook ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-label="Quick Look" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="ql-frame" ref={frameRef}>
        <header className="ql-head">
          <span className="ql-title">
            <strong>{chat?.title ?? 'Saved'}</strong> · {KIND_LABEL[unit.kind]} · {fmtDateTime(unit.date)}
            {unit.ids.length > 1 && (
              <span className="num">
                {' '}
                · {albumIndex + 1} of {unit.ids.length}
              </span>
            )}
          </span>
          <span className="ql-actions">
            {unit.hasMedia && (
              <a className="tool-btn" href={mediaUrl(id, 'full')} download aria-label="Download original">
                <Icon name="download" />
              </a>
            )}
            <button className="tool-btn" onClick={close} aria-label="Close (Space or Esc)">
              <Icon name="close" />
            </button>
          </span>
        </header>
        <div className="ql-body">
          {big && unit.hasMedia ? (
            <VideoFrames key={id} id={id} onPlay={() => setPlayBig(true)} />
          ) : playable && unit.hasMedia ? (
            <video key={id} src={mediaUrl(id, 'full')} controls autoPlay loop={unit.kind === 'gif'} muted={unit.kind === 'gif'} playsInline poster={mediaUrl(id, 'preview')} />
          ) : (unit.kind === 'photo' && unit.hasMedia) || isImageFile(unit) ? (
            <ZoomableImage key={`${unit.key}:${id}`} unit={single} variant="full" />
          ) : (unit.kind === 'sticker' || unit.kind === 'link') && unit.hasMedia ? (
            <Progressive key={id} unit={single} variant="preview" className="ql-image" />
          ) : previewing && previewKind && unit.hasMedia ? (
            <FilePreview key={id} id={id} fileName={unit.fileName} kind={previewKind} onBack={() => setPreviewing(false)} />
          ) : (
            <div className="ql-file">
              <Icon name={KIND_ICON[unit.kind] ?? 'file'} size={44} />
              <span className="file-name">{unit.fileName ?? KIND_LABEL[unit.kind]}</span>
              <span className="file-sub num">{[fmtBytes(unit.size), fmtDuration(unit.duration)].filter(Boolean).join(' · ')}</span>
              {audio && unit.hasMedia && <audio src={mediaUrl(id, 'full')} controls autoPlay />}
              {previewKind && unit.hasMedia && (
                <button className="btn btn-default ql-preview-btn" onClick={() => setPreviewing(true)}>
                  Preview {previewKind === 'pdf' ? 'PDF' : 'text'}
                </button>
              )}
            </div>
          )}
          {unit.ids.length > 1 && (
            <div className="ql-album">
              <button className="btn" disabled={albumIndex === 0} onClick={() => setAlbumIndex((i) => i - 1)}>
                Previous in album
              </button>
              <button className="btn" disabled={albumIndex >= unit.ids.length - 1} onClick={() => setAlbumIndex((i) => i + 1)}>
                Next in album
              </button>
            </div>
          )}
        </div>
        {unit.text && (
          <p className="ql-caption">
            <Linkified text={unit.text} />
          </p>
        )}
      </div>
    </div>
  )
}
