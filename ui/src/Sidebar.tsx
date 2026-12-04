import { useState } from 'react'
import { avatarUrl, nf, type Dialog } from './api.ts'
import { Icon, type IconName } from './icons.tsx'
import { ChatAvatar } from './ChatAvatar.tsx'

const FILTERS: [string, string, IconName][] = [
  ['all', 'All', 'all'],
  ['media', 'Photos & Videos', 'photo'],
  ['links', 'Links', 'link'],
  ['files', 'Files', 'file'],
  ['gifs', 'GIFs & Stickers', 'gif'],
  ['music', 'Music', 'music'],
  ['voice', 'Voice', 'voice'],
  ['dupes', 'Duplicates', 'album'],
]

/** Lists of what you already decided on, each with its own pastel tint (not slices of All). */
const DECIDED: [string, string, IconName][] = [
  ['sorted', 'Sorted', 'check'],
  ['bookmarks', 'Bookmarked', 'bookmark'],
  ['review', 'Review', 'warn'],
]

const KIND_ICON: Record<string, IconName> = { self: 'notes', user: 'user', bot: 'user', group: 'group', channel: 'channel' }

const Avatar = ({ d }: { d: Dialog }) => <ChatAvatar peer={d.peer} kind={d.kind} hasPhoto={d.hasPhoto} />

