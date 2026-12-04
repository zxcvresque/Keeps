// Resource-ize: ask Groq to write a short, useful title/description/tags for a link or note.
// Free-tier friendly: picks a cheap model, rotates across configured keys on a rate limit or
// bad key, and never fetches the live page — only what Telegram's own preview already captured.

/**
 * Any OpenAI-compatible provider works. Groq is the default; pick another with AI_PROVIDER, or point
 * AI_BASE_URL at any compatible endpoint. A vision-capable model is recommended so photos, video frames
 * and screenshots can be read, not just their captions. Read live from the environment, so changes made
 * in Settings apply without a restart.
 */
export const AI_PRESETS: Record<string, { label: string; baseUrl: string; model: string; visionModel: string }> = {
  groq: { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-120b', visionModel: 'qwen/qwen3.8-27b' },
  gemini: { label: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-2.5-flash', visionModel: 'gemini-2.5-flash' },
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', visionModel: 'gpt-4o-mini' },
  openrouter: { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'google/gemini-2.5-flash', visionModel: 'google/gemini-2.5-flash' },
}
export function aiConfig() {
  const env = process.env
  const preset = AI_PRESETS[env.AI_PROVIDER || 'groq'] ?? AI_PRESETS.groq!
  return {
    provider: env.AI_PROVIDER || 'groq',
    baseUrl: (env.AI_BASE_URL || preset.baseUrl).replace(/\/+$/, ''),
    model: env.AI_MODEL || preset.model,
    visionModel: env.AI_VISION_MODEL || preset.visionModel,
    keys: (env.AI_API_KEYS || env.GROQ_API || '').split(',').map((k) => k.trim().replace(/^"|"$/g, '')).filter(Boolean),
  }
}
export const aiKeys = () => aiConfig().keys

export interface ResourceInput {
  /** 'text' tidies a plain note; 'resource' writes a title, description and tags. */
  kind: 'resource' | 'text'
  /** What the message is (link, file, photo...), for the model's context. */
  what?: string
  fileName?: string | null
  url?: string | null
  linkTitle?: string | null
  linkSite?: string | null
  text: string
  /** The message's own picture, or a pasted one, as a data: URL for the vision model. */
  imageDataUrl?: string | null
}

export interface ResourceDraft {
  title?: string
  description: string
  tags: string[]
}

const LINK_SYSTEM =
  'You catalog saved things (links, files, PDFs, photos, videos) into a personal index of resources. Given what ' +
  'it is, its URL or file name, preview title, the caption someone wrote and often the picture itself, reply with JSON {"title": string, "description": ' +
  'string, "tags": string[]}: a short title in your own words (do not just repeat the preview title), a ' +
  'plain 1-2 sentence description of what it is and why it is worth keeping, and exactly 5 short lowercase ' +
  'tags (single words or hyphenated) for its category and technology. When there is a picture, look at it: ' +
  'say what it actually shows (read any text in it) and base the title and tags on that, not just the file name. ' +
  'No marketing language, no emoji.'

const TEXT_SYSTEM =
  'Tidy the given note for a personal archive. Fix spelling, grammar and punctuation and give it a clear shape: ' +
  'if it lists things, put each item on its own line starting with "• ", after a short lead-in line. Keep the ' +
  'author\'s meaning, words and voice. Never add ideas, opinions, sign-offs or filler, and keep it about as long ' +
  'as the original. Reply with JSON {"description": string}.'

const NO_KEYS = 'No AI key set: add one in Settings → Configuration (or AI_API_KEYS in .env)'
export const keyHint = (key: string) => `…${key.slice(-4)}`
const providerLabel = () => {
  const env = process.env
  if (env.AI_BASE_URL && !AI_PRESETS[env.AI_PROVIDER || '']) return 'The AI provider'
  return (AI_PRESETS[env.AI_PROVIDER || 'groq'] ?? AI_PRESETS.groq!).label
}

type Failure = { kind: 'key' | 'rate' | 'quota' | 'down' | 'model' | 'other'; message: string; waitS?: number }

/** Seconds until a rate limit lifts, from retry-after or x-ratelimit-reset-* ("40s", "1m2.5s", "120ms"). */
function waitSeconds(h: Headers): number | undefined {
  const parse = (v: string | null): number | undefined => {
    if (!v) return undefined
    if (/^\d+(\.\d+)?$/.test(v)) return Number(v)
    let t = 0
    let hit = false
    for (const [, n, u] of v.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
      hit = true
      t += Number(n) * (u === 'h' ? 3600 : u === 'm' ? 60 : u === 'ms' ? 0.001 : 1)
    }
    if (hit) return t
    const d = Date.parse(v)
    return Number.isNaN(d) ? undefined : Math.max(0, (d - Date.now()) / 1000)
  }
  const all = [h.get('retry-after'), h.get('x-ratelimit-reset-requests'), h.get('x-ratelimit-reset-tokens')].map(parse).filter((x): x is number => x !== undefined)
  return all.length ? Math.ceil(Math.max(...all)) : undefined
}
const fmtWait = (s: number) => (s >= 90 ? `${Math.ceil(s / 60)} min` : `${Math.max(1, s)}s`)

function classify(status: number, body: string, headers: Headers, key: string, model: string): Failure {
  const who = providerLabel()
  const low = body.toLowerCase()
  if (status === 402 || /billing|insufficient_quota|credit balance|payment/.test(low) || (status !== 429 && /quota/.test(low)))
    return { kind: 'quota', message: `${who}: key ${keyHint(key)} is out of quota or credit; check billing with the provider or add another key in Settings → Configuration` }
  if (status === 401 || status === 403) return { kind: 'key', message: `Key ${keyHint(key)} was rejected by ${who}: check it in Settings → Configuration` }
  if (status === 429) return { kind: 'rate', message: `Rate limited by ${who}`, waitS: waitSeconds(headers) }
  if (status === 404 || (status === 400 && /model/.test(low) && /not|exist|found|support|decommission|invalid/.test(low)))
    return { kind: 'model', message: `Model ${model} isn't available on ${who}: change it in Settings → Configuration` }
  if (status >= 500) return { kind: 'down', message: `${who} is not responding (HTTP ${status}); try later` }
  return { kind: 'other', message: `${who} error (HTTP ${status}): ${body.replace(/\s+/g, ' ').slice(0, 200)}` }
}

/** One chat call per key until one works; failures are classified so the last error says what to fix. */
async function callAi(keys: string[], payload: Record<string, unknown>, model: string): Promise<string> {
  if (!keys.length) throw new Error(NO_KEYS)
  const fails: Failure[] = []
  for (const key of keys) {
    const r = await tryKey(key, { model, ...payload })
    if (r.ok) return r.content
    fails.push(r.fail)
    // A wrong model or a bad request will fail the same way on every key.
    if (r.fail.kind === 'model' || r.fail.kind === 'other') break
  }
  throw new Error(summarize(fails))
}

function summarize(fails: Failure[]): string {
  if (fails.length === 1) {
    const f = fails[0]!
    return f.kind === 'rate' ? `${f.message}; try again in ${f.waitS !== undefined ? fmtWait(f.waitS) : 'a minute'}` : f.message
  }
  if (fails.every((f) => f.kind === 'rate')) {
    const w = fails.map((f) => f.waitS).filter((x): x is number => x !== undefined)
    return `Rate limited on all ${fails.length} keys; try again in ${w.length ? fmtWait(Math.min(...w)) : 'a minute'}`
  }
  const last = fails[fails.length - 1]!
  const others = fails.slice(0, -1).map((f) => f.message.replace(/;.*$/, '')).join('; ')
  return `${last.kind === 'rate' ? last.message + '; try again later' : last.message}${others ? ` (also: ${others})` : ''}`
}

type Attempt = { ok: true; content: string } | { ok: false; fail: Failure }

async function tryKey(key: string, body: Record<string, unknown>): Promise<Attempt> {
  const who = providerLabel()
  let res: Response
  try {
    res = await fetch(`${aiConfig().baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    })
  } catch (e) {
    const timeout = e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')
    return { ok: false, fail: { kind: 'down', message: `${who} is not responding (${timeout ? 'timed out after 30s' : 'network error'}); try later` } }
  }
  if (!res.ok) return { ok: false, fail: classify(res.status, await res.text().catch(() => ''), res.headers, key, String(body.model)) }
  const data = (await res.json().catch(() => ({}))) as { choices?: { message?: { content?: string } }[] }
  const content = data.choices?.[0]?.message?.content
  if (content === undefined || content === null) return { ok: false, fail: { kind: 'other', message: `${who} returned no content` } }
  return { ok: true, content }
}

/** One tiny request per key, for Settings → Test keys. */
export async function checkKeys(): Promise<{ hint: string; ok: boolean; error?: string }[]> {
  const ai = aiConfig()
  return Promise.all(
    ai.keys.map(async (key) => {
      const r = await tryKey(key, { model: ai.model, messages: [{ role: 'user', content: 'hi' }], max_tokens: 1 })
      return r.ok ? { hint: keyHint(key), ok: true } : { hint: keyHint(key), ok: false, error: summarize([r.fail]) }
    }),
  )
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export async function writeResource(keys: string[], input: ResourceInput): Promise<ResourceDraft> {
  if (!keys.length) throw new Error(NO_KEYS)
  const ai = aiConfig()
  const model = input.imageDataUrl ? ai.visionModel : ai.model
  const system = input.kind === 'resource' ? LINK_SYSTEM : TEXT_SYSTEM
  const userText =
    input.kind === 'resource'
      ? [
          `Kind: ${input.what ?? 'link'}`,
          input.url && `URL: ${input.url}`,
          input.linkSite && `Site: ${input.linkSite}`,
          input.linkTitle && `Preview title: ${input.linkTitle}`,
          input.fileName && `File name: ${input.fileName}`,
          `Caption: ${input.text || '(none)'}`,
        ]
          .filter(Boolean)
          .join('\n')
      : input.text || '(empty note)'
  const content: Record<string, unknown>[] = [{ type: 'text', text: userText }]
  if (input.imageDataUrl) content.push({ type: 'image_url', image_url: { url: input.imageDataUrl } })

  const raw = await callAi(keys, { messages: [{ role: 'system', content: system }, { role: 'user', content }], response_format: { type: 'json_object' }, temperature: 0.4 }, model)
  const parsed = parseJson(raw) as { title?: unknown; description?: unknown; tags?: unknown }
  const description = String(parsed.description ?? '').trim()
  if (!description) throw new Error(`${providerLabel()} returned an empty description; try again`)
  return {
    title: parsed.title ? capitalize(String(parsed.title).trim()) : undefined,
    description,
    tags: Array.isArray(parsed.tags) ? parsed.tags.map(String).slice(0, 5) : [],
  }
}

function parseJson(raw: string): Record<string, unknown> {
  try {
    return JSON.parse(raw) as Record<string, unknown>
  } catch {
    throw new Error(`${providerLabel()} returned malformed JSON; try again`)
  }
}

/** One JSON chat call, trying each key in turn; the error says exactly what went wrong. */
async function chatJson(keys: string[], model: string, system: string, content: Record<string, unknown>[] | string): Promise<Record<string, unknown>> {
  const raw = await callAi(keys, { messages: [{ role: 'system', content: system }, { role: 'user', content }], response_format: { type: 'json_object' }, temperature: 0.2 }, model)
  return parseJson(raw)
}

export interface TopicContext {
  id: number
  title: string
  description?: string | null
  /** Titles of messages already sorted into this topic: how the owner files things. */
  examples: string[]
}
export interface TopicPick {
  topicId: number | null
  newTopic: string | null
  reason: string
  confidence: number
}

const TOPIC_SYSTEM =
  'You help someone file their saved Telegram messages into topics of their own group. You get their topics, each ' +
  'with a description and examples of what they already filed there, then one or more messages to file. Learn ' +
  'their filing habits from the examples and pick the existing topic where these belong. Only if none fits well, ' +
  'propose a short, specific (niche, not generic like "Misc" or "Other") new topic name in the same style as ' +
  'theirs. Never propose entertainment topics like movies or TV series. Reply with JSON {"topicId": number or ' +
  'null, "newTopic": string or null, "reason": string (one short sentence, mention which past examples it ' +
  'matches), "confidence": number 0-1}. Exactly one of topicId and newTopic is set.'

/** Which topic a message (or a group of similar messages) belongs in, judged from how earlier ones were sorted. */
export async function suggestTopic(keys: string[], topics: TopicContext[], messages: string[], imageDataUrl?: string | null): Promise<TopicPick> {
  const text = [
    'Topics:',
    ...topics.map((t) => `- id ${t.id}: ${t.title}${t.description ? ` (${t.description.slice(0, 160)})` : ''}${t.examples.length ? `\n  already filed: ${t.examples.map((e) => `"${e.slice(0, 70)}"`).join('; ')}` : ''}`),
    '',
    messages.length > 1 ? `Messages to file (${messages.length}, all alike):` : 'Message to file:',
    ...messages.slice(0, 8).map((m) => `- ${m.slice(0, 400)}`),
  ].join('\n')
  const content: Record<string, unknown>[] = [{ type: 'text', text }]
  if (imageDataUrl) content.push({ type: 'image_url', image_url: { url: imageDataUrl } })
  const r = await chatJson(keys, imageDataUrl ? aiConfig().visionModel : aiConfig().model, TOPIC_SYSTEM, content)
  const id = typeof r.topicId === 'number' && topics.some((t) => t.id === r.topicId) ? r.topicId : null
  const name = !id && typeof r.newTopic === 'string' && r.newTopic.trim() ? capitalize(r.newTopic.trim().slice(0, 60)) : null
  if (!id && !name) throw new Error('The AI gave no topic')
  return { topicId: id, newTopic: name, reason: String(r.reason ?? '').trim(), confidence: Math.max(0, Math.min(1, Number(r.confidence) || 0)) }
}

const ASK_SYSTEM =
  'You are the built-in assistant of Keeps, a local app that sorts someone\'s Telegram Saved Messages into the ' +
  'topics of their own Telegram group. Answer the question using ONLY the facts given: their counts, topics, ' +
  'rules, settings, the app guide and the matching messages. Be short and concrete (numbers, names, dates). ' +
  'If the facts do not answer it, say so and suggest where in Keeps to look. When telling them how to do ' +
  'something, name the exact button, list or key from the guide. Never invent messages, numbers or features. ' +
  'For a kind of message (voice notes, photos, links, files, music, duplicates) use the sidebar list counts; ' +
  'word counts are only for how many messages mention a word or site. ' +
  'Reply with JSON {"answer": string, "messageIds": number[]} where messageIds are ids of the given matching ' +
  'messages that the answer refers to (empty if none).'

/** Answer a question about this person's Keeps: their data, settings, and how the app works. */
export async function askKeeps(keys: string[], facts: string, question: string): Promise<{ answer: string; messageIds: number[] }> {
  const r = await chatJson(keys, aiConfig().model, ASK_SYSTEM, `${facts}\n\nQuestion: ${question.slice(0, 500)}`)
  const answer = String(r.answer ?? '').trim()
  if (!answer) throw new Error('The AI gave no answer')
  return { answer, messageIds: Array.isArray(r.messageIds) ? r.messageIds.map(Number).filter(Number.isFinite).slice(0, 12) : [] }
}

/** A one- or two-sentence topic description, from the topic name and a few things filed (or about to be filed) there. */
export async function describeTopicText(keys: string[], title: string, examples: string[]): Promise<string> {
  const r = await chatJson(
    keys,
    aiConfig().model,
    'Write the pinned description for a topic in someone\'s personal Telegram archive. One or two short, plain sentences ' +
      'saying what belongs in this topic, based on its name and the example items. No emoji, no hashtags, no marketing ' +
      'words, do not start with "This topic". Reply with JSON {"description": string}.',
    `Topic: ${title}\nExamples:\n${examples.slice(0, 10).map((e) => `- ${e.slice(0, 160)}`).join('\n') || '(none yet)'}`,
  )
  const d = String(r.description ?? '').trim()
  if (!d) throw new Error('The AI gave no description')
  return d
}
