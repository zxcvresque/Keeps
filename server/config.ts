import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdirSync, chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

/**
 * Where the settings file lives. Normally .env next to where Keeps was started; in Docker it is set to a
 * file on the data volume (ENV_FILE=/data/.env), which is read here because Bun only loads ./.env itself.
 */
export const ENV_FILE = process.env.ENV_FILE || join(process.cwd(), '.env')
if (process.env.ENV_FILE && existsSync(ENV_FILE)) {
  for (const line of readFileSync(ENV_FILE, 'utf8').split('\n')) {
    const m = /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m || process.env[m[1]!] !== undefined) continue
    let v = m[2]!.trim()
    if (/^".*"$/.test(v)) v = JSON.parse(v)
    else if (/^'.*'$/.test(v)) v = v.slice(1, -1)
    process.env[m[1]!] = v
  }
}

/** Address the server listens on: 127.0.0.1 by default; 0.0.0.0 inside Docker (the port is still published only to the host). */
export const BIND = process.env.HOST || '127.0.0.1'

/**
 * Host names the browser may use. Always 127.0.0.1 and localhost; ALLOWED_HOSTS adds more (comma-separated,
 * e.g. your domain behind the HTTPS proxy). Requests for any other Host or Origin are refused.
 */
export function allowedHosts(port: number, dev = false): { hosts: Set<string>; origins: Set<string> } {
  const extra = (process.env.ALLOWED_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean)
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, ...(dev ? ['localhost:5173', '127.0.0.1:5173'] : []), ...extra])
  const origins = new Set<string>()
  for (const h of hosts) {
    origins.add(`http://${h}`)
    if (extra.includes(h)) origins.add(`https://${h}`)
  }
  return { hosts, origins }
}

/** Opens the address in the default browser (macOS, Windows, Linux desktop). Skipped with --no-open or on a server. */
export function openBrowser(url: string): void {
  if (process.argv.includes('--no-open')) return
  try {
    if (process.platform === 'darwin') Bun.spawn(['open', url])
    else if (process.platform === 'win32') Bun.spawn(['cmd', '/c', 'start', '', url])
    else if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) Bun.spawn(['xdg-open', url], { stderr: 'ignore', stdout: 'ignore' })
  } catch {
    // no browser to open (a server, or xdg-open missing): the address is printed anyway
  }
}

function expand(p: string): string {
  return p.startsWith('~') ? join(homedir(), p.slice(1)) : p
}

