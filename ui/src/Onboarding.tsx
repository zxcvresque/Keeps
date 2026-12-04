import { Sphere } from './Sphere.tsx'
import { ThemeButton } from './Toolbar.tsx'
import { KeepsMark } from './KeepsMark.tsx'
import { useEffect, useRef, useState } from 'react'
import './onboarding.css'
import { api, nf, type AppState } from './api.ts'
import { Icon } from './icons.tsx'
import { PRESETS, squareImage, svgUrl } from './groupArt.ts'

type Auth = AppState['auth']

const backdropPreviews = [
  { icon: 'text', kind: 'Note', title: 'Sunday pasta', detail: 'Lemon, butter, olive oil.' },
  { icon: 'link', kind: 'Saved link', title: 'A quieter internet', detail: 'Something to read later.' },
  { icon: 'file', kind: 'PDF', title: 'Type specimen.pdf', detail: 'A reference worth keeping.' },
  { icon: 'voice', kind: 'Voice note', title: 'An idea for later', detail: '0:24' },
  { icon: 'photo', kind: 'Image', title: 'Spacing study', detail: 'A little inspiration.' },
  { icon: 'file', kind: 'File', title: 'Reading list.epub', detail: 'Saved for the weekend.' },
  { icon: 'video', kind: 'Video', title: 'Grid walkthrough', detail: '2:16' },
  { icon: 'text', kind: 'Note', title: 'Small details', detail: 'Good interfaces feel considered.' },
  { icon: 'link', kind: 'Saved link', title: 'Sesame noodles', detail: 'A recipe to come back to.' },
  { icon: 'file', kind: 'PDF', title: 'Weekend reading.pdf', detail: 'Eight good pages.' },
  { icon: 'voice', kind: 'Voice note', title: 'A thought to keep', detail: '0:38' },
  { icon: 'file', kind: 'File', title: 'Layout sketch.fig', detail: 'For the next project.' },
  { icon: 'photo', kind: 'Image', title: 'Colour reference', detail: 'Saved from a good find.' },
  { icon: 'text', kind: 'Note', title: 'Make a little room', detail: 'Keep the things that matter.' },
] as const

const backdropPoints = Array.from({ length: 36 }, (_, index) => {
  const local = index % 18
  const y = 1 - (2 * (local + 0.5)) / 18
  const radius = Math.sqrt(1 - y * y)
  const angle = local * Math.PI * (3 - Math.sqrt(5))
  return { x: Math.cos(angle) * radius, y, z: Math.sin(angle) * radius, side: index < 18 ? -1 : 1 }
})

