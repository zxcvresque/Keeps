// Moving a message: a copy of it arcs from where it sits into its topic's glass folder, trailed by
// two fading ghosts, and the folder takes it in. Purely visual; the move itself is already queued.
import { reducedMotion } from './motion.ts'

const MAX_FLYERS = 6

function center(r: DOMRect) {
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
}

/** Where a topic's folder is on screen, or the topic search field when the topic isn't listed. */
function targetFor(topicId: number): { el: Element | null; rect: DOMRect } | null {
  const mark = document.querySelector(`[data-topic-id="${topicId}"] .gf`)
  if (mark) return { el: mark, rect: mark.getBoundingClientRect() }
  const search = document.querySelector('.topic-search')
  return search ? { el: null, rect: search.getBoundingClientRect() } : null
}

function receive(el: Element | null) {
  if (!el) return
  el.classList.remove('receiving')
  void (el as HTMLElement).offsetWidth
  el.classList.add('receiving')
  setTimeout(() => el.classList.remove('receiving'), 520)
}

/**
 * Fly `sources` (each: what to draw, and where it starts) into the folder of `topicId`.
 * The visual is a clone of the message's filmstrip thumbnail, which already draws every kind.
 */
export function flyToTopic(sources: { face: Element; from: DOMRect }[], topicId: number): void {
  const target = targetFor(topicId)
  if (!target || !sources.length) return
  if (reducedMotion()) return receive(target.el)

  const to = center(target.rect)
  const endSize = Math.max(14, Math.min(target.rect.width, target.rect.height))
  let landed = false
  sources.slice(0, MAX_FLYERS).forEach(({ face, from }, n) => {
    const a = center(from)
    const startSize = Math.min(from.width, from.height, 220)
    const dx = to.x - a.x
    const dy = to.y - a.y
    const len = Math.hypot(dx, dy)
    // Quadratic arc, bowed up and a little sideways so several flights don't overlap.
    const c = { x: (a.x + to.x) / 2 - dy * 0.15, y: (a.y + to.y) / 2 - len * 0.3 - n * 6 }
    const frames: Keyframe[] = []
    for (let k = 0; k <= 16; k++) {
      const u = k / 16
      const x = (1 - u) ** 2 * a.x + 2 * (1 - u) * u * c.x + u * u * to.x
      const y = (1 - u) ** 2 * a.y + 2 * (1 - u) * u * c.y + u * u * to.y
      const size = startSize + (endSize - startSize) * u
      const s = size / 64
      frames.push({ transform: `translate(${x - 32}px, ${y - 32}px) scale(${s.toFixed(3)}) rotate(${(-8 * (1 - u)).toFixed(1)}deg)`, opacity: u > 0.9 ? 1 - (u - 0.9) * 8 : 1 })
    }
    const ghosts: [number, number][] = [
      [1, 0],
      [0.35, 50],
      [0.15, 100],
    ]
    for (const [opacity, delay] of ghosts) {
      const el = face.cloneNode(true) as HTMLElement
      el.removeAttribute('data-thumb')
      el.removeAttribute('aria-selected')
      el.removeAttribute('aria-current')
      el.className = `${el.className.replace(/\b(current|selected|sorted)\b/g, '')} flyer`
      el.style.opacity = String(opacity)
      document.body.append(el)
      const anim = el.animate(
        frames.map((f) => ({ ...f, opacity: Number(f.opacity) * opacity })),
        { duration: 620, delay: delay + n * 55, easing: 'cubic-bezier(.45,.05,.25,1)', fill: 'both' },
      )
      anim.onfinish = () => {
        el.remove()
        if (opacity === 1 && !landed) {
          landed = true
          receive(target.el)
        }
      }
    }
  })
}
