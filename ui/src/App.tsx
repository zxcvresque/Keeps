import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  api,
  ApiError,
  eventsUrl,
  FILTER_KINDS,
  SORTED,
  type AppState,
  type Dialog,
  type Suggestion,
  type Topic,
  type Unit,
  type ResourceDraft,
  formatResource,
  topicColor,
} from './api.ts'
import { Toolbar } from './Toolbar.tsx'
import { ClusterCards } from './ClusterCards.tsx'
import { Sidebar } from './Sidebar.tsx'
import { Stage } from './Stage.tsx'
import { Filmstrip } from './Filmstrip.tsx'
import { Inspector } from './Inspector.tsx'
import { Toast } from './Toast.tsx'
import { QuickLook } from './QuickLook.tsx'
import { FirstRun, NewGroupOnly, readingClock, READ_MIN_MS } from './Onboarding.tsx'
import { Welcome } from './Welcome.tsx'
import { Palette } from './Palette.tsx'
import { Shortcuts } from './Shortcuts.tsx'
import { SearchView } from './SearchView.tsx'
import { DupeReview, Related } from './Related.tsx'
import { RuleBar, RuleOffer, ruleLabel, type Candidate, type RuleInfo } from './Rules.tsx'
import { Tour } from './Tour.tsx'
import { useMultiTab } from './useMultiTab.ts'
import { flyToTopic } from './fly.ts'
import { flushSync } from 'react-dom'
import { reducedMotion } from './motion.ts'

/** Swap whole screens (sign-in → welcome → app) with a short crossfade where the browser supports view transitions. */
function screenSwap(change: () => void) {
  const start = (document as Document & { startViewTransition?: (cb: () => void) => unknown }).startViewTransition
  if (!start || reducedMotion()) return change()
  start.call(document, () => flushSync(change))
}
import { Icon } from './icons.tsx'

type Change = { id: number; status: string; topicId: number | null; bookmarked: number; rev: number }

const DECIDED_LISTS = new Set(['sorted', 'bookmarks', 'review'])

/** Statuses that still take a decision (move, keep, delete). */
const open_ = (s: string) => s === 'pending' || s === 'failed' || s === 'review'

