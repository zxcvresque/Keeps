import { useEffect, useState, type ReactNode } from 'react'
import type { Toast as T } from './api.ts'
import { Icon } from './icons.tsx'

function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const items = (n: number) => (n === 1 ? '1 message' : `${n} messages`)

function message(t: T, now: number): ReactNode {
  const left = t.graceUntil ? <span className="num">{clock(t.graceUntil - now)}</span> : null
  if (t.state === 'failed') return <>Needs attention: {t.error}. Saved was not touched.</>
  switch (t.kind) {
    case 'move':
      if (t.state === 'queued') return <>Moving {items(t.count)} to {t.label} · queued</>
      if (t.state === 'moving') return <>Moving {items(t.count)} to {t.label} · sending and verifying…</>
      if (t.state === 'grace')
        return (
          <>
            Moved {items(t.count)} to {t.label} · verified{left ? <> · leaves Saved in {left}</> : ' · kept in Saved (dry run)'}
          </>
        )
      return <>Moved {items(t.count)} to {t.label} · verified · removed from Saved</>
    case 'delete':
      if (t.state === 'grace') return <>Deleting {items(t.count)} from Saved{left ? <> in {left}</> : ' (dry run: not deleted)'}</>
      if (t.state === 'done') return <>Deleted {items(t.count)} from Saved{t.label ? ` · ${t.label}` : ''}</>
      return <>Deleting {items(t.count)} from Saved{t.label ? ` · ${t.label}` : ''}</>
    case 'review':
      return <>{items(t.count)} bookmarked · sent to Review, not deleted</>
    case 'keep':
      return <>Kept {items(t.count)} in Saved</>
    case 'undo':
      return t.state === 'undone' ? <>Undone: {t.label}</> : <>Undoing: {t.label}…</>
  }
}

export function Toast({ toast, onUndo, error, onDismissError }: { toast: T | null; onUndo(): void; error: string | null; onDismissError(): void }) {
  const [visible, setVisible] = useState(false)
  const [now, setNow] = useState(Date.now())
  const sig = toast ? `${toast.actionId}:${toast.kind}:${toast.state}` : ''

  useEffect(() => {
    if (!sig) return
    setVisible(true)
    const t = setTimeout(() => setVisible(false), 6000)
    return () => clearTimeout(t)
  }, [sig])

  useEffect(() => {
    if (!visible || !toast?.graceUntil) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [visible, toast?.graceUntil])

  if (error) {
    return (
      <div className="toast toast-error shown" role="alert">
        <Icon name="warn" size={14} />
        <span>{error}</span>
        <button className="toast-btn" onClick={onDismissError}>
          Dismiss
        </button>
      </div>
    )
  }
  if (!toast) return null
  const verified = (toast.kind === 'move' && (toast.state === 'grace' || toast.state === 'done')) || toast.state === 'undone'
  return (
    <div className={`toast ${visible ? 'shown' : ''} ${toast.state === 'failed' ? 'toast-error' : ''}`} role="status" aria-live="polite">
      {verified && <Icon name="check" size={14} className="toast-check" />}
      {toast.state === 'failed' && <Icon name="warn" size={14} />}
      <span>{message(toast, now)}</span>
      {toast.kind !== 'undo' && (
        <button className="toast-btn" onClick={onUndo}>
          <Icon name="undo" size={13} /> Undo <kbd>⌘Z</kbd>
        </button>
      )}
    </div>
  )
}
