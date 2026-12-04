import { useEffect, useState } from 'react'

/**
 * True while another tab of this same sorter is also open. Tabs announce themselves over
 * BroadcastChannel and time out if not heard from in a while, so a closed tab drops off on its own.
 */
export function useMultiTab(): boolean {
  const [others, setOthers] = useState(0)

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const id = Math.random().toString(36).slice(2)
    const channel = new BroadcastChannel('sorter-presence')
    const seen = new Map<string, number>()

    const prune = () => {
      const cutoff = Date.now() - 9000
      for (const [k, t] of seen) if (t < cutoff) seen.delete(k)
      setOthers(seen.size)
    }
    channel.onmessage = (e: MessageEvent<{ kind: 'hello' | 'ping' | 'bye'; id: string }>) => {
      const msg = e.data
      if (msg.id === id) return
      if (msg.kind === 'bye') seen.delete(msg.id)
      else {
        const isNew = !seen.has(msg.id)
        seen.set(msg.id, Date.now())
        if (isNew && msg.kind === 'hello') channel.postMessage({ kind: 'hello', id }) // let the newcomer know about us too
      }
      prune()
    }
    channel.postMessage({ kind: 'hello', id })
    const heartbeat = setInterval(() => {
      channel.postMessage({ kind: 'ping', id })
      prune()
    }, 4000)
    const bye = () => channel.postMessage({ kind: 'bye', id })
    window.addEventListener('pagehide', bye)

    return () => {
      clearInterval(heartbeat)
      window.removeEventListener('pagehide', bye)
      bye()
      channel.close()
    }
  }, [])

  return others > 0
}