/** Illustrative saved items only: never reads messages, credentials, or form state. */
function MotionBackdrop() {
  const root = useRef<HTMLDivElement>(null)
  const items = useRef<(HTMLDivElement | null)[]>([])
  const phase = useRef(0)
  const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onPreference = (event: MediaQueryListEvent) => setPaused(event.matches)
    preference.addEventListener('change', onPreference)
    return () => preference.removeEventListener('change', onPreference)
  }, [])

  useEffect(() => {
    const element = root.current
    if (!element) return
    let width = element.clientWidth
    let height = element.clientHeight
    let frame = 0
    let previous = 0
    // Phones: the free bands above and below the step's content, where the cards may run without covering text.
    let bands: { y: number; h: number }[] = []
    let measured = 0
    const measureBands = () => {
      measured = performance.now()
      const box = element.getBoundingClientRect()
      const shell = element.parentElement
      const top = shell?.querySelector('.onboard-top')?.getBoundingClientRect()
      const content = shell?.querySelector('.onboard-main .onboard-card, .onboard-main .kf')?.getBoundingClientRect()
      if (!content) return (bands = [])
      // A clear gap on the content's side, so a tilted card never touches the headline.
      const upper = { y: (top ? top.bottom : box.top) + 6 - box.top, h: content.top - 18 - (top ? top.bottom + 6 : box.top) }
      const lower = { y: content.bottom + 18 - box.top, h: box.bottom - 58 - (content.bottom + 18) }
      bands = [upper, lower].filter((b) => b.h >= 40)
      // Too little free height for a globe: centre the step instead of leaving an empty gap above it.
      const roomy = upper.h + lower.h >= 72
      if (shell instanceof HTMLElement && shell.dataset.globe !== String(roomy)) shell.dataset.globe = String(roomy)
    }

    const paint = () => {
      const compact = width <= 520
      if (compact) {
        // A turning ring of cards in each free band (above and below the text), the phone-sized take on the
        // desktop spheres: cards at the front are larger and clearer, the ones behind smaller and fainter.
        if (performance.now() - measured > 600) measureBands()
        const per = backdropPoints.length / 2
        for (let index = 0; index < backdropPoints.length; index++) {
          const node = items.current[index]
          if (!node) continue
          const row = index < per ? 0 : 1
          const band = bands[row]
          if (!band) {
            node.style.opacity = '0'
            continue
          }
          // The same turning globe as on desktop: a true sphere, centred in the free band and sized to it.
          // A band too short for a round globe shows none rather than a flattened one.
          const cardH = node.offsetHeight || 88
          const size = Math.min(band.h, width * 0.62)
          if (size < 64) {
            node.style.opacity = '0'
            continue
          }
          const point = backdropPoints[index]!
          const angle = phase.current * 1.6 * point.side + (point.side > 0 ? 0.7 : 0)
          const x = point.x * Math.cos(angle) + point.z * Math.sin(angle)
          const z = -point.x * Math.sin(angle) + point.z * Math.cos(angle)
          const base = Math.min(0.5, size / (cardH * 3.1))
          const r = (size - cardH * base * 1.2) / 2
          const perspective = 500 / (500 - z * r)
          const cx = width / 2
          const cy = band.y + band.h / 2
          node.style.transform = `translate3d(${cx + x * r * perspective - 62}px, ${cy + point.y * r * perspective - cardH / 2}px, 0) rotate(${x * 11 + point.y * 5}deg) scale(${base * perspective})`
          node.style.opacity = String(0.18 + ((z + 1) / 2) * 0.72)
          node.style.zIndex = String(Math.round((z + 1) * 50))
        }
        return
      }
      const radius = compact ? Math.min(width * 0.3, 110) : Math.min(height * 0.3, width * 0.18, 235)
      const edge = Math.min(width * 0.15, 260)
      for (let index = 0; index < backdropPoints.length; index++) {
        const node = items.current[index]
        if (!node) continue
        const point = backdropPoints[index]!
        const angle = phase.current * point.side + (point.side > 0 ? 0.7 : 0)
        const x = point.x * Math.cos(angle) + point.z * Math.sin(angle)
        const z = -point.x * Math.sin(angle) + point.z * Math.cos(angle)
        const perspective = 600 / (600 - z * radius)
        const centerX = compact ? width * (point.side < 0 ? 0.75 : 0.2) : point.side < 0 ? edge : width - edge
        const centerY = height * (compact ? (point.side < 0 ? 0.13 : 0.91) : (point.side < 0 ? 0.48 : 0.58))
        const scale = 0.68 * perspective
        const drift = Math.sin(phase.current * 0.6 + index * 0.5) * 8
        node.style.transform = `translate3d(${centerX + x * radius * perspective - 62}px, ${centerY + point.y * radius * perspective + drift - 44}px, 0) rotate(${x * 11 + point.y * 5}deg) scale(${scale})`
        node.style.opacity = String(0.22 + ((z + 1) / 2) * 0.54)
        node.style.zIndex = String(Math.round((z + 1) * 50))
      }
    }
    const tick = (time: number) => {
      if (!previous || time - previous >= 32) {
        if (previous) phase.current += Math.min((time - previous) / 1000, 0.08) * 0.075
        previous = time
        paint()
      }
      frame = requestAnimationFrame(tick)
    }
    const sync = () => {
      cancelAnimationFrame(frame)
      previous = 0
      if (!paused && !document.hidden) frame = requestAnimationFrame(tick)
      else paint()
    }
    const observer = new ResizeObserver(() => {
      width = element.clientWidth
      height = element.clientHeight
      paint()
    })
    observer.observe(element)
    document.addEventListener('visibilitychange', sync)
    paint()
    sync()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [paused])

  return (
    <>
      <div className="onboard-backdrop" ref={root} data-paused={paused} aria-hidden="true">
        {backdropPoints.map((_, index) => {
          const preview = backdropPreviews[index % backdropPreviews.length]!
          return (
            <div className="onboard-preview" data-kind={preview.kind} key={index} ref={(node) => { items.current[index] = node }}>
              <span className="onboard-preview-kind"><Icon name={preview.icon} size={13} />{preview.kind}</span>
              <strong>{preview.title}</strong>
              {(preview.icon === 'photo' || preview.icon === 'video') && <span className="onboard-preview-media" />}
              {preview.icon === 'voice'
                ? <span className="onboard-wave">{[8, 15, 11, 20, 13, 17, 9, 15, 12, 19, 10].map((height, at) => <i key={at} style={{ height }} />)}</span>
                : <span className="onboard-preview-detail">{preview.detail}</span>}
              <span className="onboard-preview-lines"><i /><i /></span>
            </div>
          )
        })}
      </div>
      <button className="onboard-motion" type="button" onClick={() => setPaused((value) => !value)}>
        <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {paused ? <path d="m7 4 8 6-8 6V4Z" /> : <path d="M7 5v10m6-10v10" />}
        </svg>
        {paused ? 'Play background' : 'Pause background'}
      </button>
    </>
  )
}

