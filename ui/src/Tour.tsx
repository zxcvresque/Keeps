import { useEffect, useLayoutEffect, useState } from 'react'
import { Icon, type IconName } from './icons.tsx'

interface Step {
  selector: string
  icon: IconName
  title: string
  body: string
  swipes?: boolean
}

const STEPS: Step[] = [
  {
    selector: '[data-tour="sidebar"]',
    icon: 'sidebar',
    title: 'Library, and what you’ve decided',
    body: 'Filter by kind, or jump into one saved chat. Sorted, Bookmarked and Review sit below, each in its own tint — they hold what you’ve already acted on.',
  },
  {
    selector: '[data-tour="stage"]',
    icon: 'notes',
    title: 'One message at a time',
    body: 'The stage shows where a message is from and what it is. Arrow keys or J/K move to the next one; Space opens Quick Look.',
  },
  {
    selector: '[data-tour="filmstrip"]',
    icon: 'album',
    title: 'Glance ahead or behind',
    body: 'Drag the filmstrip, or scroll over it, to see what’s coming. Shift-click or ⌘-click to select a range, or hold B to bookmark a message so it’s pinned once it moves.',
  },
  {
    selector: '[data-tour="inspector"]',
    icon: 'search',
    title: 'Move it to a topic',
    body: 'Search or create a topic, or press 1–9 for a recent one. Leave a note here first and it’s sent as a reply once the move is verified.',
  },
  {
    selector: '[data-tour="activity"]',
    icon: 'poll',
    title: 'Progress, always visible',
    body: 'This bar never hides: queued, verified and kept messages, and any cooldown Telegram asks for. Click it for the full breakdown and the dry-run switch.',
  },
  {
    selector: '[data-tour="modes"]',
    icon: 'check',
    title: 'Dry run and Sender',
    body: 'Dry run on: copies are made and checked, but nothing leaves Saved. Turn it off (Live) to let checked moves leave Saved. Sender shown: copies keep “Forwarded from” the original chat; hidden: they look sent by you. Tap either to change it.',
  },
  {
    selector: '[data-tour="settings"]',
    icon: 'gear',
    title: 'Mac blue, for focus',
    body: 'In here Keeps uses Mac blue, so your messages stay the most colourful thing on screen. Prefer the green from sign-in? Choose Accent → Green in Settings.',
  },
]

/** On phones the tour teaches touch: swipes, the quick-topic chips, the bottom bar and the menu. */
const PHONE_STEPS: Step[] = [
  {
    selector: '[data-tour="stage"]',
    icon: 'notes',
    title: 'Swipe to decide',
    body: 'One message at a time. Swipe it right to file it in a topic, left to delete it, or down to leave it for later.',
    swipes: true,
  },
  {
    selector: '.m-chips',
    icon: 'all',
    title: 'One tap to file',
    body: 'Suggested topics come first, then the ones you used last. Tap one and the message moves there. More… lists every topic or makes a new one.',
  },
  {
    selector: '.m-bar',
    icon: 'keep',
    title: 'Or use the buttons',
    body: 'Keep leaves it in Saved, Skip comes back to it later, Mark bookmarks it. Nothing leaves Saved until its copy is checked.',
  },
  {
    selector: '[data-tour="menu"]',
    icon: 'sidebar',
    title: 'Your library',
    body: 'Open the menu for your chats, Groups of similar messages, and what you’ve already sorted, bookmarked or kept.',
  },
  {
    selector: '[data-tour="modes"]',
    icon: 'check',
    title: 'Dry run and Sender',
    body: 'Dry run on: copies are made and checked, but nothing leaves Saved. Turn it off (Live) to let checked moves leave Saved. Sender shown: copies keep “Forwarded from” the original chat; hidden: they look sent by you. Tap either to change it.',
  },
  {
    selector: '[data-tour="settings"]',
    icon: 'gear',
    title: 'Mac blue, for focus',
    body: 'Keeps uses Mac blue here so your messages stay the most colourful thing on screen. Prefer the green from sign-in? Settings → Accent → Green.',
  },
]

