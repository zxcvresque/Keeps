import { useEffect, useState } from 'react'
import { api } from './api.ts'
import { Icon } from './icons.tsx'

interface Field { key: string; group: string; label: string; secret: boolean; live: boolean; set: boolean; value: string; hint: string }
interface EnvData {
  demo: boolean
  ai: { provider: string; baseUrl: string; model: string; visionModel: string; keys: number }
  presets: Record<string, { label: string; model: string; visionModel: string }>
  fields: Field[]
}

const GROUP_NOTE: Record<string, string> = {
  Telegram: 'From my.telegram.org → API development tools. Changing these needs a restart.',
  AI: 'Any OpenAI-compatible provider. Pick one with a vision model so photos, video frames and screenshots can be read. Applies at once.',
  Sorting: 'Pacing and where Keeps listens. Needs a restart.',
}

/** Edit everything in .env from the interface. Secrets are write-only: you see that they're set, never their value. */
export function EnvSettings({ onClose }: { onClose(): void }) {
  const [data, setData] = useState<EnvData | null>(null)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [check, setCheck] = useState<{ hint: string; ok: boolean; error?: string }[] | 'busy' | null>(null)
  const testKeys = async () => {
    setCheck('busy')
    setCheck(await api<{ hint: string; ok: boolean; error?: string }[]>('/api/ai/check').catch((e) => [{ hint: '', ok: false, error: (e as Error).message }]))
  }
  const load = () => api<EnvData>('/api/env').then((d) => { setData(d); setDraft({}) })
  useEffect(() => {
    void load()
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const r = await api<{ saved: string[]; restart: boolean }>('/api/env', draft)
      setMsg({ ok: true, text: !r.saved.length ? 'Nothing changed.' : r.restart ? 'Saved. Restart Keeps to apply the Telegram or sorting changes.' : 'Saved and applied.' })
      await load()
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  const provider = draft.AI_PROVIDER ?? data?.fields.find((f) => f.key === 'AI_PROVIDER')?.value ?? 'groq'
  const preset = data?.presets[provider || 'groq']
  const groups = data ? [...new Set(data.fields.map((f) => f.group))] : []
  const changed = Object.keys(draft).length > 0

  return (
    <div className="palette-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette env" role="dialog" aria-modal="true" aria-label="Configuration">
        <header className="shortcuts-head">
          <strong>Configuration</strong>
          <button className="tool-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" size={14} />
          </button>
        </header>
        {!data ? (
          <p className="palette-empty">Loading…</p>
        ) : data.demo ? (
          <p className="palette-empty">Not available in the demo. Edit .env and run Keeps normally.</p>
        ) : (
          <div className="env-body">
            {groups.map((g) => (
              <section key={g}>
                <h3>{g}</h3>
                <p className="env-note">{GROUP_NOTE[g]}</p>
                {data.fields
                  .filter((f) => f.group === g)
                  .map((f) => (
                    <label key={f.key} className="env-row">
                      <span>
                        {f.label}
                        <code>{f.key}</code>
                      </span>
                      {f.key === 'AI_PROVIDER' ? (
                        <select value={provider} onChange={(e) => setDraft((d) => ({ ...d, AI_PROVIDER: e.target.value }))}>
                          {Object.entries(data.presets).map(([k, p]) => (
                            <option key={k} value={k}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type={f.secret ? 'password' : 'text'}
                          autoComplete="off"
                          spellCheck={false}
                          value={draft[f.key] ?? (f.secret ? '' : f.value)}
                          placeholder={
                            f.secret
                              ? f.set
                                ? `Set (${f.hint}). Type to replace`
                                : 'Not set'
                              : f.key === 'AI_MODEL'
                                ? preset?.model
                                : f.key === 'AI_VISION_MODEL'
                                  ? preset?.visionModel
                                  : f.key === 'AI_BASE_URL'
                                    ? 'Default for the provider'
                                    : ''
                          }
                          onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                        />
                      )}
                    </label>
                  ))}
                {g === 'AI' && (
                  <div className="env-check">
                    <button className="btn btn-small" disabled={check === 'busy' || changed} onClick={() => void testKeys()} title={changed ? 'Save first, then test' : 'Sends one tiny request with each saved key'}>
                      {check === 'busy' ? 'Testing…' : 'Test keys'}
                    </button>
                    {Array.isArray(check) && (
                      <ul>
                        {!check.length && <li className="env-err">No AI key set.</li>}
                        {check.map((c, i) => (
                          <li key={i} className={c.ok ? 'env-ok' : 'env-err'}>
                            {c.hint && <code>{c.hint}</code>} {c.ok ? 'Works' : c.error}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </section>
            ))}
            <p className="env-note">
              Saved to <code>.env</code> next to Keeps, readable only by you. Leave a secret empty to keep it; type <code>-</code> to clear an optional value.
            </p>
          </div>
        )}
        <footer className="palette-foot env-foot">
          {msg && <span className={msg.ok ? 'env-ok' : 'env-err'}>{msg.text}</span>}
          <button className="btn btn-default btn-small" disabled={!changed || busy || !!data?.demo} onClick={() => void save()}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </footer>
      </div>
    </div>
  )
}
