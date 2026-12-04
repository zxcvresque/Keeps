import { useEffect, useRef } from 'react'
import { reducedMotion } from './motion.ts'

/** Tile colors by kind of message, roughly the mix a Saved Messages pile has (text and links lead). */
const MIX: [string, number][] = [
  ['#5b8cff', 0.34], // text
  ['#2aabee', 0.24], // links
  ['#f5a524', 0.13], // files
  ['#34c759', 0.11], // photos
  ['#ff5c8a', 0.07], // videos
  ['#a78bfa', 0.06], // music and voice
  ['#9aa0a6', 0.05], // stickers and the rest
]
const N = 240

interface Tile { x: number; y: number; z: number; color: string; rot: number; order: number }

function build(): Tile[] {
  const golden = Math.PI * (3 - Math.sqrt(5))
  let seed = 11
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const colors: string[] = []
  for (const [c, f] of MIX) for (let i = 0; i < Math.round(f * N); i++) colors.push(c)
  while (colors.length < N) colors.push(MIX[0]![0])
  colors.sort(() => rnd() - 0.5)
  return Array.from({ length: N }, (_, i) => {
    const y = 1 - (i / (N - 1)) * 2
    const r = Math.sqrt(1 - y * y)
    const th = golden * i
    return { x: Math.cos(th) * r, y, z: Math.sin(th) * r, color: colors[i]!, rot: (rnd() - 0.5) * 0.5, order: rnd() }
  })
}

/**
 * The landing page's sphere of saved messages, drawn on a canvas. `fill` (0–1) is how much of the
 * pile is there: it fills tile by tile while Keeps reads Saved, and empties as you sort. Tiles that
 * leave shrink away, so the sphere visibly thins; at 0 it is gone.
 */
export function Sphere({ fill, size = 160, label }: { fill: number; size?: number; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const target = useRef(fill)
  target.current = Math.max(0, Math.min(1, fill))
  useEffect(() => {
    const canvas = ref.current
    const g = canvas?.getContext('2d')
    if (!canvas || !g) return
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    canvas.width = size * dpr
    canvas.height = size * dpr
    const tiles = build()
    const shown = tiles.map(() => 0) // per-tile scale, eased toward 0 or 1
    const still = reducedMotion()
    let ang = 0.6
    let raf = 0
    let last = performance.now()
    const radius = size * 0.36
    const tile = Math.max(5, size * 0.055)
    const frame = (now: number) => {
      const dt = Math.min(64, now - last)
      last = now
      if (!still) ang += dt * 0.00022
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, size, size)
      const ay = ang, ax = -0.28 + Math.sin(ang * 0.6) * 0.12
      const cy = Math.cos(ay), sy = Math.sin(ay), cx = Math.cos(ax), sx = Math.sin(ax)
      const pts = tiles.map((t, i) => {
        // A tile is present when its random order falls under the fill level.
        const want = t.order < target.current ? 1 : 0
        shown[i] = still ? want : shown[i]! + (want - shown[i]!) * Math.min(1, dt / 160)
        const x1 = t.x * cy + t.z * sy
        const z1 = -t.x * sy + t.z * cy
        const y2 = t.y * cx - z1 * sx
        const z2 = t.y * sx + z1 * cx
        return { t, i, sx: x1 * radius, sy: y2 * radius, depth: (z2 + 1) / 2 }
      })
      pts.sort((a, b) => a.depth - b.depth)
      for (const p of pts) {
        const k = shown[p.i]!
        if (k < 0.02) continue
        const s = tile * (0.6 + 0.46 * p.depth) * k
        g.save()
        g.translate(size / 2 + p.sx, size / 2 + p.sy)
        g.rotate(p.t.rot)
        g.globalAlpha = (0.35 + 0.65 * p.depth) * Math.min(1, k * 1.4)
        g.fillStyle = p.t.color
        g.beginPath()
        g.roundRect(-s / 2, -s / 2, s, s, s * 0.22)
        g.fill()
        g.restore()
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [size])
  return <canvas ref={ref} className="sphere-canvas" style={{ width: size, height: size }} role="img" aria-label={label ?? `${Math.round(fill * 100)}% of the pile`} />
}