export function App() {
  const [state, setState] = useState<AppState | null>(null)
  const [items, setItems] = useState<Unit[]>([])
  const [dialogs, setDialogs] = useState<Dialog[]>([])
  const [topics, setTopics] = useState<Topic[]>([])
  // The list and chat you were on survive a reload.
  const [filter, setFilter] = useState(() => localStorage.getItem('sorter-filter') || 'all')
  const [chat, setChat] = useState<string | null>(() => localStorage.getItem('sorter-chat') || null)
  // A group view is built from a list of ids, so it isn't restored after a reload.
  useEffect(() => localStorage.setItem('sorter-filter', filter === 'group' ? 'all' : filter), [filter])
  const [group, setGroup] = useState<{ ids: Set<number>; label: string } | null>(null)
  const [groupsOpen, setGroupsOpen] = useState(false)
  useEffect(() => (chat ? localStorage.setItem('sorter-chat', chat) : localStorage.removeItem('sorter-chat')), [chat])
  const [hideSorted, setHideSorted] = useState(false)
  const [oldestFirst, setOldestFirst] = useState(() => localStorage.getItem('sorter-order') === 'oldest')
  const [welcomed, setWelcomed] = useState(() => localStorage.getItem('sorter-welcomed') === '1')
  const [tourOpen, setTourOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  // ?funnel: the whole first-run journey on demo data, with fake sign-in, from one link.
  const funnel = useMemo(() => new URLSearchParams(location.search).has('funnel'), [])
  const [fStage, setFStage] = useState<'auth' | 'reading' | 'welcome' | 'app'>('auth')
  // ?funnel&intro opens on the intro (where the landing's "Sort mine" leads), ?funnel&connect on sign-in.
  const [fStart, setFStart] = useState<'landing' | 'features' | 'connect'>(() => { const q = new URLSearchParams(location.search); return q.has('intro') ? 'features' : q.has('connect') ? 'connect' : 'landing' })
  // ?connect skips the landing and goes straight to sign-in.
  const params = useMemo(() => new URLSearchParams(location.search), [])
  const [fAuth, setFAuth] = useState<AppState['auth']>('need_setup')
  const [fProg, setFProg] = useState<AppState['index']>({ phase: 'dialogs', fetched: 0, total: 5071, calls: 0 })
  const [fGroup, setFGroup] = useState(false)
  useEffect(() => {
    if (!funnel || fStage !== 'reading') return
    const t = setInterval(() => {
      setFProg((p) => {
        if (p.fetched >= p.total) return p
        // Slow enough that the AI and group steps happen while it reads, as they would for real.
        const fetched = Math.min(p.total, p.fetched + 60)
        return { ...p, phase: fetched >= p.total ? 'done' : 'history', fetched, calls: Math.ceil(fetched / 100) }
      })
    }, 120)
    return () => clearInterval(t)
  }, [funnel, fStage])
  // The welcome comes once both are done: every message read, and the group made.
  useEffect(() => {
    if (!funnel || fStage !== 'reading' || !fGroup || fProg.fetched < fProg.total) return
    const t = setTimeout(() => setFStage('welcome'), 700)
    return () => clearTimeout(t)
  }, [funnel, fStage, fGroup, fProg])
  const [notice, setNotice] = useState<string | null>(null)
  const [keysOpen, setKeysOpen] = useState(false)
  // Re-render when the 12h/24h choice changes in Settings.
  const [, setClockTick] = useState(0)
  useEffect(() => {
    const on = () => setClockTick((n) => n + 1)
    window.addEventListener('sorter-clock', on)
    return () => window.removeEventListener('sorter-clock', on)
  }, [])
  const [searchView, setSearchView] = useState<string | null>(null)
  const [rules, setRules] = useState<RuleInfo[]>([])
  const [offers, setOffers] = useState<Candidate[]>([])
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  const [offersSnoozed, setOffersSnoozed] = useState(() => localStorage.getItem('sorter-offers-snoozed') === '1')
  const snoozeOffers = (on: boolean) => {
    localStorage.setItem('sorter-offers-snoozed', on ? '1' : '0')
    setOffersSnoozed(on)
    if (on) setNotice('Suggestions snoozed. Bring them back from Auto sort → Suggestions in the sidebar.')
  }
  const loadRules = useCallback(() => {
    void api<RuleInfo[]>('/api/rules').then(setRules).catch(() => {})
    void api<Candidate[]>('/api/rules/candidates').then(setOffers).catch(() => {})
  }, [])

  // Where you were before opening an Auto sort list, to go back when every list is done.
  const lastPlainFilter = useRef('all')
  useEffect(() => {
    if (!filter.startsWith('rule:')) lastPlainFilter.current = filter
  }, [filter])
  // A rule's list just emptied (or finished and went away): move on to the next one of the same kind,
  // then any other, then back. Scheduled once per list, so list refreshes don't keep restarting it.
  const advancing = useRef<string | null>(null)
  const filterNow = useRef(filter)
  filterNow.current = filter
  useEffect(() => {
    if (!filter.startsWith('rule:')) return
    const r = rules.find((x) => `rule:${x.id}` === filter)
    // Automatic rules stay open even when empty: you opened one to look at it or delete it.
    if (r && (r.ids.length || r.mode === 'auto')) return
    if (advancing.current === filter) return
    advancing.current = filter
    const from = filter
    const mode = r?.mode ?? 'delete'
    const t = setTimeout(() => {
      advancing.current = null
      if (filterNow.current !== from) return // you've already moved on
      const left = rules.filter((x) => `rule:${x.id}` !== from && x.ids.length)
      const next = left.find((x) => x.mode === mode) ?? left[0]
      if (next) {
        setFilter(`rule:${next.id}`)
        setNotice(`List done. Next: ${next.kind === 'site' ? next.value : next.value.replace(' .', '….')}`)
      } else {
        setFilter(lastPlainFilter.current)
        setNotice('List done. All Auto sort lists are finished')
      }
      setSelected(new Set())
      setCurrentKey(null)
    }, 500)
  }, [filter, rules])
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(t)
  }, [notice])
  const finishWelcome = (startTour: boolean, onEnter?: () => void) => {
    // The three folders on the welcome page fly into their topics in the app, so it reads as one move.
    const flights = [...document.querySelectorAll<HTMLElement>('[data-fly-topic]')].map((fig) => {
      const folder = fig.querySelector<HTMLElement>('.gf')!
      const face = folder.cloneNode(true) as HTMLElement
      face.style.width = '64px'
      face.style.height = '47px'
      face.style.setProperty('--w', '64px')
      return { id: Number(fig.dataset.flyTopic), face, from: folder.getBoundingClientRect() }
    })
    if (flights.length) setTimeout(() => flights.forEach((f, i) => setTimeout(() => flyToTopic([{ face: f.face, from: f.from }], f.id), i * 140)), 120)
    localStorage.setItem('sorter-welcomed', '1')
    onEnter?.()
    setWelcomed(true)
    if (startTour) setTourOpen(true)
  }
  const multiTab = useMultiTab()
  const [currentKey, setCurrentKey] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [quickOpen, setQuickOpen] = useState(false)
  // A short tap of vibration on phones that support it (Android); iOS browsers ignore it.
  const buzz = (ms = 12) => { try { navigator.vibrate?.(ms) } catch { /* not supported */ } }
  const [anchor, setAnchor] = useState<string | null>(null)
  const [rangeN, setRangeN] = useState(25)
  const [note, setNote] = useState('')
  // Resource-ize: Groq writes the note. Only used while the switch is on.
  const [resourceOn, setResourceOn] = useState(() => localStorage.getItem('sorter-resource') === '1')
  const [resourceBusy, setResourceBusy] = useState(false)
  const [resourceError, setResourceError] = useState<string | null>(null)
  const [pastedImage, setPastedImage] = useState<string | null>(null)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [quickLook, setQuickLook] = useState<{ key: string; from: DOMRect | null; index?: number } | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  // Phones: the sidebar is a drawer and the topic list a bottom sheet, both closed by default.
  const [phone, setPhone] = useState(() => matchMedia('(max-width: 760px)').matches)
  useEffect(() => {
    const m = matchMedia('(max-width: 760px)')
    const on = () => setPhone(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  const [navOpen, setNavOpen] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const swipe = useRef<{ x: number; y: number; atTop: boolean } | null>(null)
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null)
  // Phone card motion: the card flies off in the swipe's direction, then the next one rises from behind.
  const [fling, setFling] = useState<{ dir: 'r' | 'l' | 'd'; dx: number; dy: number } | null>(null)
  const [cardIn, setCardIn] = useState<'' | 'next' | 'back'>('')
  // Phone rewind: the cards you left, newest last, and whether leaving changed anything on Telegram.
  const trail = useRef<{ key: string; ids: number[]; server: boolean }[]>([])
  const [trailN, setTrailN] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const revRef = useRef(0)

  // ------------------------------------------------------------------ data
  const loadItems = useCallback(async () => {
    const r = await api<{ rev: number; items: Unit[] }>('/api/items')
    revRef.current = r.rev
    setItems(r.items)
  }, [])
  const loadDialogs = useCallback(() => api<Dialog[]>('/api/dialogs').then(setDialogs), [])
  const loadTopics = useCallback(() => api<Topic[]>('/api/topics').then(setTopics), [])
  // Topics can change in Telegram itself (renamed, deleted): re-read them when you come back to the window.
  const lastTopicSync = useRef(0)
  useEffect(() => {
    const onFocus = () => {
      if (Date.now() - lastTopicSync.current < 30_000) return
      lastTopicSync.current = Date.now()
      void api<Topic[]>('/api/topics?refresh=1').then(setTopics).catch(() => {})
      void api('/api/refresh').catch(() => {}) // new saves arrive through the 'new' event
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  useEffect(() => {
    api<AppState>('/api/state')
      .then((s) => {
        setState(s)
        if (s.auth === 'ready') {
          loadRules()
          return Promise.all([loadItems(), loadDialogs(), loadTopics()])
        }
      })
      .catch((e: ApiError) => setFatal(e.message))
  }, [loadItems, loadDialogs, loadTopics, loadRules])

  // Live updates: pipeline state + per-message status changes.
  const ready = state?.auth === 'ready'
  useEffect(() => {
    if (!ready) return
    let refetchTimer: ReturnType<typeof setTimeout> | null = null
    const es = new EventSource(eventsUrl(revRef.current))
    es.addEventListener('state', (e) => setState(JSON.parse((e as MessageEvent).data)))
    // New saves picked up in the background.
    es.addEventListener('new', (e) => {
      const { count } = JSON.parse((e as MessageEvent).data) as { count: number }
      void loadItems()
      void loadDialogs()
      loadRules()
      setNotice(`${count} new ${count === 1 ? 'save' : 'saves'} added`)
    })
    es.addEventListener('items', (e) => {
      const changes = JSON.parse((e as MessageEvent).data) as Change[]
      revRef.current = Math.max(revRef.current, ...changes.map((c) => c.rev))
      const byId = new Map(changes.map((c) => [c.id, c]))
      let unknown = false
      setItems((prev) => {
        const known = new Set<number>()
        const next = prev.map((u) => {
          const c = byId.get(u.ids[0]!)
          u.ids.forEach((id) => known.add(id))
          return c ? { ...u, status: c.status, topicId: c.topicId, bookmarked: !!c.bookmarked, rev: Math.max(u.rev, c.rev) } : u
        })
        unknown = changes.some((c) => !known.has(c.id) || c.status === 'restored')
        return next
      })
      if (refetchTimer) clearTimeout(refetchTimer)
      refetchTimer = setTimeout(() => {
        void loadDialogs()
        loadRules()
        if (unknown) void loadItems()
      }, 600)
    })
    return () => es.close()
  }, [ready, loadItems, loadDialogs])

  // When indexing finishes, pull the fresh lists.
  const phase = state?.index.phase
  useEffect(() => {
    if (phase === 'done' && ready) void Promise.all([loadItems(), loadDialogs(), loadTopics()])
  }, [phase, ready, loadItems, loadDialogs, loadTopics])

  // ------------------------------------------------------------------ view
  const ruleIds = useMemo(() => {
    const r = filter.startsWith('rule:') ? rules.find((x) => `rule:${x.id}` === filter) : null
    return r ? new Set(r.ids) : null
  }, [filter, rules])
  const view = useMemo(() => {
    const kinds = FILTER_KINDS[filter]
    const filtered = items.filter(
      (u) =>
        (!kinds || kinds.includes(u.kind)) &&
        (filter !== 'bookmarks' || u.bookmarked) &&
        (filter !== 'dupes' || (u.dupe && u.status === 'pending')) &&
        (!ruleIds || ruleIds.has(u.ids[0]!)) &&
        (filter !== 'group' || (!!group && u.ids.some((id) => group.ids.has(id)))) &&
        (filter !== 'review' || u.status === 'review') &&
        (filter !== 'sorted' || SORTED.has(u.status)) &&
        (!chat || u.peer === chat) &&
        u.status !== 'external' &&
        (filter === 'sorted' || !hideSorted || !SORTED.has(u.status)),
    )
    // Sorted: most recently decided first.
    if (filter === 'sorted') return filtered.sort((a, b) => b.rev - a.rev)
    // Duplicates: copies of the same file side by side, so you can keep one and delete the rest.
    if (filter === 'dupes') return filtered.sort((a, b) => (a.dupeKey ?? '').localeCompare(b.dupeKey ?? '') || a.date - b.date)
    // The server sends newest first.
    return oldestFirst ? filtered.reverse() : filtered
  }, [items, filter, chat, hideSorted, oldestFirst, ruleIds, group])

  const indexOf = useMemo(() => new Map(view.map((u, i) => [u.key, i])), [view])
  const curIndex = currentKey !== null && indexOf.has(currentKey) ? indexOf.get(currentKey)! : -1
  const current = curIndex >= 0 ? view[curIndex]! : null

  // Keep a valid current item: first pending in view.
  useEffect(() => {
    if (curIndex === -1 && view.length) {
      const firstPending = view.find((u) => u.status === 'pending') ?? view[0]!
      setCurrentKey(firstPending.key)
    }
  }, [curIndex, view])

  const topicById = useMemo(() => new Map(topics.map((t) => [t.id, t])), [topics])
  const chatByPeer = useMemo(() => new Map(dialogs.map((d) => [d.peer, d])), [dialogs])
  const recent = useMemo(() => topics.filter((t) => !t.closed && t.lastUsed).slice(0, 9), [topics])
  // Keys 1–9: slots you pin to a topic stay put; the rest fill from recent topics.
  const [pins, setPins] = useState<(number | null)[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem('sorter-hotkeys') ?? '[]')
      return Array.isArray(v) ? v : []
    } catch {
      return []
    }
  })
  const pinKey = (slot: number, id: number | null) =>
    setPins((p) => {
      const next = Array.from({ length: 9 }, (_, i) => (i === slot ? id : p[i] === id ? null : (p[i] ?? null)))
      localStorage.setItem('sorter-hotkeys', JSON.stringify(next))
      return next
    })
  const hotkeys = useMemo(() => {
    const open = new Map(topics.filter((t) => !t.closed).map((t) => [t.id, t]))
    const pinned = new Set(pins.filter((x): x is number => x != null && open.has(x)))
    const fill = topics.filter((t) => !t.closed && !pinned.has(t.id)).sort((a, b) => b.lastUsed - a.lastUsed)
    let r = 0
    return Array.from({ length: 9 }, (_, i) => {
      const t = pins[i] != null ? open.get(pins[i]!) : undefined
      if (t) return { t, pinned: true }
      const f = fill[r++]
      return f ? { t: f, pinned: false } : null
    })
  }, [pins, topics])

  // Suggestions for the current item.
  useEffect(() => {
    if (!current) return setSuggestions([])
    const t = setTimeout(() => {
      api<Suggestion[]>(`/api/suggest?id=${current.ids[0]}`).then(setSuggestions).catch(() => setSuggestions([]))
    }, 100)
    return () => clearTimeout(t)
  }, [current?.key, topics]) // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------------ actions
  const go = useCallback(
    (i: number) => {
      const u = view[Math.max(0, Math.min(view.length - 1, i))]
      if (u) setCurrentKey(u.key)
    },
    [view],
  )

  const nextPendingAfter = useCallback(
    (i: number, exclude: Set<string>) => {
      for (let k = i + 1; k < view.length; k++) if (view[k]!.status === 'pending' && !exclude.has(view[k]!.key)) return view[k]!.key
      for (let k = 0; k < i; k++) if (view[k]!.status === 'pending' && !exclude.has(view[k]!.key)) return view[k]!.key
      return null
    },
    [view],
  )

  /** Units an action applies to: the selection, or else the current item. */
  const targets = useCallback((): Unit[] => {
    if (selected.size) return view.filter((u) => selected.has(u.key))
    return current ? [current] : []
  }, [selected, view, current])

  const markLocal = (units: Unit[], status: string, topicId: number | null) => {
    const keys = new Set(units.map((u) => u.key))
    setItems((prev) => prev.map((u) => (keys.has(u.key) ? { ...u, status, topicId } : u)))
  }

  const afterDecision = (units: Unit[]) => {
    const keys = new Set(units.map((u) => u.key))
    const last = Math.max(...units.map((u) => indexOf.get(u.key) ?? -1))
    const next = nextPendingAfter(last, keys)
    if (next) setCurrentKey(next)
    setSelected(new Set())
    setAnchor(null)
  }

  const run = async (fn: () => Promise<unknown>) => {
    try {
      setError(null)
      await fn()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  /** Snapshot what the moving messages look like and where they are, before the move redraws them. */
  const flySources = (units: Unit[]) => {
    const out: { face: Element; from: DOMRect }[] = []
    for (const u of selected.size ? units : units.slice(0, 1)) {
      const thumb = document.querySelector(`[data-thumb="${u.key}"]`)
      if (!thumb) continue
      // One message flies out of the stage; a selection flies out of the filmstrip.
      const from = (!selected.size && document.querySelector('.stage-body > *')) || thumb
      out.push({ face: thumb.cloneNode(true) as Element, from: from.getBoundingClientRect() })
    }
    return out
  }

  const moveTo = (topicId: number) => {
    const units = targets().filter((u) => open_(u.status))
    if (!units.length) return
    const sources = flySources(units)
    requestAnimationFrame(() => flyToTopic(sources, topicId))
    markLocal(units, 'queued', topicId)
    afterDecision(units)
    const sentNote = note.trim()
    setNote('')
    setPastedImage(null)
    setResourceError(null)
    void run(async () => {
      await api('/api/move', { units: units.map((u) => u.ids), topicId, note: sentNote })
      void loadTopics()
    })
  }

  const createAndMove = (title: string, iconColor: number, description: string, iconEmojiId: string | null) =>
    run(async () => {
      const t = await api<{ id: number }>('/api/topics', { title, iconColor, description, iconEmojiId })
      await loadTopics()
      moveTo(t.id)
    })

  const keep = () => {
    const units = targets().filter((u) => open_(u.status))
    if (!units.length) return
    markLocal(units, 'kept', null)
    afterDecision(units)
    void run(() => api('/api/keep', { ids: units.flatMap((u) => u.ids) }))
  }

  const remove = () => {
    const units = targets().filter((u) => open_(u.status))
    if (!units.length) return
    // Bookmarked messages are held in Review instead, unless we are deleting from Review.
    const confirmed = filter === 'review'
    const held = confirmed ? [] : units.filter((u) => u.bookmarked)
    markLocal(units.filter((u) => !held.includes(u)), 'queued', null)
    markLocal(held, 'review', null)
    afterDecision(units)
    void run(() => api('/api/delete', { units: units.map((u) => u.ids), confirmed }))
  }

  /** Go to any message, wherever it is: clears filters that would hide it. */
  const jumpTo = (u: Unit) => {
    if (!view.some((x) => x.key === u.key)) {
      setFilter('all')
      setChat(null)
      if (hideSorted && SORTED.has(u.status)) setHideSorted(false)
    }
    setSelected(new Set())
    setCurrentKey(u.key)
  }

  /** Keep or delete specific copies (duplicate review), outside the current selection. */
  const decideUnits = (units: Unit[], what: 'keep' | 'delete') => {
    const open = units.filter((u) => open_(u.status))
    if (!open.length) return
    if (what === 'keep') {
      markLocal(open, 'kept', null)
      void run(() => api('/api/keep', { ids: open.flatMap((u) => u.ids) }))
    } else {
      const held = open.filter((u) => u.bookmarked)
      markLocal(open.filter((u) => !held.includes(u)), 'queued', null)
      markLocal(held, 'review', null)
      void run(() => api('/api/delete', { units: open.map((u) => u.ids), confirmed: false }))
    }
  }

  const toggleBookmark = () => {
    const units = targets()
    if (!units.length) return
    const on = !units.every((u) => u.bookmarked)
    const keys = new Set(units.map((u) => u.key))
    setItems((prev) => prev.map((u) => (keys.has(u.key) ? { ...u, bookmarked: on, status: !on && u.status === 'review' ? 'pending' : u.status } : u)))
    void run(() => api('/api/bookmark', { ids: units.flatMap((u) => u.ids), on }))
  }

  const skip = () => {
    if (curIndex < 0) return
    const next = nextPendingAfter(curIndex, new Set([current!.key]))
    if (next) setCurrentKey(next)
  }

  const undo = () => run(() => api('/api/undo', {}))

  /** Phone: remember the card being left, so Undo can bring it back. */
  const leave = (server: boolean) => {
    if (!current) return
    trail.current.push({ key: current.key, ids: current.ids, server })
    if (trail.current.length > 50) trail.current.shift()
    setTrailN(trail.current.length)
  }
  const playIn = (how: 'next' | 'back') => {
    setCardIn(how)
    setTimeout(() => setCardIn(''), 420)
  }
  /** Phone Undo: the last card comes back, and a keep, move or delete on it is undone. */
  const rewind = () => {
    const t = trail.current.pop()
    setTrailN(trail.current.length)
    if (!t) return
    if (t.server) void run(() => api('/api/undo', { messageId: t.ids[0] }))
    const u = items.find((x) => x.key === t.key)
    if (u) jumpTo(u)
    buzz()
    playIn('back')
  }
  /** Phone decisions: remember the card, do it, and bring the next card up. */
  const phoneDo = (server: boolean, act: () => void) => {
    leave(server)
    act()
    playIn('next')
  }

  const writeResource = () => {
    if (!current || !resourceOn) return
    setResourceBusy(true)
    setResourceError(null)
    api<ResourceDraft>('/api/resourceize', { id: current.ids[0], image: pastedImage })
      .then((d) => {
        setNote(formatResource(d))
        requestAnimationFrame(() => noteRef.current?.focus())
      })
      .catch((e: Error) => setResourceError(`Groq couldn’t write this one: ${e.message}. You can still write the note yourself.`))
      .finally(() => setResourceBusy(false))
  }
  const undoThis = () => current && run(() => api('/api/undo', { messageId: current.ids[0] }))

  const selectRange = (from: number, to: number, additive = true) => {
    const [a, b] = from < to ? [from, to] : [to, from]
    setSelected((prev) => {
      const next = new Set(additive ? prev : [])
      for (let i = a; i <= b; i++) if (view[i]) next.add(view[i]!.key)
      return next
    })
  }

  const onThumbClick = (u: Unit, e: React.MouseEvent) => {
    const i = indexOf.get(u.key)!
    if (e.shiftKey && anchor !== null && indexOf.has(anchor)) selectRange(indexOf.get(anchor)!, i)
    else if (e.metaKey || e.ctrlKey) {
      setSelected((prev) => {
        const next = new Set(prev)
        if (next.has(u.key)) next.delete(u.key)
        else next.add(u.key)
        return next
      })
      setAnchor(u.key)
    } else {
      setCurrentKey(u.key)
      setAnchor(u.key)
    }
  }

  const selectPrev = () => curIndex >= 0 && selectRange(Math.max(0, curIndex - rangeN + 1), curIndex)
  const selectNext = () => curIndex >= 0 && selectRange(curIndex, Math.min(view.length - 1, curIndex + rangeN - 1))
  const selectChat = () => {
    if (!current) return
    setSelected(new Set(view.filter((u) => u.peer === current.peer && u.status === 'pending').map((u) => u.key)))
  }

  // ------------------------------------------------------------------ keyboard
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {})
  keyHandler.current = (e: KeyboardEvent) => {
    const inField = (e.target as HTMLElement).closest('input, textarea, select')
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !inField) {
      e.preventDefault()
      void undo()
      return
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      setPaletteOpen((v) => !v)
      return
    }
    if (paletteOpen || searchView !== null) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault()
      searchRef.current?.focus()
      return
    }
    if (inField || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === '?') {
      e.preventDefault()
      setKeysOpen(true)
      return
    }
    if (quickLook) {
      if (e.key === 'Escape' || e.key === ' ') {
        e.preventDefault()
        setQuickLook(null)
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault()
        const i = curIndex + (e.key === 'ArrowRight' ? 1 : -1)
        const u = view[i]
        if (u) {
          setCurrentKey(u.key)
          setQuickLook({ key: u.key, from: null })
        }
      }
      return
    }
    const k = e.key
    if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'j') go(curIndex + 1)
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'k') go(curIndex - 1)
    else if (/^[1-9]$/.test(k)) {
      const h = hotkeys[Number(k) - 1]
      if (h) moveTo(h.t.id)
    } else if (k === 'Enter' && suggestions[0]) moveTo(suggestions[0].topicId)
    else if (k === '/' || k === 'n') searchRef.current?.focus()
    else if (k === 's') skip()
    else if (k === 'e') keep()
    else if (k === 'Backspace' || k === 'Delete') remove()
    else if (k === 'b' || k === 'B') toggleBookmark()
    else if (k === 'm') {
      e.preventDefault()
      noteRef.current?.focus()
    }
    else if (k === 'x' && current) {
      setSelected((prev) => {
        const next = new Set(prev)
        if (next.has(current.key)) next.delete(current.key)
        else next.add(current.key)
        return next
      })
      setAnchor(current.key)
    } else if (k === '[') selectPrev()
    else if (k === ']') selectNext()
    else if (k === 'a') selectChat()
    else if (k === ' ' && current) {
      const el = document.querySelector(`[data-thumb="${current.key}"]`)
      setQuickLook({ key: current.key, from: el?.getBoundingClientRect() ?? null })
    } else if (k === 'Escape') {
      setSelected(new Set())
    } else return
    e.preventDefault()
  }
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyHandler.current(e)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  // Which whole screen is up: sign-in, welcome or the app. Every switch between them goes through screenSwap.
  const indexingNow = !!state && (state.index.phase === 'dialogs' || state.index.phase === 'history' || (state.index.phase === 'idle' && !items.length))
  const screenKey = !state
    ? 'boot'
    : funnel && fStage !== 'app'
      ? fStage === 'welcome' ? 'welcome' : 'first'
      : !funnel && (state.auth !== 'ready' || indexingNow || state.index.phase === 'error' || state.group === false)
        ? 'first'
        : !welcomed ? 'welcome' : 'app'
  const [shownKey, setShownKey] = useState(screenKey)
  useEffect(() => {
    if (screenKey === shownKey) return
    const go = () => (shownKey === 'boot' ? setShownKey(screenKey) : screenSwap(() => setShownKey(screenKey)))
    if (shownKey !== 'first') return go()
    // Leaving sign-in: the reading sphere stays up for at least READ_MIN_MS, even when reading took a moment.
    const start = Date.now()
    let t = 0
    const wait = () => {
      const left = READ_MIN_MS - (Date.now() - (readingClock.at || start))
      if (left <= 0) go()
      else t = window.setTimeout(wait, Math.min(left, 250))
    }
    wait()
    return () => clearTimeout(t)
  }, [screenKey, shownKey])

  // ------------------------------------------------------------------ render
  if (fatal) return <div className="fatal" role="alert">{fatal}</div>
  if (!state) return <div className="boot" aria-busy="true" />
  if (funnel && shownKey !== 'app') {
    const step = fStage === 'welcome' ? 'Welcome' : fStage === 'reading' ? (fGroup ? 'Reading messages' : 'AI helper, then your group · reading in the background') : { need_setup: 'Landing → Telegram details', need_phone: 'Phone', need_code: 'Code', need_password: 'Password', ready: 'Reading' }[fAuth]
    const bar = (
      <div className="funnel-bar" role="status">
        <b>Test funnel</b> <span className="funnel-step">{step} · nothing is sent anywhere</span>
        <button onClick={() => location.reload()}>Restart</button>
      </div>
    )
    if (shownKey === 'welcome')
      return (
        <>
          <Welcome total={5071} chats={dialogs.length} topics={topics} items={items} onStart={() => finishWelcome(true, () => setFStage('app'))} onSkip={() => finishWelcome(false, () => setFStage('app'))} />
          {bar}
        </>
      )
    return (
      <>
        <FirstRun
          key={fStart}
          auth={fStage === 'reading' ? 'ready' : fAuth}
          progress={fProg}
          fake
          startAt={fStart}
          onState={(a) => (a === 'ready' ? setFStage('reading') : setFAuth(a))}
          group={fGroup}
          onGroup={() => setFGroup(true)}
          onRetry={() => {}}
        />
        {bar}
      </>
    )
  }
  // /?newgroup: just the create-a-group step, for a signed-in account.
  if (state && !state.demo && state.auth === 'ready' && params.has('newgroup')) return <NewGroupOnly progress={state.index} />
  if (shownKey === 'first' || shownKey === 'boot')
    return (
      <FirstRun
        startAt={params.has('connect') ? 'connect' : undefined}
        auth={state.auth}
        progress={state.index}
        group={state.group !== false}
        groq={!!state.groq}
        onGroup={() => setState((s) => s && { ...s, group: true })}
        onState={(auth) => setState({ ...state, auth })}
        onRetry={() => void api('/api/index', {})}
      />
    )
  if (shownKey === 'welcome') return <Welcome total={state.total} chats={dialogs.length} topics={topics} items={items} onStart={() => finishWelcome(true)} onSkip={() => finishWelcome(false)} />

  const quickUnit = quickLook ? view.find((u) => u.key === quickLook.key) ?? null : null
  const chatTitle = chat ? chatByPeer.get(chat)?.title ?? 'Chat' : null

  return (
    <div className={`window ${sidebarOpen ? '' : 'no-sidebar'} ${phone ? 'phone' : ''} ${navOpen ? 'nav-open' : ''} ${sheetOpen ? 'sheet-open' : ''}`}>
      {multiTab && (
        <div className="multi-tab-note" role="status">
          <Icon name="warn" size={13} /> Also open in another tab or window. Decisions you make there may not show here until it reloads.
        </div>
      )}
      {notice && (
        <div className="notice" role="status">
          <Icon name="plus" size={13} /> {notice}
        </div>
      )}
      {keysOpen && <Shortcuts onClose={() => setKeysOpen(false)} />}
      {paletteOpen && (
        <Palette
          items={items}
          dialogs={dialogs}
          topics={topics}
          canMove={targets().some((u) => open_(u.status))}
          onClose={() => setPaletteOpen(false)}
          onMessage={(u) => {
            // Make sure the message is in view, then go to it.
            setFilter('all')
            setChat(null)
            if (hideSorted && SORTED.has(u.status)) setHideSorted(false)
            setSelected(new Set())
            setCurrentKey(u.key)
          }}
          onChat={(peer) => {
            setChat(peer)
            if (DECIDED_LISTS.has(filter)) setFilter('all')
            setSelected(new Set())
          }}
          onTopic={moveTo}
          onAll={(q) => setSearchView(q)}
          aiOn={!!state.groq}
        />
      )}
      {searchView !== null && (
        <SearchView
          items={items}
          dialogs={dialogs}
          initial={searchView}
          onClose={() => setSearchView(null)}
          onOpen={(u) => {
            setSearchView(null)
            setFilter('all')
            setChat(null)
            if (hideSorted && SORTED.has(u.status)) setHideSorted(false)
            setSelected(new Set())
            setCurrentKey(u.key)
          }}
        />
      )}
      <Toolbar
        state={state}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => (phone ? setNavOpen((v) => !v) : setSidebarOpen((v) => !v))}
        onRetry={(id) => void run(() => api('/api/retry', { jobId: id }))}
        onDismiss={(id) => void run(() => api('/api/dismiss', { jobId: id }))}
        onReplayTour={() => setTourOpen(true)}
        onSearch={() => setPaletteOpen(true)}
      />
      {sidebarOpen && (
        <Sidebar
          dialogs={dialogs}
          filter={filter}
          chat={chat}
          counts={state.filterCounts}
          onFilter={(f) => {
            setNavOpen(false)
            setFilter(f)
            setSelected(new Set())
          }}
          onGroups={phone ? () => { setNavOpen(false); setGroupsOpen(true) } : undefined}
          group={filter === 'group' && group ? group.label : null}
          snoozed={offersSnoozed ? offers.length : 0}
          onUnsnooze={() => {
            snoozeOffers(false)
            setSkipped(new Set())
          }}
          rules={rules.map((r) => ({ id: r.id, label: ruleLabel(r), count: r.ids.length, mode: r.mode, color: r.mode === 'delete' ? 'var(--failed)' : topicColor(topics.find((t) => t.id === r.topicId)?.iconColor ?? 0x6fb9f0) }))}
          onChat={(c) => {
            setNavOpen(false)
            setChat(c)
            // A chat's count is what is left to decide, so opening a chat leaves the Decided lists.
            if (DECIDED_LISTS.has(filter)) setFilter('all')
            setSelected(new Set())
          }}
        />
      )}
      {phone && (navOpen || sheetOpen) && <div className="m-scrim" onClick={() => { setNavOpen(false); setSheetOpen(false) }} />}
      <main
        className={`content ${drag ? 'dragging' : ''} ${fling ? `fling fling-${fling.dir}` : ''} ${cardIn ? `card-in-${cardIn}` : ''}`}
        style={drag || fling ? ({ '--dx': `${(drag ?? fling)!.dx}px`, '--dxn': (drag ?? fling)!.dx, '--dy': `${Math.max(0, (drag ?? fling)!.dy)}px`, '--pull': Math.min(1, Math.abs((drag ?? fling)!.dx) / 120) } as React.CSSProperties) : undefined}
        onTouchStart={(e) => {
          if (!phone || !current || (e.target as HTMLElement).closest('input, textarea, a, button, select, .rule-offer, .m-chips')) return
          const t = e.touches[0]!
          const body = (e.target as HTMLElement).closest('.stage-body')
          swipe.current = { x: t.clientX, y: t.clientY, atTop: !body || body.scrollTop <= 0 }
        }}
        onTouchMove={(e) => {
          const s0 = swipe.current
          if (!s0) return
          const t = e.touches[0]!
          const dx = t.clientX - s0.x, dy = t.clientY - s0.y
          // Down only counts from the top of a long message, so scrolling still works.
          if (Math.abs(dx) > 8 || (dy > 8 && s0.atTop)) setDrag({ dx, dy: s0.atTop ? dy : 0 })
        }}
        onTouchEnd={() => {
          const d = drag
          swipe.current = null
          setDrag(null)
          if (!d || !current) return
          // Right: file it (pick or create a topic). Left: delete. Down: skip for now.
          const fly = (dir: 'r' | 'l' | 'd', act: () => void) => {
            setFling({ dir, ...d })
            setTimeout(() => { setFling(null); act() }, reducedMotion() ? 0 : 230)
          }
          // Right: file it (pick or create a topic); the card comes back if you cancel. Left: delete. Down: skip for now.
          if (d.dx > 90 && Math.abs(d.dx) > Math.abs(d.dy)) { buzz(); fly('r', () => { setQuickOpen(true); playIn('back') }) }
          else if (d.dx < -90 && Math.abs(d.dx) > Math.abs(d.dy)) { buzz(18); fly('l', () => phoneDo(true, remove)) }
          else if (d.dy > 110 && d.dy > Math.abs(d.dx)) { buzz(); fly('d', () => phoneDo(false, skip)) }
        }}
      >
        {drag && (() => {
          // Which way the card is heading, and how close it is to counting (right/left 90px, down 110px).
          const side = Math.abs(drag.dx) > Math.abs(drag.dy)
          const dir = side && drag.dx > 24 ? 'move' : side && drag.dx < -24 ? 'del' : !side && drag.dy > 30 ? 'later' : ''
          if (!dir) return null
          const p = Math.min(1, dir === 'later' ? drag.dy / 110 : Math.abs(drag.dx) / 90)
          const armed = p >= 1
          const [icon, label] = dir === 'move' ? (['enter', 'File in a topic'] as const) : dir === 'del' ? (['trash', 'Delete'] as const) : (['skip', 'Skip for later'] as const)
          return (
            <div className={`m-stamp m-stamp-${dir} ${armed ? 'armed' : ''}`} style={{ '--p': p } as React.CSSProperties} aria-hidden="true">
              <span className="m-stamp-ico"><Icon name={icon} size={16} /></span>
              <span className="m-stamp-text"><b>{label}</b><small>{armed ? 'Let go' : 'Keep going'}</small></span>
            </div>
          )
        })()}
        {filter.startsWith('rule:') && rules.find((r) => `rule:${r.id}` === filter) ? (
          (() => {
            const r = rules.find((x) => `rule:${x.id}` === filter)!
            return <RuleBar key={r.id} rule={r} topic={topics.find((t) => t.id === r.topicId)} onChange={() => { loadRules(); void loadItems() }} />
          })()
        ) : (() => {
          const open = offers.filter((o) => !skipped.has(o.kind + o.value))
          const c = open[0]
          if (!c || offersSnoozed || filter.startsWith('rule:')) return null
          return (
            <RuleOffer
              key={c.kind + c.value}
              c={c}
              topics={topics}
              left={open.length}
              onDone={() => {
                setOffers((o) => o.filter((x) => x !== c))
                loadRules()
                void loadItems()
              }}
              onSkip={() => setSkipped((s) => new Set(s).add(c.kind + c.value))}
              onSnooze={() => snoozeOffers(true)}
              groq={!!state.groq}
              onCreateTopic={async (title, iconColor, description) => {
                const t = await api<{ id: number }>('/api/topics', { title, iconColor, description, iconEmojiId: null })
                await loadTopics()
                return t.id
              }}
            />
          )
        })()}
        <Stage
          key={filter}
          unit={current}
          index={curIndex}
          count={view.length}
          chat={current ? chatByPeer.get(current.peer) ?? null : null}
          topic={current?.topicId ? topicById.get(current.topicId) ?? null : null}
          scopeTitle={chatTitle}
          filter={filter}
          onShowAll={() => setFilter('all')}
          hideSorted={hideSorted}
          onToggleHideSorted={() => setHideSorted((v) => !v)}
          oldestFirst={oldestFirst}
          onUndo={undoThis}
          onToggleOrder={() => {
            localStorage.setItem('sorter-order', oldestFirst ? 'newest' : 'oldest')
            setOldestFirst(!oldestFirst)
            setCurrentKey(null) // jump to the first undecided message in the new order
          }}
          onOpen={(rect, index) => current && setQuickLook({ key: current.key, from: rect, index })}
          extra={
            current && (
              <>
                <Related
                  replyTo={current.replyTo ? items.find((u) => u.ids.includes(current.replyTo!)) ?? null : null}
                  replies={items.filter((u) => u.replyTo != null && current.ids.includes(u.replyTo))}
                  onJump={jumpTo}
                />
                {filter === 'dupes' && current.dupeKey && (
                  <DupeReview
                    key={current.dupeKey}
                    copies={items.filter((u) => u.dupeKey === current.dupeKey)}
                    chats={chatByPeer}
                    onKeep={(units) => decideUnits(units, 'keep')}
                    onDelete={(units) => decideUnits(units, 'delete')}
                    onKeepOnly={(keep, drop) => {
                      decideUnits([keep], 'keep')
                      decideUnits(drop, 'delete')
                    }}
                  />
                )}
              </>
            )
          }
        />
        <Filmstrip
          view={view}
          curIndex={curIndex}
          selected={selected}
          topicById={topicById}
          chatByPeer={chatByPeer}
          onClick={onThumbClick}
          onOpen={(u, rect) => {
            setCurrentKey(u.key)
            setQuickLook({ key: u.key, from: rect })
          }}
        />
        <div className={`selection-bar ${selected.size ? 'shown' : ''}`} aria-hidden={!selected.size}>
          <span className="sel-count">{selected.size} selected</span>
          <button className="btn" onClick={selectPrev} tabIndex={selected.size ? 0 : -1}>
            Previous
            <input
              className="range-n"
              type="number"
              min={2}
              max={500}
              value={rangeN}
              aria-label="How many to select"
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRangeN(Math.max(2, Math.min(500, Number(e.target.value) || 25)))}
            />
          </button>
          <button className="btn" onClick={selectNext} tabIndex={selected.size ? 0 : -1}>
            Next {rangeN}
          </button>
          <button className="btn" onClick={selectChat} tabIndex={selected.size ? 0 : -1}>
            All from this chat
          </button>
          <button className="btn btn-plain" onClick={() => setSelected(new Set())} tabIndex={selected.size ? 0 : -1}>
            Clear
          </button>
        </div>
        <ModeNotice dryRun={!!state.summary.dryRun} hidden={!!state.summary.dropAuthor} />
        <Toast toast={state.summary.toast} onUndo={() => void undo()} error={error} onDismissError={() => setError(null)} />
      </main>
      {phone && groupsOpen && (
        <ClusterCards
          topics={topics}
          quick={[...suggestions.map((s) => topicById.get(s.topicId)).filter((t): t is Topic => !!t), ...recent]}
          buzz={buzz}
          onClose={() => setGroupsOpen(false)}
          onMoved={() => void loadItems()}
          onReview={(ids, label) => {
            setGroup({ ids: new Set(ids), label })
            setFilter('group')
            setChat(null)
            setGroupsOpen(false)
          }}
        />
      )}
      {phone && quickOpen && current && (
        // Swipe right: the likeliest topics as big buttons first, the full list one tap away.
        <>
          <div className="m-scrim" onClick={() => setQuickOpen(false)} />
          <div className="m-quick" role="dialog" aria-label="File in topic">
            <p className="m-quick-h">File in… <small>Suggested first</small></p>
            {/* Every topic, so the first swipe already offers them all; suggested and recent ones come first. */}
            <div className="m-quick-grid">
              {[...suggestions.map((s) => topicById.get(s.topicId)).filter((t): t is Topic => !!t), ...recent, ...topics.filter((t) => !t.closed)]
                .filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i)
                .map((t) => {
                  const hinted = suggestions.some((s) => s.topicId === t.id)
                  return (
                    <button key={t.id} className={hinted ? 'hinted' : ''} onClick={() => { buzz(); setQuickOpen(false); phoneDo(true, () => moveTo(t.id)) }}>
                      <i style={{ background: topicColor(t.iconColor) }} />
                      <span>{t.title}</span>
                      {hinted && <Icon name="sparkles" size={12} />}
                    </button>
                  )
                })}
            </div>
            <div className="m-quick-foot">
              <button className="btn" onClick={() => { setQuickOpen(false); setSheetOpen(true) }}>Search or new topic…</button>
              <button className="btn btn-plain" onClick={() => setQuickOpen(false)}>Cancel</button>
            </div>
          </div>
        </>
      )}
      {phone && current && (
        // One tap to file it: suggestions first, then recently used topics.
        <div className="m-chips" aria-label="Quick topics">
          {[...suggestions.map((s) => topicById.get(s.topicId)).filter((t): t is Topic => !!t), ...recent]
            .filter((t, i, all) => all.findIndex((x) => x.id === t.id) === i)
            .slice(0, 8)
            .map((t, i) => (
              <button key={t.id} className={i < suggestions.length ? 'sugg' : ''} onClick={() => phoneDo(true, () => moveTo(t.id))} disabled={!open_(current.status)}>
                <i style={{ background: topicColor(t.iconColor) }} />
                {t.title}
              </button>
            ))}
          <button className="more" onClick={() => setSheetOpen(true)}>
            More…
          </button>
        </div>
      )}
      {phone && (
        <nav className="m-bar" aria-label="Decide">
          <button className="m-move" onClick={() => setSheetOpen((v) => !v)} disabled={!current}>
            <Icon name="all" size={16} /> Topic
          </button>
          <button className="m-undo" onClick={rewind} disabled={!trailN} aria-label="Undo: bring the last card back">
            <Icon name="undo" size={16} /> Undo
          </button>
          <button onClick={() => phoneDo(true, keep)} disabled={!current}>
            <Icon name="keep" size={16} /> Keep
          </button>
          <button onClick={() => phoneDo(false, skip)} disabled={!current}>
            <Icon name="skip" size={16} /> Skip
          </button>
          <button onClick={toggleBookmark} disabled={!current} aria-pressed={!!current?.bookmarked}>
            <Icon name="bookmark" size={16} /> {current?.bookmarked ? 'Saved' : 'Mark'}
          </button>
          <button className="m-del" onClick={() => phoneDo(true, remove)} disabled={!current}>
            <Icon name="trash" size={16} /> Delete
          </button>
        </nav>
      )}
      <Inspector
        ref={searchRef}
        topics={topics}
        hotkeys={hotkeys}
        onPinKey={pinKey}
        suggestions={suggestions}
        disabled={!current || (!selected.size && current.status !== 'pending' && current.status !== 'failed')}
        targetCount={selected.size || (current ? 1 : 0)}
        onMove={(id) => { moveTo(id); setSheetOpen(false) }}
        onCreate={(...a) => { createAndMove(...a); setSheetOpen(false) }}
        groqFor={current ? current.ids[0]! : null}
        onKeep={keep}
        onSkip={skip}
        onDelete={remove}
        onBookmark={toggleBookmark}
        note={note}
        onNote={setNote}
        noteRef={noteRef}
        resource={{
          available: !!state.groq,
          on: resourceOn,
          busy: resourceBusy,
          error: resourceError,
          image: pastedImage,
          canWrite: !!current,
          onToggle: () => {
            localStorage.setItem('sorter-resource', resourceOn ? '0' : '1')
            setResourceOn(!resourceOn)
            setResourceError(null)
          },
          onWrite: writeResource,
          onImage: setPastedImage,
        }}
        bookmarked={(() => { const t = selected.size ? view.filter((u) => selected.has(u.key)) : current ? [current] : []; return t.length > 0 && t.every((u) => u.bookmarked) })()}
      />
      {quickUnit && (
        <QuickLook
          unit={quickUnit}
          startIndex={quickLook!.index ?? 0}
          from={quickLook!.from}
          chat={chatByPeer.get(quickUnit.peer) ?? null}
          onClose={() => setQuickLook(null)}
        />
      )}
      {tourOpen && <Tour onClose={() => setTourOpen(false)} />}
    </div>
  )
}