function num(name: string, fallback: number): number {
  const v = process.env[name]
  if (v === undefined || v === '') return fallback
  const n = Number(v)
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number, got "${v}"`)
  return n
}

export interface Config {
  apiId: number
  apiHash: string
  targetGroupId: number
  dataDir: string
  port: number
  graceSeconds: number
  writeIntervalMs: number
  dryRun: boolean
  dev: boolean
  /** Groq API keys (free tier), rotated when one is rate-limited. Empty when Resource-ize isn't configured. */
  groqKeys: string[]
}

// The group is optional at first: Keeps can create it for you after sign-in.
const REQUIRED = ['TG_API_ID', 'TG_API_HASH'] as const

/** True when the Telegram secrets are not configured yet: the first run, before anyone has typed them in. */
export function needsSetup(): boolean {
  return REQUIRED.some((k) => !process.env[k])
}

export interface SetupInput { apiId: string; apiHash: string; groupId?: string }

/** Returns an error message for the first bad field, or null. Messages never include the value. */
export function validateSetup(v: Partial<SetupInput>): string | null {
  if (!/^[1-9]\d{0,9}$/.test(String(v.apiId ?? '').trim())) return 'API ID is a number, for example 1234567.'
  if (!/^[0-9a-fA-F]{32}$/.test(String(v.apiHash ?? '').trim())) return 'API hash is 32 letters and digits (0-9, a-f).'
  if (v.groupId?.trim() && !/^-100\d{5,}$/.test(v.groupId.trim())) return 'Group ID starts with -100, followed by digits.'
  return null
}

/** Replaces or appends only the given keys in the .env next to where the server was started. The file stays owner-only. */
export function saveEnv(v: SetupInput, file = ENV_FILE): void {
  writeEnv({ TG_API_ID: v.apiId.trim(), TG_API_HASH: v.apiHash.trim().toLowerCase(), ...(v.groupId?.trim() ? { TARGET_GROUP_ID: v.groupId.trim() } : {}) }, file)
}

/** Sets the given keys in .env (an empty value removes the key), keeping every other line. Owner-only. */
export function writeEnv(values: Record<string, string>, file = ENV_FILE): void {
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []
  const seen = new Set<string>()
  const out = lines.map((line) => {
    const key = /^\s*(?:export\s+)?([A-Z_][A-Z0-9_]*)\s*=/.exec(line)?.[1]
    if (!key || !(key in values)) return line
    seen.add(key)
    return values[key] === '' ? null : `${key}=${/[\s#"']/.test(values[key]!) ? JSON.stringify(values[key]) : values[key]}`
  }).filter((l): l is string => l !== null)
  while (out.length && out[out.length - 1] === '') out.pop()
  for (const [k, val] of Object.entries(values)) if (!seen.has(k) && val !== '') out.push(`${k}=${/[\s#"']/.test(val) ? JSON.stringify(val) : val}`)
  writeFileSync(file, out.join('\n') + '\n', { mode: 0o600 })
  chmodSync(file, 0o600)
  for (const [k, val] of Object.entries(values)) {
    if (val === '') delete process.env[k]
    else process.env[k] = val
  }
}

/** Everything in .env the Settings screen can edit. `live` ones apply at once; the rest after a restart. */
export const ENV_FIELDS = [
  { key: 'TG_API_ID', group: 'Telegram', label: 'API ID', secret: false, live: false, check: (v: string) => /^[1-9]\d{0,9}$/.test(v) || 'A number, for example 1234567' },
  { key: 'TG_API_HASH', group: 'Telegram', label: 'API hash', secret: true, live: false, check: (v: string) => /^[0-9a-fA-F]{32}$/.test(v) || '32 letters and digits (0-9, a-f)' },
  { key: 'TARGET_GROUP_ID', group: 'Telegram', label: 'Target group ID', secret: false, live: false, check: (v: string) => /^-100\d{5,}$/.test(v) || 'Starts with -100' },
  { key: 'AI_PROVIDER', group: 'AI', label: 'Provider', secret: false, live: true, check: (v: string) => /^(groq|gemini|openai|openrouter)$/.test(v) || 'groq, gemini, openai or openrouter' },
  { key: 'AI_API_KEYS', group: 'AI', label: 'API keys (comma-separated)', secret: true, live: true, check: (v: string) => !/[\n\r]/.test(v) || 'One line, keys separated by commas' },
  { key: 'AI_MODEL', group: 'AI', label: 'Text model', secret: false, live: true, check: (v: string) => /^[\w./:-]{2,100}$/.test(v) || 'A model id' },
  { key: 'AI_VISION_MODEL', group: 'AI', label: 'Vision model (reads pictures)', secret: false, live: true, check: (v: string) => /^[\w./:-]{2,100}$/.test(v) || 'A model id' },
  { key: 'AI_BASE_URL', group: 'AI', label: 'Custom base URL (OpenAI-compatible)', secret: false, live: true, check: (v: string) => /^https:\/\/[^\s]+$|^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/[^\s]*)?$/.test(v) || 'https://…, or http://localhost' },
  { key: 'GRACE_SECONDS', group: 'Sorting', label: 'Grace window (seconds)', secret: false, live: false, check: (v: string) => /^\d{1,5}$/.test(v) || 'Whole seconds' },
  { key: 'WRITE_INTERVAL_MS', group: 'Sorting', label: 'Gap between writes (ms)', secret: false, live: false, check: (v: string) => (/^\d{3,6}$/.test(v) && Number(v) >= 500) || 'At least 500' },
  { key: 'PORT', group: 'Sorting', label: 'Port', secret: false, live: false, check: (v: string) => (/^\d{4,5}$/.test(v) && Number(v) < 65536) || 'A port number' },
] as const

