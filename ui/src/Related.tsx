import { useState } from 'react'
import { fmtBytes, fmtDate, fmtDateTime, hostOf, isImageFile, VISUAL, type Dialog, type Unit } from './api.ts'
import { Icon, KIND_ICON } from './icons.tsx'
import { Progressive } from './Stage.tsx'

const titleOf = (u: Unit) => (u.linkTitle || u.fileName || u.text.split('\n').find((l) => l.trim()) || hostOf(u.linkUrl) || u.kind).trim()

function Mini({ u, onClick }: { u: Unit; onClick(): void }) {
  return (
    <button className="rel-item" onClick={onClick} title="Go to this message">
      <span className="rel-thumb">
        {((VISUAL.has(u.kind) || u.kind === 'link') && u.hasMedia) || isImageFile(u) ? <Progressive unit={u} variant="thumb" /> : <Icon name={KIND_ICON[u.kind] ?? 'file'} size={14} />}
      </span>
      <span className="rel-text">
        <b>{titleOf(u)}</b>
        <small className="num">{fmtDate(u.date)}</small>
      </span>
    </button>
  )
}

/**
 * Replies belong together: a reply is written because of the message it answers. Show both
 * directions, so the connection is visible before deciding.
 */
export function Related({ replyTo, replies, onJump }: { replyTo: Unit | null; replies: Unit[]; onJump(u: Unit): void }) {
  if (!replyTo && !replies.length) return null
  return (
    <section className="rel" aria-label="Connected messages">
      {replyTo && (
        <div className="rel-group">
          <h3>
            <Icon name="undo" size={11} /> Reply to
          </h3>
          <Mini u={replyTo} onClick={() => onJump(replyTo)} />
        </div>
      )}
      {replies.length > 0 && (
        <div className="rel-group">
          <h3>
            <Icon name="text" size={11} /> {replies.length === 1 ? '1 reply' : `${replies.length} replies`} to this
          </h3>
          {replies.map((r) => (
            <Mini key={r.key} u={r} onClick={() => onJump(r)} />
          ))}
        </div>
      )}
    </section>
  )
}

/**
 * Copies of the same file side by side (same Telegram file, or same name and size), each with its
 * date, chat and caption, and the four sensible choices.
 */
export function DupeReview({ copies, chats, onKeep, onDelete, onKeepOnly }: { copies: Unit[]; chats: Map<string, Dialog>; onKeep(units: Unit[]): void; onDelete(units: Unit[]): void; onKeepOnly(keep: Unit, drop: Unit[]): void }) {
  const [confirmAll, setConfirmAll] = useState(false)
  const open = copies.filter((u) => u.status === 'pending' || u.status === 'failed' || u.status === 'review')
  return (
    <section className="dupes" aria-label="Duplicate copies">
      <header className="dupes-head">
        <b>
          {copies.length} copies of {copies[0]?.fileName ?? 'this file'}
        </b>
        <small>Same name and size{copies[0]?.size ? ` · ${fmtBytes(copies[0].size)}` : ''}. Captions can differ, so check them before choosing.</small>
      </header>
      <div className="dupes-grid">
        {copies.map((u) => (
          <article key={u.key} className={`dupe-card ${open.includes(u) ? '' : 'done'}`}>
            <span className="dupe-meta num">
              {fmtDateTime(u.date)} · {chats.get(u.peer)?.title ?? 'Saved'}
            </span>
            <p className={`dupe-caption ${u.text ? '' : 'none'}`}>{u.text || 'No caption'}</p>
            {open.includes(u) ? (
              <button className="btn btn-small" onClick={() => onKeepOnly(u, open.filter((x) => x !== u))}>
                Keep only this one
              </button>
            ) : (
              <span className="dupe-status">{u.status === 'kept' ? 'Kept' : 'Decided'}</span>
            )}
          </article>
        ))}
      </div>
      <footer className="dupes-actions">
        <button className="btn btn-small" disabled={!open.length} onClick={() => onKeep(open)}>
          Keep all
        </button>
        {confirmAll ? (
          <button className="btn btn-small btn-danger-fill" onClick={() => onDelete(open)}>
            Delete all {open.length} from Saved?
          </button>
        ) : (
          <button className="btn btn-small" disabled={!open.length} onClick={() => setConfirmAll(true)}>
            Delete all
          </button>
        )}
      </footer>
    </section>
  )
}