/** A spotlight ring around the target, dimming the rest of the window via an oversized shadow. */
function Spotlight({ rect }: { rect: DOMRect }) {
  const pad = 8
  // Kept 4px inside the window, so on a phone (where the target spans the width) both sides of the ring show.
  const left = Math.max(4, rect.left - pad)
  const right = Math.min(window.innerWidth - 4, rect.right + pad)
  const top = Math.max(4, rect.top - pad)
  const bottom = Math.min(window.innerHeight - 4, rect.bottom + pad)
  return <div className="tour-ring" style={{ top, left, width: right - left, height: bottom - top }} />
}

export function Tour({ onClose }: { onClose(): void }) {
  const [phone] = useState(() => matchMedia('(max-width: 760px)').matches)
  const steps = phone ? PHONE_STEPS : STEPS
  const [i, setI] = useState(0)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const step = steps[i]!

  useLayoutEffect(() => {
    const measure = () => {
      const el = document.querySelector(step.selector)
      const r = el?.getBoundingClientRect()
      setRect(r && r.width && r.height ? r : null)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [step.selector])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight' || e.key === 'Enter') next()
      else if (e.key === 'ArrowLeft') back()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i])

  const next = () => (i < steps.length - 1 ? setI(i + 1) : onClose())
  const back = () => i > 0 && setI(i - 1)

  // Card placement: beside the target when it spans most of the window's height (the sidebar,
  // the inspector), otherwise below it when there's room, else above. Always clamped on screen.
  // caretSide names the card edge the little pointer sits on, aimed back at the target.
  const cardW = 320
  const gap = 16
  let cardTop: number | undefined
  let cardBottom: number | undefined
  let cardLeft = 24
  let caretSide: 'top' | 'bottom' | 'left' | 'right' = 'top'
  if (rect && !phone) {
    const vh = window.innerHeight
    const vw = window.innerWidth
    const tall = rect.height > vh * 0.55
    if (tall) {
      const roomRight = vw - rect.right - gap - cardW
      const onRight = roomRight > 16
      cardLeft = onRight ? rect.right + gap : Math.max(16, rect.left - gap - cardW)
      cardTop = Math.min(Math.max(rect.top, 16), vh - 260)
      caretSide = onRight ? 'left' : 'right'
    } else {
      const below = rect.bottom + gap
      const onBelow = below + 200 < vh
      if (onBelow) cardTop = below
      else cardBottom = vh - rect.top + gap
      cardLeft = Math.min(Math.max(rect.left, 16), vw - cardW - 16)
      caretSide = onBelow ? 'top' : 'bottom'
    }
  }

  return (
    <div className="tour-layer" role="dialog" aria-label="Guided tour" aria-modal="true">
      {rect && <Spotlight rect={rect} />}
      <div
        className={`tour-card ${phone ? 'tour-sheet' : ''}`}
        // Phones: a sheet across the bottom, or across the top when the target sits low (the chips, the bottom bar).
        style={phone ? (rect && rect.top > window.innerHeight / 2 ? { top: 12 } : { bottom: 12 }) : { left: cardLeft, top: cardTop, bottom: cardBottom, width: cardW }}
        key={phone ? i : undefined}
      >
        {rect && !phone && <span className={`tour-caret tour-caret-${caretSide}`} aria-hidden="true" />}
        <div className="tour-head">
          <span className="tour-step-icon">
            <Icon name={step.icon} size={16} />
          </span>
          <div className="tour-dots">
            {steps.map((_, k) => (
              <span key={k} className={`tour-dot ${k === i ? 'on' : ''}`} />
            ))}
          </div>
        </div>
        <h2>{step.title}</h2>
        <p>{step.body}</p>
        {step.swipes && (
          <div className="tour-swipes" aria-hidden="true">
            <span className="sw-file">File →</span>
            <span className="sw-del">← Delete</span>
            <span className="sw-later">Later ↓</span>
          </div>
        )}
        <div className="tour-actions">
          <button className="btn btn-plain" onClick={onClose}>
            Skip tour
          </button>
          <div className="tour-nav">
            {i > 0 && (
              <button className="tool-btn" onClick={back} aria-label="Previous">
                <Icon name="chevron" size={14} style={{ transform: 'rotate(180deg)' }} />
              </button>
            )}
            <button className="btn btn-default" onClick={next}>
              {i < steps.length - 1 ? 'Next' : 'Done'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