/** Shared first-run frame; motion belongs to authentication, while indexing remains quiet. */
function Shell({ children, motion = true }: { children: React.ReactNode; motion?: boolean }) {
  return (
    <div className={`onboard${motion ? ' onboard--motion' : ''}`}>
      {motion && <MotionBackdrop />}
      <header className="onboard-top">
        <span className="onboard-brand">
          <KeepsMark /> Keeps
        </span>
        <span className="top-tools">
          <span className="onboard-pill">
            <i /> Runs on your device
          </span>
          <ThemeButton className="shore-theme" />
        </span>
      </header>
      <main className="onboard-main">{children}</main>
    </div>
  )
}

const STEP_NAMES = ['Telegram details', 'Sign in', 'AI helper (optional)', 'Your group']
function Steps({ at, label }: { at: 1 | 2 | 3 | 4; label?: string }) {
  const name = label ?? STEP_NAMES[at - 1]
  return (
    <div className="steps" role="img" aria-label={label ? name : `Step ${at} of 4: ${name}`}>
      {[1, 2, 3, 4].map((n) => (
        <span key={n} className={n <= at ? 'on' : ''} />
      ))}
      <b className="num">{label ? name : `Step ${at} of 4 · ${name}`}</b>
    </div>
  )
}

function Lock() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="10.5" width="16" height="10.5" rx="3" />
      <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </svg>
  )
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** Test funnel: every step works but nothing is sent anywhere. */
let FAKE = false

