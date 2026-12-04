import { useEffect, useRef, useState } from 'react'
import { api, ledgerUrl, nf, type AppState, type AttentionJob } from './api.ts'
import { Icon } from './icons.tsx'
import { GoalRing, Progress, readGoal } from './Progress.tsx'
import { EnvSettings } from './EnvSettings.tsx'
import { motionSetting, reducedMotion, setMotion, type MotionSetting } from './motion.ts'

function eta(s: number): string {
  if (s < 60) return `${s}s`
  const m = Math.round(s / 60)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
}

/** The activity viewer: always-visible progress, Xcode/Safari style, in the middle of the toolbar. */
function Activity({ state, onOpen, open }: { state: AppState; onOpen(): void; open: boolean }) {
  const c = state.summary.counts
  const total = Math.max(1, state.total)
  const left = (c.done ?? 0) + (c.deleted ?? 0)
  const grace = c.grace ?? 0
  const queued = (c.queued ?? 0) + (c.moving ?? 0)
  const kept = c.kept ?? 0
  const failed = c.failed ?? 0
  const sorted = left + grace + queued + kept
  const pct = Math.floor((sorted / total) * 100)
  const cool = state.summary.cooldownSeconds
  const seg = (n: number) => `${(n / total) * 100}%`
  const [goal, setGoal] = useState(readGoal)
  const [today, setToday] = useState(0)
  useEffect(() => {
    const g = () => setGoal(readGoal())
    window.addEventListener('sorter-goal', g)
    return () => window.removeEventListener('sorter-goal', g)
  }, [])
  useEffect(() => {
    if (!goal) return
    const t = setTimeout(() => {
      void api<{ days: { n: number }[] }>(`/api/progress?tz=${new Date().getTimezoneOffset()}`)
        .then((d) => setToday(d.days.at(-1)?.n ?? 0))
        .catch(() => {})
    }, 600)
    return () => clearTimeout(t)
  }, [goal, sorted])
  return (
    <button className={`activity ${cool ? 'cooling' : ''}`} onClick={onOpen} aria-expanded={open} aria-haspopup="dialog" data-tour="activity">
      {goal > 0 && (
        <span className="activity-goal" title={`${today} of ${goal} today`}>
          <GoalRing today={today} goal={goal} size={14} />
        </span>
      )}
      <span className="activity-text">
        {cool ? (
          <>
            <Icon name="warn" size={13} /> Telegram asked us to wait · <span className="num">{cool}s</span>
          </>
        ) : (
          <>
            <span className="num">
              {nf.format(sorted)} / {nf.format(state.total)}
            </span>
            <span className="prog-more">
              {' '}sorted · <span className="num">{pct}%</span>
            </span>
            {state.summary.queued + state.summary.grace > 0 && (
              <>
                {' · '}queue <span className="num">{state.summary.queued + state.summary.grace}</span> · ETA{' '}
                <span className="num">{eta(state.summary.etaSeconds)}</span>
              </>
            )}
            {failed > 0 && (
              <span className="attn">
                {' · '}
                <span className="num">{failed}</span> need attention
              </span>
            )}
          </>
        )}
      </span>
      <span
        className="activity-bar"
        role="progressbar"
        aria-label="Sorted"
        aria-valuemin={0}
        aria-valuemax={state.total}
        aria-valuenow={sorted}
      >
        <span className="seg seg-left" style={{ width: seg(left) }} />
        <span className="seg seg-grace" style={{ width: seg(grace) }} />
        <span className="seg seg-kept" style={{ width: seg(kept) }} />
        <span className="seg seg-queued" style={{ width: seg(queued) }} />
        <span className="seg seg-failed" style={{ width: seg(failed) }} />
      </span>
    </button>
  )
}

function Legend({ state }: { state: AppState }) {
  const c = state.summary.counts
  const rows: [string, string, number][] = [
    ['seg-left', 'Moved or deleted, Saved confirmed clean', (c.done ?? 0) + (c.deleted ?? 0)],
    ['seg-grace', 'Verified, waiting out the grace window', c.grace ?? 0],
    ['seg-kept', 'Kept in Saved', c.kept ?? 0],
    ['seg-queued', 'In the queue', (c.queued ?? 0) + (c.moving ?? 0)],
    ['seg-failed', 'Need attention (Saved untouched)', c.failed ?? 0],
    ['seg-none', 'Not decided yet', c.pending ?? 0],
  ]
  return (
    <ul className="legend">
      {rows.map(([cls, label, n]) => (
        <li key={cls}>
          <span className={`swatch ${cls}`} />
          <span>{label}</span>
          <span className="num">{nf.format(n)}</span>
        </li>
      ))}
    </ul>
  )
}