/** A short notice whenever Dry run or Sender changes, from any device or window. Silent on first load. */
function ModeNotice({ dryRun, hidden }: { dryRun: boolean; hidden: boolean }) {
  const last = useRef<{ dryRun: boolean; hidden: boolean } | null>(null)
  const [note, setNote] = useState<{ text: string; color: string; at: number } | null>(null)
  useEffect(() => {
    const prev = last.current
    last.current = { dryRun, hidden }
    if (!prev) return
    if (prev.dryRun !== dryRun)
      setNote(dryRun
        ? { text: 'Dry run on: nothing will leave Saved.', color: 'var(--cooldown)', at: Date.now() }
        : { text: 'Live: checked moves now leave Saved.', color: 'var(--verified)', at: Date.now() })
    else if (prev.hidden !== hidden)
      setNote(hidden
        ? { text: 'Sender hidden: copies look sent by you.', color: 'var(--label-3)', at: Date.now() }
        : { text: 'Sender shown: copies keep “Forwarded from”.', color: 'var(--verified)', at: Date.now() })
  }, [dryRun, hidden])
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!note) return
    setShown(true)
    const t = setTimeout(() => setShown(false), 2800)
    return () => clearTimeout(t)
  }, [note])
  return (
    <div className={`notice-toast ${shown ? 'shown' : ''}`} role="status" aria-live="polite">
      {note && <><span className="dot" style={{ background: note.color }} />{note.text}</>}
    </div>
  )
}