/**
 * First-run server: serves the built UI and one write route. Resolves once valid secrets are saved
 * and the port is free again, so main.ts can carry on and start for real.
 */
export function runSetup(port: number, dist: string): Promise<void> {
  const { hosts, origins } = allowedHosts(port, process.argv.includes('--dev'))
  return new Promise((done) => {
    const server = Bun.serve({
      hostname: BIND,
      port,
      async fetch(req) {
        const url = new URL(req.url)
        if (!hosts.has(req.headers.get('host') ?? '')) return new Response('Forbidden host', { status: 403 })
        const origin = req.headers.get('origin')
        if (origin && !origins.has(origin)) return new Response('Forbidden origin', { status: 403 })
        if (url.pathname === '/api/state') {
          return Response.json({
            demo: false, auth: 'need_setup', index: { phase: 'done', fetched: 0, total: 0, calls: 0 }, total: 0, filterCounts: {},
            summary: { counts: {}, queued: 0, grace: 0, failed: 0, cooldownSeconds: 0, intervalMs: 0, etaSeconds: 0, dryRun: true, graceSeconds: 0, waiting: 0, toast: null },
          })
        }
        if (url.pathname === '/api/setup/save' && req.method === 'POST') {
          const v = (await req.json().catch(() => ({}))) as Partial<SetupInput>
          const bad = validateSetup(v)
          if (bad) return Response.json({ error: bad }, { status: 400 })
          try {
            saveEnv(v as SetupInput)
          } catch {
            return Response.json({ error: 'Could not write the .env file. Check that the folder is writable.' }, { status: 500 })
          }
          setTimeout(() => {
            server.stop(true)
            done()
          }, 100)
          return Response.json({ state: 'connecting' })
        }
        if (url.pathname.startsWith('/api/')) return Response.json({ error: 'Not found' }, { status: 404 })
        if (!existsSync(dist)) return new Response('UI not built. Run `bun run build`.', { status: 503 })
        if (url.pathname.includes('..')) return new Response('Not found', { status: 404 })
        const file = Bun.file(join(dist, url.pathname === '/' ? 'index.html' : url.pathname))
        return new Response((await file.exists()) ? file : Bun.file(join(dist, 'index.html')))
      },
    })
    console.log(`\n  Keeps needs its Telegram details first.\n  Open: http://127.0.0.1:${port}\n`)
    openBrowser(`http://127.0.0.1:${port}`)
  })
}

export function loadConfig(): Config {
  const missing = REQUIRED.filter((k) => !process.env[k])
  if (missing.length) {
    throw new Error(`Missing ${missing.join(', ')}. Run the app and enter them on the first screen.`)
  }
  const dataDir = expand(process.env.DATA_DIR || '~/.tg-saved-sorter')
  mkdirSync(join(dataDir, 'cache'), { recursive: true })
  chmodSync(dataDir, 0o700)
  return {
    apiId: num('TG_API_ID', 0),
    apiHash: String(process.env.TG_API_HASH),
    targetGroupId: num('TARGET_GROUP_ID', 0),
    dataDir,
    port: num('PORT', 5317),
    graceSeconds: num('GRACE_SECONDS', 120),
    writeIntervalMs: num('WRITE_INTERVAL_MS', 2000),
    dryRun: process.env.DRY_RUN !== '0', // safe by default; the interface switch is saved and wins after that
    dev: process.argv.includes('--dev'),
    groqKeys: (process.env.GROQ_API || '').split(',').map((k) => k.trim()).filter(Boolean),
  }
}