/** First run: the two Telegram details the app needs before it can sign in. The group comes later. */
function Setup({ onState }: { onState(s: Auth): void }) {
  const [v, setV] = useState({ apiId: '', apiHash: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value })
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (FAKE) {
        await wait(500)
        return onState('need_phone')
      }
      await api('/api/setup/save', v)
      // The setup server hands the port to the real one; ask until it answers.
      for (let i = 0; i < 40; i++) {
        await wait(500)
        const s = await api<AppState>('/api/state').catch(() => null)
        if (s && s.auth !== 'need_setup') return onState(s.auth)
      }
      setError('Saved, but Keeps did not come back up. Restart it and open this page again.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const ok = v.apiId && v.apiHash
  const [show, setShow] = useState(false)
  return (
      <form className="onboard-card" onSubmit={submit}>
        <Steps at={1} />
        <h1>
          Connect <em><span>Telegram</span></em>
        </h1>
        <p className="onboard-lede">Keeps signs in as you, using an app key that you create once on Telegram's site.</p>
        <ol className="howto">
          <li>
            Open <a href="https://my.telegram.org" target="_blank" rel="noreferrer noopener">my.telegram.org</a> and sign in.
          </li>
          <li>
            Choose <b>API development tools</b> and create an app.
          </li>
          <li>Copy the two values it shows into the boxes below.</li>
        </ol>
        <label className="field">
          <span>API ID</span>
          <input inputMode="numeric" value={v.apiId} onChange={set('apiId')} placeholder="1234567" autoFocus autoComplete="off" spellCheck={false} required />
        </label>
        <label className="field">
          <span>API hash</span>
          <span className="field-wrap">
            <input type={show ? 'text' : 'password'} value={v.apiHash} onChange={set('apiHash')} placeholder="32 letters and digits" autoComplete="off" spellCheck={false} required />
            <button type="button" className="field-toggle" onClick={() => setShow(!show)} aria-pressed={show}>
              {show ? 'Hide' : 'Show'}
            </button>
          </span>
        </label>
        {error && (
          <p className="form-error" role="alert">
            <Icon name="warn" size={14} /> {error}
          </p>
        )}
        <button className="btn btn-default" disabled={busy || !ok}>
          {busy ? 'Saving…' : 'Save and continue'}
        </button>
        <p className="onboard-foot">
          <Lock /> Kept in a private file on this device. Sent only to Telegram.
        </p>
      </form>
  )
}

function Code({ state, onState }: { state: Exclude<Auth, 'need_setup'>; onState(s: Auth): void }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const step = {
    need_phone: { title: 'Sign in to Telegram', label: 'Phone number', type: 'tel', path: '/api/auth/phone', key: 'phone' },
    need_code: { title: 'Enter the code', label: 'Login code', type: 'text', path: '/api/auth/code', key: 'code' },
    need_password: { title: 'Two-step verification', label: 'Password', type: 'password', path: '/api/auth/password', key: 'password' },
    ready: null,
  }[state]
  if (!step) return null
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (FAKE) {
        await wait(450)
        // Test funnel: try the error screens. Code 00000 is wrong, 99999 has expired; password "wrong" is wrong.
        if (state === 'need_code' && value.trim() === '00000') throw Object.assign(new Error('That code is not right. Check the newest message from Telegram and try again.'), { code: 'code_invalid' })
        if (state === 'need_code' && value.trim() === '99999') throw Object.assign(new Error('That code has expired. Send a new one.'), { code: 'code_expired' })
        if (state === 'need_password' && value === 'wrong') throw Object.assign(new Error('Wrong password. It is your Telegram cloud password (two-step verification).'), { code: 'password_invalid' })
      }
      const r = FAKE ? { state: (state === 'need_phone' ? 'need_code' : 'ready') as Auth } : await api<{ state: Auth }>(step.path, { [step.key]: value })
      setValue('')
      setNote(null)
      onState(r.state)
    } catch (err) {
      setError((err as Error).message)
      // A wrong code or password is cleared so the next try starts fresh; a phone number is kept to fix.
      if (state !== 'need_phone') setValue('')
    } finally {
      setBusy(false)
    }
  }
  const resend = async () => {
    setBusy(true)
    setError(null)
    try {
      if (FAKE) await wait(450)
      else onState((await api<{ state: Auth }>('/api/auth/resend', {})).state)
      setValue('')
      setNote('A new code is on its way. Only the newest one works.')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const otherNumber = async () => {
    setError(null)
    setNote(null)
    setValue('')
    if (!FAKE) await api('/api/auth/restart', {}).catch(() => {})
    onState('need_phone')
  }
  const code = state === 'need_code'
  return (
      <form className="onboard-card" onSubmit={submit}>
        <Steps at={2} />
        <h1>{step.title}</h1>
        <p className="onboard-lede">
          {code ? 'Telegram sent a code to the Telegram app on your other devices.' : state === 'need_password' ? 'Your account has a cloud password. Enter it to finish.' : 'Telegram will send a login code to your other devices.'}
        </p>
        <label className="field">
          <span>{step.label}</span>
          <input
            className={code ? 'code' : ''}
            type={step.type}
            inputMode={code ? 'numeric' : undefined}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={state === 'need_phone' ? '+44 7700 900123' : code ? '12345' : ''}
            autoFocus
            autoComplete={step.key === 'password' ? 'current-password' : code ? 'one-time-code' : 'off'}
            spellCheck={false}
            required
          />
          {state === 'need_phone' && <small className="field-hint">International format, starting with + and the country code.</small>}
        </label>
        {error && (
          <p className="form-error" role="alert">
            <Icon name="warn" size={14} /> {error}
          </p>
        )}
        {note && !error && <p className="form-note" role="status">{note}</p>}
        <button className="btn btn-default" disabled={busy || !value}>
          {busy ? 'Checking…' : 'Continue'}
        </button>
        {state !== 'need_phone' && (
          <div className="auth-alt">
            {code && <button type="button" className="btn btn-plain" onClick={() => void resend()} disabled={busy}>Send a new code</button>}
            <button type="button" className="btn btn-plain" onClick={() => void otherNumber()} disabled={busy}>Use a different number</button>
          </div>
        )}
        <p className="onboard-foot">
          <Lock /> Your session stays on this device in <code>~/.tg-saved-sorter</code>.
        </p>
      </form>
  )
}

const AI_PROVIDERS: { id: string; label: string; note: string; url: string }[] = [
  { id: 'groq', label: 'Groq', note: 'Free key, fast', url: 'https://console.groq.com/keys' },
  { id: 'gemini', label: 'Gemini', note: 'Free tier', url: 'https://aistudio.google.com/apikey' },
  { id: 'openai', label: 'OpenAI', note: 'Paid', url: 'https://platform.openai.com/api-keys' },
  { id: 'openrouter', label: 'OpenRouter', note: 'Many models', url: 'https://openrouter.ai/keys' },
]

/** Optional: an AI key, with what it adds. Skipping is one click and changes nothing else. */
function AiStep({ progress, onDone }: { progress: AppState['index']; onDone(): void }) {
  const [provider, setProvider] = useState('groq')
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const p = AI_PROVIDERS.find((x) => x.id === provider)!
  const finish = () => {
    localStorage.setItem('keeps-ai-step', 'done')
    onDone()
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (FAKE) await wait(450)
      else await api('/api/env', { AI_PROVIDER: provider, AI_API_KEYS: key.trim() })
      finish()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="onboard-card" onSubmit={submit}>
      <Steps at={3} />
      <h1>
        An AI helper, <em><span>if you like</span></em>
      </h1>
      <p className="onboard-lede">Optional. Keeps works fully without it. With a key, it can also:</p>
      <ul className="intro-points ai-points">
        <li><span className="intro-ico"><Icon name="sparkles" size={14} /></span><span><b>Suggest the topic</b> for each message, learning from how you file.</span></li>
        <li><span className="intro-ico"><Icon name="photo" size={14} /></span><span><b>Read pictures</b> and screenshots, not only their captions.</span></li>
        <li><span className="intro-ico"><Icon name="notes" size={14} /></span><span><b>Write a short note</b> for links and resources you keep.</span></li>
        <li><span className="intro-ico"><Icon name="text" size={14} /></span><span><b>Describe new topics</b> from what goes into them.</span></li>
      </ul>
      <div className="segmented ai-providers" role="radiogroup" aria-label="AI provider">
        {AI_PROVIDERS.map((x) => (
          <button type="button" key={x.id} role="radio" aria-checked={provider === x.id} className={provider === x.id ? 'on' : ''} onClick={() => setProvider(x.id)}>
            {x.label}
          </button>
        ))}
      </div>
      <label className="field">
        <span>{p.label} API key</span>
        <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Paste your key" autoComplete="off" spellCheck={false} />
        <small className="field-hint">
          {p.note}. Get one at <a href={p.url} target="_blank" rel="noreferrer noopener">{p.url.replace(/^https:\/\//, '')}</a>
        </small>
      </label>
      {error && (
        <p className="form-error" role="alert">
          <Icon name="warn" size={14} /> {error}
        </p>
      )}
      <button className="btn btn-default" disabled={busy || !key.trim()}>
        {busy ? 'Saving…' : 'Save and continue'}
      </button>
      <button type="button" className="btn-skip" onClick={finish}>
        Skip for now
      </button>
      <p className="onboard-foot">
        <Lock /> Kept in a private file on this device. Add or change it later in Settings.
      </p>
    </form>
  )
}

/** Keeps creates the forum group it sorts into: you pick its name and photo (or keep a group you have). */
// Names offered for the new group; the button in the name box steps through them.
const GROUP_NAMES = ['Keeps', 'Found Things', 'The Good Pile', 'Little Library', 'Second Brain', 'Neatly Kept', 'Stash, Sorted', 'Worth Keeping', 'Tidy Corner', 'Pocket Archive']
const nextName = (current: string) => {
  const at = GROUP_NAMES.indexOf(current)
  return GROUP_NAMES[(at + 1) % GROUP_NAMES.length]!
}

function GroupStep({ progress, onDone }: { progress: AppState['index']; onDone(): void }) {
  const [name, setName] = useState(GROUP_NAMES[0])
  const [pick, setPick] = useState<string>('tray') // a preset id, 'own' or 'later'
  const [own, setOwn] = useState<string | null>(null)
  const [existing, setExisting] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [full, setFull] = useState(false) // Telegram's group limit reached
  const file = useRef<HTMLInputElement>(null)
  const preview = pick === 'own' ? own : pick === 'later' ? null : svgUrl(PRESETS.find((x) => x.id === pick)!.svg)
  const choose = async (f: File | undefined) => {
    if (!f) return
    if (!/^image\//.test(f.type)) return setError('Choose an image file.')
    setError(null)
    const url = URL.createObjectURL(f)
    try {
      setOwn(await squareImage(url, 'image/jpeg'))
      setPick('own')
    } catch {
      setError('That image could not be read. Try a PNG or JPEG.')
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setFull(false)
    try {
      if (FAKE) {
        await wait(900)
        // Try the limit screen in the test funnel: name the group "full".
        if (existing === null && name.trim().toLowerCase() === 'full') throw Object.assign(new Error('limit'), { code: 'too_many_groups' })
      } else if (existing !== null) await api('/api/group/use', { groupId: existing.trim() })
      else await api('/api/group/create', { title: name.trim(), photo: preview ? (pick === 'own' ? own : await squareImage(preview)) : undefined })
      onDone()
    } catch (err) {
      if ((err as { code?: string }).code === 'too_many_groups') setFull(true)
      else setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (full && existing === null)
    return (
      <form className="onboard-card" onSubmit={submit}>
        <Steps at={4} />
        <h1>Telegram says <em><span>you're full</span></em></h1>
        <p className="onboard-lede">You're in as many groups and channels as Telegram allows, so Keeps can't make a new one yet.</p>
        <ol className="limit-steps">
          <li>Open Telegram and leave one group or channel you no longer need.</li>
          <li>Come back here and press <b>Try again</b>. Your name and photo are kept.</li>
        </ol>
        <button className="btn btn-default" disabled={busy}>
          {busy ? 'Creating your group…' : 'Try again'}
        </button>
        <button type="button" className="btn-skip" onClick={() => { setFull(false); setExisting('') }}>
          Or use a group I already have
        </button>
      </form>
    )
  if (existing !== null)
    return (
      <form className="onboard-card" onSubmit={submit}>
        <Steps at={4} />
        <h1>Use your <em><span>own group</span></em></h1>
        <p className="onboard-lede">Any Telegram group with Topics turned on, where you can post. Its ID starts with -100.</p>
        <label className="field">
          <span>Group ID</span>
          <input className="mono" value={existing} onChange={(e) => setExisting(e.target.value)} placeholder="-1001234567890" autoFocus autoComplete="off" spellCheck={false} required />
        </label>
        {error && (
          <p className="form-error" role="alert">
            <Icon name="warn" size={14} /> {error}
          </p>
        )}
        <button className="btn btn-default" disabled={busy || !existing.trim()}>
          {busy ? 'Opening…' : 'Use this group'}
        </button>
        <button type="button" className="btn-skip" onClick={() => setExisting(null)}>
          Back: let Keeps create one
        </button>
      </form>
    )
  return (
    <form className="onboard-card group-card" onSubmit={submit}>
      <Steps at={4} />
      <h1>Name your <em><span>group</span></em></h1>
      <p className="onboard-lede">Keeps creates a private Telegram group with Topics for you. Each topic is a folder for your saves, and only you are in it.</p>
      <div className="group-preview" aria-hidden="true">
        <span className="group-avatar">{preview ? <img src={preview} alt="" /> : <b>{(name.trim()[0] || 'K').toUpperCase()}</b>}</span>
        <span>
          <strong>{name.trim() || 'Your group'}</strong>
          <small>Group · Topics · 1 member</small>
        </span>
      </div>
      <label className="field">
        <span>Group name</span>
        <span className="field-wrap">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={128} autoFocus autoComplete="off" required />
          <button type="button" className="field-toggle name-shuffle" aria-label="Suggest another name" title="Suggest another name" onClick={() => setName(nextName(name))}>
            <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M16 10a6 6 0 1 1-1.8-4.3M16 3.5v3.2h-3.2" /></svg>
          </button>
        </span>
      </label>
      <div className="field">
        <span>Group photo</span>
        <div className="photo-picks" role="radiogroup" aria-label="Group photo">
          {PRESETS.map((x) => (
            <button type="button" key={x.id} role="radio" aria-checked={pick === x.id} aria-label={x.name} title={x.name} className={`photo-pick ${pick === x.id ? 'on' : ''}`} onClick={() => setPick(x.id)}>
              <img src={svgUrl(x.svg)} alt="" />
            </button>
          ))}
          <button type="button" role="radio" aria-checked={pick === 'own'} className={`photo-pick photo-own ${pick === 'own' ? 'on' : ''}`} onClick={() => file.current?.click()} title="Your own photo">
            {own ? <img src={own} alt="" /> : <Icon name="plus" size={16} />}
            <span className="sr-only">Your own photo</span>
          </button>
          <button type="button" role="radio" aria-checked={pick === 'later'} className={`photo-pick photo-later ${pick === 'later' ? 'on' : ''}`} onClick={() => setPick('later')}>
            Later
          </button>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void choose(e.target.files?.[0])} />
        </div>
        <small className="field-hint">{pick === 'later' ? 'No photo for now. Change it any time in Telegram.' : pick === 'own' ? 'Your photo, cropped to a square.' : `${PRESETS.find((x) => x.id === pick)?.name}, made for Keeps. Or add your own.`}</small>
      </div>
      {error && (
        <p className="form-error" role="alert">
          <Icon name="warn" size={14} /> {error}
        </p>
      )}
      <button className="btn btn-default" disabled={busy || !name.trim()}>
        {busy ? 'Creating your group…' : 'Create group'}
      </button>
      <button type="button" className="btn-skip" onClick={() => setExisting('')}>
        Use a group I already have
      </button>
      <p className="onboard-foot">
        <Lock /> Created on your account. Rename it or change the photo in Telegram any time.
      </p>
    </form>
  )
}

/** When the reading screen first came up: the app keeps it on screen at least READ_MIN_MS, even when reading was quick. */
export const readingClock = { at: 0 }
export const READ_MIN_MS = 4500

function Reading({ progress, onRetry }: { progress: AppState['index']; onRetry(): void }) {
  const pct = progress.total ? Math.min(100, (progress.fetched / progress.total) * 100) : 0
  const failed = progress.phase === 'error'
  const allRead = !failed && progress.total > 0 && progress.fetched >= progress.total
  useEffect(() => {
    readingClock.at = Date.now()
  }, [])
  return (
    <div className="onboard-card">
      <Steps at={4} label={failed ? 'Reading stopped' : 'Almost ready'} />
      {!failed && (
        <div className="reading-sphere">
          <Sphere fill={progress.phase === 'dialogs' ? 0.04 : Math.max(0.04, pct / 100)} size={180} label={`${Math.round(pct)}% read`} />
        </div>
      )}
      <h1>{failed ? 'Reading stopped' : progress.phase === 'dialogs' ? 'Finding your saved chats' : allRead ? 'All read. Opening Keeps…' : 'Reading your Saved Messages'}</h1>
      <p className="onboard-lede">
        {failed ? progress.error : 'One request per 100 messages, about one a second, so Telegram stays happy. Photos and files stay on Telegram until you look at them.'}
      </p>
      <div className="index-bar" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total || 100} aria-valuenow={progress.fetched}>
        <span style={{ width: `${pct}%` }} />
      </div>
      <p className="index-meta num">
        <b>{nf.format(progress.fetched)}</b>
        {progress.total ? ` of ${nf.format(progress.total)}` : ''} messages read · {nf.format(progress.calls)} requests
      </p>
      {!failed && (
        <ul className="intro-points intro-next">
          <li>
            <span className="intro-ico"><Icon name="all" size={14} /></span>
            <span>Next: a quick look at what you have, then a short tour.</span>
          </li>
        </ul>
      )}
      {failed && (
        <button className="btn btn-default" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  )
}

/**
 * The whole first run in one frame: intro, Telegram details, sign-in and reading the messages.
 * The moving backdrop stays mounted across steps, so it feels like one flow instead of separate pages.
 */
/** The landing page, with its sphere, as the first screen. Its "Sort mine" buttons hand over to sign-in. */
function LandingFrame({ onStart }: { onStart(): void }) {
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin === location.origin && (e.data as { type?: string })?.type === 'keeps:start') onStart()
    }
    window.addEventListener('message', on)
    return () => window.removeEventListener('message', on)
  }, [onStart])
  return <iframe className="landing-frame" src={`/landing.html?embed&scheme=${document.documentElement.classList.contains('ui-dark') ? 'dark' : 'light'}`} title="Keeps" />
}

const FEATURES: { icon: 'check' | 'undo' | 'sparkles' | 'search' | 'all' | 'bookmark' | 'warn' | 'photo'; title: string; text: string }[] = [
  { icon: 'check', title: 'Every move is checked', text: 'Copied to the topic, verified five ways, and only then removed from Saved.' },
  { icon: 'undo', title: 'Undo anything', text: 'Even after a delete: the message comes back into Saved.' },
  { icon: 'warn', title: 'Dry run first', text: 'Nothing is deleted until you switch it off.' },
  { icon: 'all', title: 'Auto-sort rules', text: 'Same site or file name five times? Sort them all at once, or review first.' },
  { icon: 'sparkles', title: 'AI suggestions', text: 'Optional: it learns how you file things and reads pictures too.' },
  { icon: 'search', title: 'Find anything', text: 'Search every message by word, site, file name or date.' },
  { icon: 'photo', title: 'Real previews', text: 'Photos, videos, links and PDFs, loaded only when you look.' },
  { icon: 'bookmark', title: 'Bookmarks and notes', text: 'Pin what matters in its topic, and leave a note under any move.' },
]

/** After the landing: what Keeps does, then connect. */
function Features({ onConnect }: { onConnect(): void }) {
  return (
    <div className="kf">
      <h1 className="kf-h">
        Sorting that <em>can't lose</em> a message.
      </h1>
      <p className="kf-sub">Keeps runs on this device and files your Telegram Saved Messages into the topics of your own group, one quick decision at a time.</p>
      <ul className="kf-list">
        {FEATURES.map((f, i) => (
          <li key={f.title} style={{ animationDelay: `${120 + i * 50}ms` }}>
            <span className="kf-ico"><Icon name={f.icon} size={14} /></span>
            <span>
              <b>{f.title}</b>
              {f.text}
            </span>
          </li>
        ))}
      </ul>
      <div className="kf-actions">
        <button className="kf-primary" onClick={onConnect}>
          Connect Telegram <Icon name="chevron" size={13} />
        </button>
      </div>
      <p className="kf-foot">
        <Lock /> Dry run is on to start: nothing leaves Saved until you say so.
      </p>
    </div>
  )
}

type Start = 'landing' | 'features' | 'connect'

export function FirstRun({
  auth,
  progress,
  onState,
  onRetry,
  fake = false,
  startAt,
  group = true,
  groq = false,
  onGroup,
}: {
  auth: Auth
  progress: AppState['index']
  /** There's a group to sort into already; false runs the group step after sign-in. */
  group?: boolean
  /** An AI key is set already, so the AI step is skipped. */
  groq?: boolean
  onGroup?(): void
  onState(s: Auth): void
  onRetry(): void
  fake?: boolean
  startAt?: Start
}) {
  FAKE = fake
  const [phase, setPhase] = useState<Start>(() => startAt ?? (auth !== 'ready' && localStorage.getItem('keeps-intro-seen') !== '1' ? 'landing' : 'connect'))
  const [leaving, setLeaving] = useState(false)
  const toFeatures = () => {
    setLeaving(true)
    setTimeout(() => {
      setPhase('features')
      setLeaving(false)
    }, 380)
  }
  const connect = () => {
    localStorage.setItem('keeps-intro-seen', '1')
    setPhase('connect')
  }
  // The test funnel always shows the AI step; for real, it's skipped once done (or when a Groq key is set).
  const [aiDone, setAiDone] = useState(() => groq || (!FAKE && localStorage.getItem('keeps-ai-step') === 'done'))
  if (phase === 'landing')
    return (
      <div className={`landing-wrap ${leaving ? 'leaving' : ''}`}>
        <LandingFrame onStart={toFeatures} />
      </div>
    )
  // After sign-in: the AI step (optional), then the group, while the messages are read in the background.
  const step =
    phase === 'features' ? 'features'
    : auth === 'need_setup' ? 'setup'
    : auth !== 'ready' ? auth
    : !aiDone && !group ? 'ai'
    : !group ? 'group'
    : 'reading'
  return (
    <Shell>
      <div className="onboard-step" key={step}>
        {step === 'features' ? (
          <Features onConnect={connect} />
        ) : step === 'setup' ? (
          <Setup onState={onState} />
        ) : step === 'ai' ? (
          <AiStep progress={progress} onDone={() => setAiDone(true)} />
        ) : step === 'group' ? (
          <GroupStep progress={progress} onDone={() => onGroup?.()} />
        ) : step === 'reading' ? (
          <Reading progress={progress} onRetry={onRetry} />
        ) : (
          <Code state={auth as Exclude<Auth, 'need_setup' | 'ready'>} onState={onState} />
        )}
      </div>
    </Shell>
  )
}

/**
 * Only the "create a new group" step, for an account that is already signed in (open /?newgroup).
 * Useful to try group creation again, for example after leaving groups when Telegram said the account was full.
 */
export function NewGroupOnly({ progress }: { progress: AppState['index'] }) {
  const [done, setDone] = useState(false)
  return (
    <Shell>
      <div className="onboard-step" key={done ? 'done' : 'group'}>
        {done ? (
          <div className="onboard-card">
            <h1>Group <em>created</em></h1>
            <p className="onboard-lede">Keeps now sorts into the new group. You can find it in Telegram.</p>
            <a className="btn btn-default" href="/">Back to Keeps</a>
          </div>
        ) : (
          <GroupStep progress={progress} onDone={() => setDone(true)} />
        )}
      </div>
    </Shell>
  )
}
