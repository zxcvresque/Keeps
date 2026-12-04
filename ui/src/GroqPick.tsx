import { useEffect, useState } from 'react'
import { api, TOPIC_COLORS, topicColor, type Topic } from './api.ts'
import { GlassFolder } from './GlassFolder.tsx'
import { Icon } from './icons.tsx'

export interface TopicPick { topicId: number | null; newTopic: string | null; reason: string; confidence: number }

/**
 * "Ask Groq": which topic this belongs in, judged from how earlier messages were sorted. Suggests an
 * existing topic, or a new niche one when nothing fits. Only called when you press the button.
 */
export function GroqPick({
  query,
  topics,
  onUse,
  onCreate,
  compact,
}: {
  query: { id: number } | { kind: string; value: string }
  topics: Topic[]
  onUse(topicId: number): void
  onCreate(title: string, iconColor: number, description: string): void
  compact?: boolean
}) {
  const [pick, setPick] = useState<TopicPick | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const key = JSON.stringify(query)
  useEffect(() => {
    setPick(null)
    setError(null)
  }, [key])
  const ask = async () => {
    setBusy(true)
    setError(null)
    try {
      setPick(await api<TopicPick>('/api/groq/topic', query))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const topic = pick?.topicId ? topics.find((t) => t.id === pick.topicId) : undefined
  if (!pick)
    return (
      <span className="groq-pick">
        <button className={`btn btn-small groq-ask ${compact ? '' : 'wide'}`} onClick={() => void ask()} disabled={busy} title="The AI looks at this and at how you sorted similar things before">
          {busy ? <span className="mini-spin" /> : <Icon name="sparkles" size={12} />} {busy ? 'Thinking…' : 'Ask AI'}
        </button>
        {error && <small className="groq-error">{error}</small>}
      </span>
    )
  const pct = Math.round(pick.confidence * 100)
  return (
    <div className={`groq-result ${compact ? 'compact' : ''}`}>
      {topic ? (
        <button className="groq-choice" onClick={() => onUse(topic.id)} title={pick.reason}>
          <GlassFolder color={topicColor(topic.iconColor)} size={22} />
          <span>
            <b>{topic.title}</b>
            {!compact && <small>{pick.reason}</small>}
          </span>
          <i className="num">{pct}%</i>
        </button>
      ) : (
        <button className="groq-choice" onClick={() => onCreate(pick.newTopic!, TOPIC_COLORS[pick.newTopic!.length % TOPIC_COLORS.length]!, pick.reason)} title={pick.reason}>
          <span className="groq-new"><Icon name="plus" size={12} /></span>
          <span>
            <b>New topic: {pick.newTopic}</b>
            {!compact && <small>{pick.reason}</small>}
          </span>
          <i className="num">{pct}%</i>
        </button>
      )}
      <button className="tool-btn groq-again" onClick={() => void ask()} disabled={busy} aria-label="Ask again" title="Ask again">
        {busy ? <span className="mini-spin" /> : <Icon name="undo" size={12} />}
      </button>
    </div>
  )
}
