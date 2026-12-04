import { useState } from 'react'
import { api, nf, topicColor, type Topic } from './api.ts'
import { GlassFolder } from './GlassFolder.tsx'
import { Icon } from './icons.tsx'
import { GroqPick } from './GroqPick.tsx'

export interface RuleInfo { id: number; kind: 'site' | 'name' | 'author'; value: string; topicId: number; mode: 'auto' | 'review' | 'delete'; ids: number[] }
export interface Candidate { kind: RuleInfo['kind']; value: string; pending: number; topicId: number | null; seen: number }

export const WHAT: Record<RuleInfo['kind'], (v: string) => string> = {
  site: (v) => `links from ${v}`,
  name: (v) => `files named like “${v.replace(' .', '….')}”`,
  author: (v) => `messages forwarded from ${v}`,
}
export const ruleLabel = (r: Pick<RuleInfo, 'kind' | 'value'>) => (r.kind === 'site' ? r.value : r.kind === 'name' ? r.value.replace(' .', '….') : r.value)

/** "These keep coming up. Auto-sort them?" One suggestion at a time, above the stage. */
export function RuleOffer({ c, topics, left, groq, onDone, onSkip, onSnooze, onCreateTopic }: { c: Candidate; topics: Topic[]; left: number; groq: boolean; onDone(): void; onSkip(): void; onSnooze(): void; onCreateTopic(title: string, iconColor: number, description: string): Promise<number> }) {
  const open = topics.filter((t) => t.id !== 1 && !t.closed)
  const [topicId, setTopicId] = useState<number | ''>(c.topicId ?? '')
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const guess = open.find((t) => t.id === c.topicId)
  const add = async (mode: 'auto' | 'review') => {
    if (!topicId) return
    setBusy(true)
    await api('/api/rules/add', { kind: c.kind, value: c.value, topicId, mode }).catch(() => {})
    onDone()
  }
  // Never deletes straight away: collects them under Auto sort to review, then delete from there.
  const deleteAll = async () => {
    setBusy(true)
    await api('/api/rules/add', { kind: c.kind, value: c.value, topicId: 0, mode: 'delete' }).catch(() => {})
    onDone()
  }
  return (
    <div className="rule-offer" role="region" aria-label="Auto-sort suggestion" tabIndex={0}>
      <span className="rule-offer-icon"><Icon name="sparkles" size={16} /></span>
      <p>
        <b className="num">{nf.format(c.pending)}</b> {WHAT[c.kind](c.value)} are waiting
        {guess ? (
          <>
            . {c.seen} like them went to <b>{guess.title}</b>.
          </>
        ) : (
          '.'
        )}{' '}
        Sort them automatically?
      </p>
      {!guess && groq && !topicId && (
        <GroqPick
          compact
          query={{ kind: c.kind, value: c.value }}
          topics={topics}
          onUse={(id) => setTopicId(id)}
          onCreate={(title, color, desc) => void onCreateTopic(title, color, desc).then((id) => setTopicId(id))}
        />
      )}
      {!guess && (
        <select value={topicId} onChange={(e) => setTopicId(Number(e.target.value) || '')} aria-label="Topic for these">
          <option value="">Choose topic…</option>
          {open.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </select>
      )}
      <span className="rule-offer-actions">
        <button className="btn btn-default btn-small" disabled={!topicId || busy} onClick={() => void add('auto')} title="Move all of them now, and future ones as they arrive">
          Yes, auto-sort
        </button>
        <button className="btn btn-small" disabled={!topicId || busy} onClick={() => void add('review')} title="Collect them under Auto sort in the sidebar to check first">
          Review first
        </button>
        {confirmDelete ? (
          <button className="btn btn-small btn-danger-fill" disabled={busy} onClick={() => void deleteAll()} title="Collects them under Auto sort in the sidebar; nothing is deleted until you confirm there">
            Review {nf.format(c.pending)} to delete?
          </button>
        ) : (
          <button className="btn btn-small" disabled={busy} onClick={() => setConfirmDelete(true)}>
            Delete all
          </button>
        )}
        <button className="btn btn-plain btn-small" onClick={onSkip} title="Skip this one; it comes back next time">
          Not now
        </button>
        <button className="btn btn-plain btn-small rule-snooze" onClick={onSnooze} title="Hide all suggestions; bring them back from Auto sort → Suggestions in the sidebar">
          Snooze all{left > 1 ? ` (${left})` : ''}
        </button>
      </span>
    </div>
  )
}

/** Shown while looking at a review rule's messages: approve them all, make it automatic, or drop the rule. */
export function RuleBar({ rule, topic, onChange }: { rule: RuleInfo; topic: Topic | undefined; onChange(): void }) {
  const [busy, setBusy] = useState(false)
  const run = async (path: string, body: object) => {
    setBusy(true)
    await api(path, body).catch(() => {})
    setBusy(false)
    onChange()
  }
  const [confirm, setConfirm] = useState(false)
  if (rule.mode === 'delete')
    return (
      <div className="rule-offer rule-bar">
        <span className="rule-offer-icon rule-delete-icon"><Icon name="trash" size={16} /></span>
        <p>
          <b className="num">{nf.format(rule.ids.length)}</b> {WHAT[rule.kind](rule.value)} → <b>Delete</b>
        </p>
        <span className="rule-offer-actions">
          {confirm ? (
            <button className="btn btn-small btn-danger-fill" disabled={busy || !rule.ids.length} onClick={() => void run('/api/rules/apply', { id: rule.id }).then(() => setConfirm(false))} title="Bookmarked ones go to Review instead. Undo works as usual.">
              Delete {nf.format(rule.ids.length)} from Saved?
            </button>
          ) : (
            <button className="btn btn-small" disabled={busy || !rule.ids.length} onClick={() => setConfirm(true)}>
              Delete all {nf.format(rule.ids.length)}
            </button>
          )}
          <button className="btn btn-plain btn-small" disabled={busy} onClick={() => void run('/api/rules/delete', { id: rule.id })}>
            Delete rule
          </button>
        </span>
      </div>
    )
  return (
    <div className="rule-offer rule-bar">
      {topic && <GlassFolder color={topicColor(topic.iconColor)} size={22} />}
      <p>
        <b className="num">{nf.format(rule.ids.length)}</b> {WHAT[rule.kind](rule.value)} → <b>{topic?.title ?? 'missing topic'}</b>
      </p>
      <span className="rule-offer-actions">
        <button className="btn btn-default btn-small" disabled={busy || !rule.ids.length} onClick={() => void run('/api/rules/apply', { id: rule.id })}>
          Move all {nf.format(rule.ids.length)}
        </button>
        <button className="btn btn-small" disabled={busy} onClick={() => void run('/api/rules/mode', { id: rule.id, mode: 'auto' })}>
          Make automatic
        </button>
        <button className="btn btn-plain btn-small" disabled={busy} onClick={() => void run('/api/rules/delete', { id: rule.id })}>
          Delete rule
        </button>
      </span>
    </div>
  )
}
