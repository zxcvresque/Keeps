import { cloneElement, isValidElement, useEffect, useState, type ReactNode } from 'react'
import { api } from './api.ts'

/** A Telegram message entity as stored in the index (offsets and lengths in UTF-16 units, like JS strings). */
export interface Entity {
  _: string
  offset: number
  length: number
  url?: string
  language?: string
  userId?: number | string
}

/**
 * Telegram-style spoiler dust: irregular specks of different sizes and brightness, painted once into two
 * random textures (light and dark ink) that the CSS drifts in opposite directions so it shimmers.
 */
function paintDust(rgb: string, seed: number): string {
  const c = document.createElement('canvas')
  c.width = 180
  c.height = 60
  const g = c.getContext('2d')
  if (!g) return ''
  let x = seed
  const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647)
  for (let i = 0; i < 1100; i++) {
    const r = 0.35 + rnd() * rnd() * 1.05
    g.fillStyle = `rgba(${rgb}, ${(0.25 + rnd() * 0.75).toFixed(2)})`
    g.beginPath()
    g.arc(rnd() * c.width, rnd() * c.height, r, 0, Math.PI * 2)
    g.fill()
  }
  return `url(${c.toDataURL('image/png')})`
}
if (typeof document !== 'undefined') {
  const root = document.documentElement.style
  root.setProperty('--tg-dust-a-dark', paintDust('235, 240, 250', 7))
  root.setProperty('--tg-dust-b-dark', paintDust('235, 240, 250', 101))
  root.setProperty('--tg-dust-a-light', paintDust('40, 44, 52', 7))
  root.setProperty('--tg-dust-b-light', paintDust('40, 44, 52', 101))
}

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g

function plainLinks(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(URL_RE)) {
    if (m.index! > last) out.push(text.slice(last, m.index))
    out.push(
      <a key={`${key}-${m.index}`} href={m[0]} target="_blank" rel="noreferrer noopener">
        {m[0]}
      </a>,
    )
    last = m.index! + m[0].length
  }
  out.push(text.slice(last))
  return out
}

const safeUrl = (u: string) => (/^(https?:|tg:|mailto:)/i.test(u) ? u : /^[\w.-]+\.[a-z]{2,}/i.test(u) ? `https://${u}` : null)

/**
 * The first click on a hidden spoiler only reveals it: it never opens a link underneath. Every piece of
 * the same spoiler reveals together.
 */
function reveal(ev: React.SyntheticEvent) {
  const el = ev.currentTarget as HTMLElement
  if (el.classList.contains('shown')) return
  ev.preventDefault()
  ev.stopPropagation()
  const group = el.dataset.spoiler
  const all = group ? el.closest('.caption')?.querySelectorAll<HTMLElement>(`[data-spoiler="${group}"]`) : null
  for (const s of all?.length ? all : [el]) s.classList.add('shown')
}

/** Wrap one run of text in every entity that covers it, innermost first. */
function wrap(node: ReactNode, e: Entity, segText: string, key: string): ReactNode {
  switch (e._) {
    case 'messageEntityBold':
      return <strong key={key}>{node}</strong>
    case 'messageEntityItalic':
      return <em key={key}>{node}</em>
    case 'messageEntityUnderline':
      return <u key={key}>{node}</u>
    case 'messageEntityStrike':
      return <s key={key}>{node}</s>
    case 'messageEntityCode':
      return <code key={key} className="tg-code">{node}</code>
    case 'messageEntityPre':
      return <code key={key} className="tg-pre">{node}</code>
    case 'messageEntitySpoiler':
      return (
        <span
          key={key}
          className="tg-spoiler"
          role="button"
          tabIndex={0}
          aria-label="Spoiler, click to reveal"
          title="Spoiler: click to reveal"
          onClick={reveal}
          onKeyDown={(ev) => (ev.key === 'Enter' || ev.key === ' ') && reveal(ev)}
        >
          {node}
        </span>
      )
    case 'messageEntityBlockquote':
      return <span key={key} className="tg-quote">{node}</span>
    case 'messageEntityTextUrl': {
      const href = e.url ? safeUrl(e.url) : null
      return href ? <a key={key} href={href} target="_blank" rel="noreferrer noopener" title={e.url}>{node}</a> : node
    }
    case 'messageEntityUrl': {
      const href = safeUrl(segText)
      return href ? <a key={key} href={href} target="_blank" rel="noreferrer noopener">{node}</a> : node
    }
    case 'messageEntityEmail':
      return <a key={key} href={`mailto:${segText}`}>{node}</a>
    case 'messageEntityMention':
      return <a key={key} href={`https://t.me/${segText.replace(/^@/, '')}`} target="_blank" rel="noreferrer noopener">{node}</a>
    case 'messageEntityHashtag':
    case 'messageEntityCashtag':
    case 'messageEntityBotCommand':
    case 'messageEntityMentionName':
    case 'messageEntityPhone':
      return <span key={key} className="tg-accent">{node}</span>
    default:
      return node
  }
}

/** Telegram text with its formatting, as it looks in Telegram. */
export function TgFormatted({ text, entities }: { text: string; entities: Entity[] }) {
  if (!entities.length) return <>{plainLinks(text, 'p')}</>
  // Cut the text at every entity edge, then wrap each piece in the entities that cover it.
  const cuts = new Set([0, text.length])
  for (const e of entities) {
    cuts.add(Math.max(0, Math.min(text.length, e.offset)))
    cuts.add(Math.max(0, Math.min(text.length, e.offset + e.length)))
  }
  const points = [...cuts].sort((a, b) => a - b)
  // Longest first, so outer entities (a quote, a link) wrap inner ones (bold inside it).
  // Spoilers wrap everything else, so nothing inside (a link) can be clicked before it's revealed.
  const sorted = [...entities].sort((a, b) => Number(b._ === 'messageEntitySpoiler') - Number(a._ === 'messageEntitySpoiler') || b.length - a.length)
  const out: ReactNode[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i]!, to = points[i + 1]!
    if (from === to) continue
    const piece = text.slice(from, to)
    const active = sorted.filter((e) => e.offset <= from && e.offset + e.length >= to)
    const linked = active.some((e) => /Url|Email|Mention$/.test(e._))
    let node: ReactNode = linked ? piece : plainLinks(piece, `s${i}`)
    for (const e of [...active].reverse()) node = wrap(node, e, text.slice(e.offset, e.offset + e.length), `${i}-${e._}-${e.offset}`)
    // Mark the pieces of one spoiler, so revealing any piece reveals all of it.
    const sp = active.find((e) => e._ === 'messageEntitySpoiler')
    if (sp && isValidElement(node)) node = cloneElement(node as React.ReactElement<Record<string, unknown>>, { 'data-spoiler': `${sp.offset}` })
    out.push(<span key={`seg${i}`}>{node}</span>)
  }
  return <>{out}</>
}

/** The full message (the list only carries the first 600 characters), fetched when it is shown. */
const cache = new Map<number, { text: string; entities: Entity[] }>()
export function TgText({ id, fallback }: { id: number; fallback: string }) {
  const [msg, setMsg] = useState(() => cache.get(id) ?? null)
  useEffect(() => {
    const hit = cache.get(id)
    if (hit) return setMsg(hit)
    setMsg(null)
    let alive = true
    api<{ text: string; entities: Entity[] }>(`/api/message/${id}`)
      .then((m) => {
        cache.set(id, m)
        if (alive) setMsg(m)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [id])
  return msg && msg.text ? <TgFormatted text={msg.text} entities={msg.entities} /> : <>{plainLinks(fallback, 'f')}</>
}
