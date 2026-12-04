import { useEffect, useState } from 'react'
import { api, nf, topicColor } from './api.ts'
import { ChatAvatar } from './ChatAvatar.tsx'
import { Sphere } from './Sphere.tsx'

interface ProgressData {
  days: { day: string; n: number }[]
  remaining: number
  total: number
  pace: number
  etaDays: number | null
  chats: { title: string; peer: string; kind: string; hasPhoto: number; n: number }[]
  topics: { title: string; iconColor: number; n: number }[]
}

const GOALS = [0, 25, 50, 100, 200]
export const readGoal = () => Number(localStorage.getItem('sorter-goal') ?? 0) || 0

/** Today against the daily goal, as a small ring. */
export function GoalRing({ today, goal, size = 16 }: { today: number; goal: number; size?: number }) {
  const r = size / 2 - 2
  const c = 2 * Math.PI * r
  const f = Math.min(1, today / Math.max(1, goal))
  return (
    <svg className={`goal-ring ${f >= 1 ? 'met' : ''}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} className="goal-track" />
      <circle cx={size / 2} cy={size / 2} r={r} className="goal-fill" strokeDasharray={`${f * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
    </svg>
  )
}

/** Days in a row the goal was met, counting today only once it's met. */
function streakOf(days: { n: number }[], goal: number) {
  if (!goal) return 0
  let i = days.length - 1
  if ((days[i]?.n ?? 0) < goal) i--
  let n = 0
  for (; i >= 0 && days[i]!.n >= goal; i--) n++
  return n
}

/** Sorting progress: last 14 days, pace, finish estimate, what's left where. */
export function Progress() {
  const [d, setD] = useState<ProgressData | null>(null)
  const [goal, setGoalState] = useState(readGoal)
  const setGoal = (g: number) => {
    localStorage.setItem('sorter-goal', String(g))
    setGoalState(g)
    window.dispatchEvent(new Event('sorter-goal'))
  }
  useEffect(() => {
    void api<ProgressData>(`/api/progress?tz=${new Date().getTimezoneOffset()}`).then(setD).catch(() => {})
  }, [])
  if (!d) return <div className="prog prog-loading" />
  const max = Math.max(1, ...d.days.map((x) => x.n))
  const today = d.days.at(-1)?.n ?? 0
  const week = d.days.slice(-7).reduce((a, x) => a + x.n, 0)
  const done = Math.max(0, d.total - d.remaining)
  const finish = d.etaDays ? new Date(Date.now() + d.etaDays * 86_400_000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : null
  return (
    <section className="prog">
      <div className="prog-hero">
        <Sphere fill={d.total ? d.remaining / d.total : 0} size={112} label={`${nf.format(d.remaining)} left to sort`} />
        <p>
          {d.remaining ? (
            <>
              <b className="num">{nf.format(d.remaining)}</b> still in the pile
              <small>Each one you decide leaves the sphere.</small>
            </>
          ) : (
            <>
              <b>All sorted</b>
              <small>Nothing left in Saved Messages to decide.</small>
            </>
          )}
        </p>
      </div>
      <div className="prog-stats num">
        <span>
          <b>{nf.format(today)}</b> today
        </span>
        <span>
          <b>{nf.format(week)}</b> this week
        </span>
        <span>
          <b>{nf.format(d.remaining)}</b> left
        </span>
      </div>
      <div className="prog-bar" role="img" aria-label={`${Math.round((done / Math.max(1, d.total)) * 100)}% sorted`}>
        <span style={{ width: `${(done / Math.max(1, d.total)) * 100}%` }} />
      </div>
      <div className="prog-days" aria-label="Decisions per day, last 14 days">
        {d.days.map((x, i) => (
          <span key={x.day} title={`${x.day}: ${x.n}`} className={i === d.days.length - 1 ? 'today' : ''}>
            <i style={{ height: `${Math.max(4, (x.n / max) * 100)}%`, opacity: x.n ? 1 : 0.25 }} />
          </span>
        ))}
      </div>
      <p className="prog-eta">
        {d.pace ? (
          <>
            About <b className="num">{nf.format(d.pace)}</b> a day. At that pace you're done around <b>{finish}</b>.
          </>
        ) : (
          'Sort a few and your pace and finish date show up here.'
        )}
      </p>
      <div className="goal">
        <div className="goal-head">
          <span>
            <b>Daily goal</b>
            {goal > 0 && (
              <small className="num">
                {today >= goal ? 'Done for today' : `${nf.format(goal - today)} to go today`}
                {streakOf(d.days, goal) > 1 && ` · ${streakOf(d.days, goal)}-day streak`}
              </small>
            )}
          </span>
          {goal > 0 && <GoalRing today={today} goal={goal} size={28} />}
        </div>
        <div className="segmented goal-seg" role="radiogroup" aria-label="Daily goal">
          {GOALS.map((g) => (
            <button key={g} role="radio" aria-checked={goal === g} className={goal === g ? 'on' : ''} onClick={() => setGoal(g)}>
              {g || 'Off'}
            </button>
          ))}
        </div>
        {goal > 0 && d.remaining > 0 && (
          <small className="goal-eta">
            At {goal} a day you're done by{' '}
            <b>{new Date(Date.now() + Math.ceil(d.remaining / goal) * 86_400_000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</b>.
          </small>
        )}
      </div>
      {d.topics.length > 0 && (
        <div className="prog-list">
          <h3>Biggest topics</h3>
          {d.topics.map((t) => (
            <div key={t.title}>
              <i style={{ background: topicColor(t.iconColor) }} />
              <span>{t.title}</span>
              <b className="num">{nf.format(t.n)}</b>
            </div>
          ))}
        </div>
      )}
      {d.chats.length > 0 && (
        <div className="prog-list">
          <h3>Most left to sort</h3>
          {d.chats.map((c) => (
            <div key={c.peer}>
              <ChatAvatar peer={c.peer} kind={c.kind} hasPhoto={c.hasPhoto} size={11} />
              <span>{c.title}</span>
              <b className="num">{nf.format(c.n)}</b>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