/** The one switch that decides whether anything is ever deleted from Saved. */
function DryRunSwitch({ state }: { state: AppState }) {
  const on = state.summary.dryRun
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const set = async (value: boolean) => {
    setBusy(true)
    try {
      await api('/api/dry-run', { on: value })
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }
  const waiting = state.summary.waiting
  return (
    <section className="dry-run">
      <div className="dry-row">
        <span className="dry-text">
          <strong>Dry run</strong>
          <span>{on ? 'Copies are made and verified, but nothing is deleted from Saved.' : `Verified moves leave Saved after a ${state.summary.graceSeconds}s grace window.`}</span>
        </span>
        <button
          role="switch"
          aria-checked={on}
          aria-label="Dry run"
          className={`switch ${on ? 'on' : ''}`}
          disabled={busy}
          onClick={() => (on ? setConfirming(true) : void set(true))}
        />
      </div>
      {confirming && (
        <div className="dry-confirm" role="alert">
          <p>
            {waiting > 0 ? (
              <>
                <span className="num">{nf.format(waiting)}</span> verified {waiting === 1 ? 'message' : 'messages'} will start leaving Saved after the {state.summary.graceSeconds}s grace window.
              </>
            ) : (
              <>From now on, verified moves leave Saved after the {state.summary.graceSeconds}s grace window.</>
            )}{' '}
            Undo still works afterwards.
          </p>
          <div className="attn-actions">
            <button className="btn btn-default" disabled={busy} onClick={() => void set(false)}>
              Turn off dry run
            </button>
            <button className="btn" onClick={() => setConfirming(false)}>
              Keep dry run
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

function isDark(): boolean {
  const t = document.documentElement.dataset.theme
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches
}

/** Light/dark switch. The new theme grows as a circle from the button (View Transitions). */
export function ThemeButton({ className = 'tool-btn' }: { className?: string }) {
  const [dark, setDark] = useState(isDark)
  const flip = (e: React.MouseEvent<HTMLButtonElement>) => {
    const next = dark ? 'light' : 'dark'
    const apply = () => {
      document.documentElement.dataset.theme = next
      localStorage.setItem('sorter-theme', next)
      setDark(!dark)
    }
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown }
    if (!doc.startViewTransition || reducedMotion()) return apply()
    const r = e.currentTarget.getBoundingClientRect()
    const x = r.left + r.width / 2
    const y = r.top + r.height / 2
    const s = document.documentElement.style
    s.setProperty('--tx', `${x}px`)
    s.setProperty('--ty', `${y}px`)
    s.setProperty('--tr', `${Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))}px`)
    doc.startViewTransition(apply)
  }
  return (
    <button className={className} onClick={flip} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title={dark ? 'Light mode' : 'Dark mode'}>
      <Icon key={dark ? 'sun' : 'moon'} name={dark ? 'sun' : 'moon'} className="theme-icon" />
    </button>
  )
}

/** Dry run, always in view: on, nothing ever leaves Saved; off ("Live"), verified moves leave Saved. Opens the switch. */
function DryRunPill({ on, onOpen }: { on: boolean; onOpen(): void }) {
  return (
    <button
      className={`sender-toggle dry-pill ${on ? 'on' : 'live'}`}
      onClick={onOpen}
      aria-label={on ? 'Dry run is on: nothing leaves Saved. Open to change.' : 'Dry run is off: verified moves leave Saved. Open to change.'}
      title={on ? 'Dry run on: copies are made and checked, nothing is deleted from Saved.\nClick to change.' : 'Dry run off: checked moves leave Saved after the grace window.\nClick to change.'}
    >
      <span className="dot" />
      <span className="dry-word">Dry run<span className="sender-label">: </span><b className="sender-state">{on ? 'on' : 'off'}</b></span>
      <span className="dry-short">{on ? 'Dry run' : 'Live'}</span>
    </button>
  )
}

/** Whether copies keep "Forwarded from": always in view, since it changes every move. */
function SenderToggle({ hidden }: { hidden: boolean }) {
  return (
    <button
      className={`sender-toggle ${hidden ? 'hidden' : ''}`}
      role="switch"
      aria-checked={!hidden}
      aria-label="Show original sender on copies"
      title={'Shown: copies keep “Forwarded from” with the original user or channel.\nHidden: copies look sent by you.\nClick to switch.'}
      onClick={() => void api('/api/settings/drop-author', { on: !hidden })}
    >
      <span className="dot" />
      <span>Sender<span className="sender-label">: </span><b className="sender-state">{hidden ? "hidden" : "shown"}</b></span>
    </button>
  )
}

/** Settings: for now, how much the interface moves. */
function SettingsButton() {
  const [open, setOpen] = useState(false)
  const [motion, setM] = useState<MotionSetting>(motionSetting)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc)
    }
  }, [open])
  const [envOpen, setEnvOpen] = useState(false)
  const [clock, setClock] = useState(() => localStorage.getItem('sorter-clock') || 'system')
  const [spoiler, setSpoiler] = useState(() => localStorage.getItem('sorter-spoiler') || 'dust')
  const [accent, setAccent] = useState(() => localStorage.getItem('sorter-accent') || 'blue')
  const chooseAccent = (v: string) => {
    if (v === 'green') {
      localStorage.setItem('sorter-accent', v)
      document.documentElement.dataset.accent = v
    } else {
      localStorage.removeItem('sorter-accent')
      delete document.documentElement.dataset.accent
    }
    setAccent(v)
  }
  const chooseSpoiler = (v: string) => {
    localStorage.setItem('sorter-spoiler', v)
    document.documentElement.dataset.spoiler = v
    setSpoiler(v)
  }
  const chooseClock = (v: string) => {
    if (v === 'system') localStorage.removeItem('sorter-clock')
    else localStorage.setItem('sorter-clock', v)
    setClock(v)
    window.dispatchEvent(new Event('sorter-clock')) // re-render times
  }
  const [bin, setBin] = useState<{ copies: number; waiting: number; confirm?: boolean; busy?: boolean } | null>(null)
  useEffect(() => {
    if (open) void api<{ copies: number; waiting: number }>('/api/bin').then(setBin).catch(() => {})
  }, [open])
  const emptyBin = async () => {
    setBin((b) => b && { ...b, busy: true })
    await api('/api/bin', {}).catch(() => {})
    setBin(await api<{ copies: number; waiting: number }>('/api/bin').catch(() => null))
  }
  const [backup, setBackup] = useState<{ last: string | null; busy?: boolean }>({ last: null })
  useEffect(() => {
    if (open) void api<{ last: string | null }>('/api/backup').then((b) => setBackup({ last: b.last })).catch(() => {})
  }, [open])
  const backupNow = async () => {
    setBackup((b) => ({ ...b, busy: true }))
    const r = await api<{ file: string }>('/api/backup', {}).catch(() => null)
    setBackup({ last: r?.file ?? backup.last })
  }
  const [cache, setCache] = useState<{ bytes: number; device?: string; busy?: boolean; confirm?: boolean; done?: number } | null>(null)
  useEffect(() => {
    if (open) void api<{ bytes: number; device?: string }>('/api/cache').then((c) => setCache({ bytes: c.bytes, device: c.device })).catch(() => {})
  }, [open])
  const clearCache = async () => {
    setCache((c) => c && { ...c, busy: true, confirm: false })
    const r = await api<{ bytes: number }>('/api/cache', {}).catch(() => null)
    setCache({ bytes: 0, done: r?.bytes ?? 0 })
  }
  const mb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : `${Math.max(0, Math.round(b / 1024 ** 2))} MB`)
  const choose = (v: MotionSetting) => {
    setMotion(v)
    setM(v)
  }
  const options: [MotionSetting, string][] = [
    ['system', 'System'],
    ['reduce', 'On'],
    ['full', 'Off'],
  ]
  return (
    <>
    {envOpen && <EnvSettings onClose={() => setEnvOpen(false)} />}
    <div className="settings" ref={ref}>
      <button className="tool-btn" data-tour="settings" onClick={() => setOpen((v) => !v)} aria-label="Settings" aria-expanded={open} title="Settings">
        <Icon name="gear" />
      </button>
      {open && (
        <div className="popover settings-pop" role="dialog" aria-label="Settings">
          <div className="set-row">
            <span>
              <strong>Reduce motion</strong>
              <small>{motion === 'system' ? `Following macOS (${reducedMotion() ? 'on' : 'off'})` : 'Flights, spins and reveals ' + (motion === 'reduce' ? 'are off' : 'are on')}</small>
            </span>
            <div className="segmented" role="radiogroup" aria-label="Reduce motion">
              {options.map(([v, label]) => (
                <button key={v} role="radio" aria-checked={motion === v} className={motion === v ? 'on' : ''} onClick={() => choose(v)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <button
            className="set-row set-link"
            onClick={() => {
              setOpen(false)
              setEnvOpen(true)
            }}
          >
            <span>
              <strong>Configuration…</strong>
              <small>Telegram, AI keys, pacing</small>
            </span>
            <span className="chev"><Icon name="chevron" size={12} /></span>
          </button>
          <div className="set-row">
            <span>
              <strong>Accent</strong>
              <small>{accent === 'green' ? 'Keeps green, like sign-in' : 'Mac blue, easy to focus on'}</small>
            </span>
            <div className="segmented" role="radiogroup" aria-label="Accent colour">
              {[['blue', 'Blue'], ['green', 'Green']].map(([v, label]) => (
                <button key={v} role="radio" aria-checked={accent === v} className={accent === v ? 'on' : ''} onClick={() => chooseAccent(v!)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="set-row">
            <span>
              <strong>Spoilers</strong>
              <small>{spoiler === 'dust' ? 'Twinkling dust, like Telegram' : spoiler === 'blur' ? 'Blurred until clicked' : 'A solid bar, like Discord'}</small>
            </span>
            <div className="segmented" role="radiogroup" aria-label="Spoiler style">
              {[['dust', 'Dust'], ['blur', 'Blur'], ['block', 'Block']].map(([v, label]) => (
                <button key={v} role="radio" aria-checked={spoiler === v} className={spoiler === v ? 'on' : ''} onClick={() => chooseSpoiler(v!)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="set-row">
            <span>
              <strong>Time format</strong>
              <small>{clock === 'system' ? 'Following this device' : clock === '12' ? '12-hour, like 2:32 PM' : '24-hour, like 14:32'}</small>
            </span>
            <div className="segmented" role="radiogroup" aria-label="Time format">
              {[['system', 'System'], ['12', '12h'], ['24', '24h']].map(([v, label]) => (
                <button key={v} role="radio" aria-checked={clock === v} className={clock === v ? 'on' : ''} onClick={() => chooseClock(v!)}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="set-row">
            <span>
              <strong>Keeps bin</strong>
              <small>
                {!bin || (!bin.copies && !bin.waiting)
                  ? 'Deleted notes with no original chat are copied here first, so undo always works'
                  : `${bin.copies} safety ${bin.copies === 1 ? 'copy' : 'copies'} of deleted messages${bin.waiting ? `, ${bin.waiting} more waiting` : ''}. Emptying makes those deletes final.`}
              </small>
            </span>
            {bin && bin.copies > 0 &&
              (bin.confirm ? (
                <button className="btn btn-small btn-danger-fill" disabled={bin.busy} onClick={() => void emptyBin()}>
                  {bin.busy ? 'Emptying…' : `Empty ${bin.copies}?`}
                </button>
              ) : (
                <button className="btn btn-small" onClick={() => setBin({ ...bin, confirm: true })}>
                  Empty bin
                </button>
              ))}
          </div>
          <div className="set-row">
            <span>
              <strong>Backup</strong>
              <small>{backup.last ? `Daily, last 7 kept · latest ${backup.last.replace(/^\w+-|\.sqlite$/g, '')}` : 'Daily copy of your decisions and topics (not your Telegram session)'}</small>
            </span>
            <button className="btn btn-small" onClick={() => void backupNow()} disabled={backup.busy}>
              {backup.busy ? 'Saving…' : 'Back up now'}
            </button>
          </div>
          <div className="set-row">
            <span>
              <strong>Cache</strong>
              <small>
                {cache?.done != null
                  ? `Cleared ${mb(cache.done)}. Pictures download again as you view them`
                  : cache?.confirm
                    ? 'Previews, video frames and chat photos are deleted. Messages and decisions stay.'
                    : `Previews, video frames and chat photos kept on your ${cache?.device || 'device'}${cache ? ` · ${mb(cache.bytes)}` : ''}`}
              </small>
            </span>
            {cache?.confirm ? (
              <button className="btn btn-small btn-danger-fill" onClick={() => void clearCache()}>
                Clear {mb(cache.bytes)}?
              </button>
            ) : (
              <button className="btn btn-small" onClick={() => cache && setCache({ ...cache, confirm: true, done: undefined })} disabled={!cache?.bytes || cache.busy}>
                {cache?.busy ? 'Clearing…' : 'Clear cache'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
    </>
  )
}

export function Toolbar({
  state,
  sidebarOpen,
  onToggleSidebar,
  onRetry,
  onDismiss,
  onReplayTour,
  onSearch,
}: {
  onSearch?(): void
  state: AppState
  sidebarOpen: boolean
  onToggleSidebar(): void
  onRetry(id: number): void
  onDismiss(id: number): void
  onReplayTour(): void
}) {
  const [open, setOpen] = useState(false)
  const [jobs, setJobs] = useState<AttentionJob[]>([])
  const [setup, setSetup] = useState<{ ok: boolean; items: { label: string; ok: boolean; detail: string }[] } | null>(null)
  const popRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (open) void api<AttentionJob[]>('/api/attention').then(setJobs)
  }, [open, state.summary.failed])

  useEffect(() => {
    void api<typeof setup>('/api/setup').then(setSetup).catch(() => {})
  }, [])

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!popRef.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('.activity')) setOpen(false)
    }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', esc)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', esc)
    }
  }, [open])

  const setupBad = setup && !setup.ok

  return (
    <header className="toolbar">
      <div className="toolbar-left">
        <button className="tool-btn" data-tour="menu" onClick={onToggleSidebar} aria-label={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'} aria-pressed={sidebarOpen}>
          <Icon name="sidebar" />
        </button>
        <h1 className="window-title">Saved Messages</h1>
        {state.demo && <span className="badge">Demo · synthetic data</span>}
      </div>
      <Activity state={state} open={open} onOpen={() => setOpen((v) => !v)} />
      <div className="toolbar-right">
        {onSearch && (
          <button className="tool-btn m-only" onClick={onSearch} aria-label="Search and Ask AI">
            <Icon name="search" />
          </button>
        )}
        <span className="mode-pills" data-tour="modes">
          <DryRunPill on={!!state.summary.dryRun} onOpen={() => setOpen(true)} />
          <SenderToggle hidden={!!state.summary.dropAuthor} />
        </span>
        {setupBad && (
          <button className="tool-btn tool-warn" onClick={() => setOpen(true)} aria-label="Setup needs attention">
            <Icon name="warn" />
          </button>
        )}
        <SettingsButton />
        <ThemeButton />
        <a className="tool-btn" href={ledgerUrl()} aria-label="Download the move ledger (CSV)" title="Download ledger (CSV)">
          <Icon name="download" />
        </a>
      </div>
      {open && (
        <div className="popover activity-pop" ref={popRef} role="dialog" aria-label="Queue and status">
          <h2 className="pop-h">Progress</h2>
          <Progress />
          <Legend state={state} />
          <DryRunSwitch state={state} />
          <p className="pop-note">
            One message or album per call, about every <span className="num">{(state.summary.intervalMs / 1000).toFixed(1)}s</span>. Telegram cooldowns are waited out exactly.
          </p>
          <button
            className="btn btn-plain pop-tour-btn"
            onClick={() => {
              setOpen(false)
              onReplayTour()
            }}
          >
            <Icon name="enter" size={13} /> Take the tour again
          </button>
          {setupBad && (
            <section>
              <h2 className="pop-h">Setup</h2>
              <ul className="checks">
                {setup!.items.map((i) => (
                  <li key={i.label} className={i.ok ? 'ok' : 'bad'}>
                    <Icon name={i.ok ? 'check' : 'warn'} size={14} />
                    <span>
                      {i.label}
                      {i.detail && <span className="detail"> · {i.detail}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section>
            <h2 className="pop-h">Needs attention</h2>
            {jobs.length === 0 ? (
              <p className="pop-empty">Nothing failed. Every move so far verified.</p>
            ) : (
              <ul className="attn-list">
                {jobs.map((j) => (
                  <li key={j.id}>
                    <div className="attn-msg">
                      <span className="num">#{(JSON.parse(j.msg_ids) as number[]).join(', #')}</span>
                      <span className="attn-err">{j.error}</span>
                    </div>
                    <div className="attn-actions">
                      {!j.error?.startsWith('SENT_UNCONFIRMED') && (
                        <button className="btn" onClick={() => onRetry(j.id)}>
                          Retry
                        </button>
                      )}
                      <button className="btn" onClick={() => onDismiss(j.id)}>
                        Keep in Saved
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </header>
  )
}