export function Sidebar({
  dialogs,
  filter,
  chat,
  counts,
  onFilter,
  onChat,
  rules = [],
  snoozed = 0,
  onUnsnooze,
  onGroups,
  group = null,
}: {
  /** Phone: open the group cards. */
  onGroups?(): void
  /** Label of the group being reviewed, when the group filter is on. */
  group?: string | null
  snoozed?: number
  onUnsnooze?(): void
  rules?: { id: number; label: string; count: number; mode: string; color: string }[]
  dialogs: Dialog[]
  filter: string
  chat: string | null
  counts: Record<string, number>
  onFilter(f: string): void
  onChat(c: string | null): void
}) {
  const [q, setQ] = useState('')
  const [idleOpen, setIdleOpen] = useState(false)
  const shown = q ? dialogs.filter((d) => d.title.toLowerCase().includes(q.toLowerCase())) : dialogs
  return (
    <nav className="sidebar" aria-label="Filters and saved chats" data-tour="sidebar">
      <h2 className="side-h">Library</h2>
      <ul className="side-list">
        {FILTERS.map(([key, label, icon]) => (
          <li key={key}>
            <button className={`side-row ${filter === key ? 'active' : ''}`} onClick={() => onFilter(key)} aria-current={filter === key}>
              <Icon name={icon} className="side-icon" />
              <span className="side-label">{label}</span>
              <span className="side-count num">{counts[key] ? nf.format(counts[key]) : ''}</span>
            </button>
          </li>
        ))}
        {onGroups && (
          <li>
            <button className="side-row" onClick={onGroups}>
              <Icon name="sparkles" className="side-icon" />
              <span className="side-label">Groups</span>
            </button>
          </li>
        )}
        {group && (
          <li>
            <button className="side-row active" aria-current="true" onClick={() => onFilter('group')}>
              <Icon name="album" className="side-icon" />
              <span className="side-label">{group}</span>
            </button>
          </li>
        )}
      </ul>
      <h2 className="side-h">Decided</h2>
      <ul className="side-list">
        {DECIDED.map(([key, label, icon]) => (
          <li key={key}>
            <button className={`side-row tinted tint-${key} ${filter === key ? 'active' : ''}`} onClick={() => onFilter(key)} aria-current={filter === key}>
              <span className="side-chip"><Icon name={icon} size={12} /></span>
              <span className="side-label">{label}</span>
              <span className="side-count num">{counts[key] ? nf.format(counts[key]) : ''}</span>
            </button>
          </li>
        ))}
      </ul>
      {(rules.length > 0 || snoozed > 0) && (
        <>
          <h2 className="side-h">Auto sort</h2>
          <ul className="side-list">
            {snoozed > 0 && (
              <li>
                <button className="side-row" onClick={onUnsnooze} title="Show the snoozed auto-sort suggestions again">
                  <span className="side-chip rule-chip" style={{ background: 'var(--accent)' }}>
                    <Icon name="sparkles" size={11} />
                  </span>
                  <span className="side-label">Suggestions</span>
                  <span className="side-count num">{nf.format(snoozed)}</span>
                </button>
              </li>
            )}
            {rules.filter((r) => r.count > 0 || filter === `rule:${r.id}`).map((r) => (
              <li key={r.id}>
                <button className={`side-row ${filter === `rule:${r.id}` ? 'active' : ''} ${r.count ? '' : 'idle'}`} onClick={() => onFilter(`rule:${r.id}`)} aria-current={filter === `rule:${r.id}`} title={r.mode === 'auto' ? 'Automatic: new ones move on their own' : r.mode === 'delete' ? 'To delete: review, then delete them all' : 'Review first'}>
                  <span className="side-chip rule-chip" style={{ background: r.color }}>
                    <Icon name={r.mode === 'auto' ? 'sparkles' : r.mode === 'delete' ? 'trash' : 'check'} size={11} />
                  </span>
                  <span className="side-label">{r.label}</span>
                  <span className="side-count num">{r.count ? nf.format(r.count) : ''}</span>
                </button>
              </li>
            ))}
            {/* Rules with nothing waiting keep working on new saves; they stay out of the way until opened. */}
            {rules.some((r) => !r.count && filter !== `rule:${r.id}`) && (
              <li>
                <button className="side-row side-more" onClick={() => setIdleOpen((v) => !v)} aria-expanded={idleOpen}>
                  <span className="side-chip"><Icon name="chevron" size={10} /></span>
                  <span className="side-label">Running in background</span>
                  <span className="side-count num">{rules.filter((r) => !r.count).length}</span>
                </button>
              </li>
            )}
            {idleOpen &&
              rules.filter((r) => !r.count && filter !== `rule:${r.id}`).map((r) => (
              <li key={r.id}>
                <button className={`side-row ${filter === `rule:${r.id}` ? 'active' : ''} ${r.count ? '' : 'idle'}`} onClick={() => onFilter(`rule:${r.id}`)} aria-current={filter === `rule:${r.id}`} title={r.mode === 'auto' ? 'Automatic: new ones move on their own' : r.mode === 'delete' ? 'To delete: review, then delete them all' : 'Review first'}>
                  <span className="side-chip rule-chip" style={{ background: r.color }}>
                    <Icon name={r.mode === 'auto' ? 'sparkles' : r.mode === 'delete' ? 'trash' : 'check'} size={11} />
                  </span>
                  <span className="side-label">{r.label}</span>
                  <span className="side-count num">{r.count ? nf.format(r.count) : ''}</span>
                </button>
              </li>
              ))}
          </ul>
        </>
      )}
      <h2 className="side-h">
        Saved chats <span className="num side-h-count">{dialogs.length}</span>
      </h2>
      <div className="side-search">
        <Icon name="search" size={13} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter chats" aria-label="Filter chats" />
      </div>
      <ul className="side-list chats">
        {chat && (
          <li>
            <button className="side-row" onClick={() => onChat(null)}>
              <span className="avatar">
                <Icon name="all" size={14} />
              </span>
              <span className="side-label">All chats</span>
            </button>
          </li>
        )}
        {shown.map((d) => {
          const done = d.total ? 1 - d.remaining / d.total : 1
          return (
            <li key={d.peer}>
              <button className={`side-row chat-row ${chat === d.peer ? 'active' : ''}`} onClick={() => onChat(chat === d.peer ? null : d.peer)} aria-current={chat === d.peer}>
                <Avatar d={d} />
                <span className="chat-main">
                  <span className="side-label">{d.title}</span>
                  <span className="chat-progress" aria-hidden="true">
                    <span style={{ width: `${done * 100}%` }} />
                  </span>
                </span>
                <span className="side-count num" aria-label={`${d.remaining} left`}>
                  {d.remaining ? nf.format(d.remaining) : <Icon name="check" size={13} className="done-check" />}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
