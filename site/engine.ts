const LINE = '#2b3a32'
const SW = 1.8
const C = { white: '#ffffff', l1: '#eef2f0', l2: '#e3e9e6', l3: '#cdd6d1', mint: '#7fe3a6', mintD: '#4cc97f', mintT: '#b4f2cc', lime: '#c6f7a1', sun: '#ffd84a', deep: '#24342b' }
type Pt = [number, number]
type Axis = 'x' | 'y' | 'z'
const K = 0.8660254
const n1 = (n: number) => n.toFixed(1)
const d = (p: Pt[]) => 'M' + p.map((q) => n1(q[0]) + ' ' + n1(q[1])).join('L') + 'Z'
const dOpen = (p: Pt[]) => 'M' + p.map((q) => n1(q[0]) + ' ' + n1(q[1])).join('L')

function mix(a: string, b: string, t: number): string {
  const A = parseInt(a.slice(1), 16), B = parseInt(b.slice(1), 16)
  return '#' + [16, 8, 0].map((s) => { const x = (A >> s) & 255, y = (B >> s) & 255; return Math.round(x + (y - x) * t).toString(16).padStart(2, '0') }).join('')
}

class Ctx {
  out: string[] = []
  defs: string[] = []
  track = true
  bb = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  constructor(public ox: number, public oy: number, public k: number) {}
  P = (x: number, y: number, z: number): Pt => {
    const p: Pt = [this.ox + (x - y) * K * this.k, this.oy + ((x + y) * 0.5 - z) * this.k]
    if (this.track) {
      this.bb.x0 = Math.min(this.bb.x0, p[0]); this.bb.x1 = Math.max(this.bb.x1, p[0])
      this.bb.y0 = Math.min(this.bb.y0, p[1]); this.bb.y1 = Math.max(this.bb.y1, p[1])
    }
    return p
  }
  map(axis: Axis) {
    return axis === 'z' ? (u: number, v: number, w: number) => this.P(u, v, w)
      : axis === 'y' ? (u: number, v: number, w: number) => this.P(u, w, v)
        : (u: number, v: number, w: number) => this.P(w, u, v)
  }
  add(s: string) { this.out.push(s) }
}

// ---- 2D profiles
function dedup(p: Pt[]): Pt[] {
  const o: Pt[] = []
  for (const q of p) { const l = o[o.length - 1]; if (!l || Math.hypot(q[0] - l[0], q[1] - l[1]) > 0.01) o.push(q) }
  if (o.length > 1 && Math.hypot(o[0]![0] - o[o.length - 1]![0], o[0]![1] - o[o.length - 1]![1]) < 0.01) o.pop()
  return o
}
/** Rounds each corner of a polygon with a quadratic curve. */
function roundPoly(p: Pt[], radii: number | number[], n = 8): Pt[] {
  const out: Pt[] = []
  p.forEach((q, i) => {
    const a = p[(i - 1 + p.length) % p.length]!, b = p[(i + 1) % p.length]!
    const r = Array.isArray(radii) ? radii[i]! : radii
    if (!r) { out.push(q); return }
    const da = Math.hypot(a[0] - q[0], a[1] - q[1]), db = Math.hypot(b[0] - q[0], b[1] - q[1])
    const ra = Math.min(r, da / 2), rb = Math.min(r, db / 2)
    const p1: Pt = [q[0] + (a[0] - q[0]) / da * ra, q[1] + (a[1] - q[1]) / da * ra]
    const p2: Pt = [q[0] + (b[0] - q[0]) / db * rb, q[1] + (b[1] - q[1]) / db * rb]
    for (let j = 0; j <= n; j++) {
      const t = j / n, u = 1 - t
      out.push([u * u * p1[0] + 2 * u * t * q[0] + t * t * p2[0], u * u * p1[1] + 2 * u * t * q[1] + t * t * p2[1]])
    }
  })
  return dedup(out)
}
const area = (p: Pt[]) => p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]!; return s + q[0] * r[1] - r[0] * q[1] }, 0) / 2
const rect = (u0: number, v0: number, u1: number, v1: number, r: number, n = 8) => roundPoly([[u0, v0], [u1, v0], [u1, v1], [u0, v1]], r, n)

/** Extrudes a profile along an axis from a0 to a1 (the visible cap). su colours faces facing +u, sv faces facing +v. */
function extrude(c: Ctx, axis: Axis, prof: Pt[], a0: number, a1: number, cap: string, su: string, sv: string) {
  const map = c.map(axis)
  let pr = dedup(prof); if (area(pr) < 0) pr = pr.slice().reverse()
  const quads: { p: Pt[]; col: string }[] = []
  pr.forEach((a, i) => {
    const b = pr[(i + 1) % pr.length]!
    const du = b[0] - a[0], dv = b[1] - a[1], len = Math.hypot(du, dv)
    const nu = dv / len, nv = -du / len
    if (nu + nv <= 0.02) return
    const ang = Math.atan2(nv, nu) * 180 / Math.PI
    let col = mix(su, sv, Math.max(0, Math.min(1, ang / 90)))
    if (ang < 0) col = mix(su, LINE, Math.min(0.18, -ang / 90 * 0.25))
    if (ang > 90) col = mix(sv, LINE, Math.min(0.18, (ang - 90) / 90 * 0.25))
    quads.push({ p: [map(a[0], a[1], a0), map(b[0], b[1], a0), map(b[0], b[1], a1), map(a[0], a[1], a1)], col })
  })
  const capPts = pr.map((q) => map(q[0], q[1], a1))
  const all = quads.map((q) => d(q.p)).join('') + d(capPts)
  c.add(`<path d="${all}" fill="${LINE}" stroke="${LINE}" stroke-width="${SW * 2}" stroke-linejoin="round"/>`)
  if (quads.length) c.add(`<path d="${quads.map((q) => d(q.p)).join('')}" fill="${mix(su, sv, 0.5)}"/>`)
  for (const q of quads) c.add(`<path d="${d(q.p)}" fill="${q.col}" stroke="${q.col}" stroke-width="1.2" stroke-linejoin="round"/>`)
  c.add(`<path d="${d(capPts)}" fill="${cap}" stroke="${LINE}" stroke-width="${SW}" stroke-linejoin="round"/>`)
  return capPts
}
const stroke = (w = SW) => `stroke="${LINE}" stroke-width="${w}"`
function face(c: Ctx, axis: Axis, w: number, p: Pt[], attrs: string): Pt[] {
  const m = c.map(axis); const s = p.map((q) => m(q[0], q[1], w))
  c.add(`<path d="${d(s)}" ${attrs} stroke-linejoin="round"/>`)
  return s
}
function line(c: Ctx, axis: Axis, w: number, p: Pt[], attrs: string) {
  const m = c.map(axis)
  c.add(`<path d="${dOpen(p.map((q) => m(q[0], q[1], w)))}" fill="none" stroke-linecap="round" stroke-linejoin="round" ${attrs}/>`)
}
/** A soft blurred floor shadow, cast a little to the right. */
function shadow(c: Ctx, p: Pt[]) {
  c.add(`<path d="${d(p.map((q) => c.P(q[0], q[1], 0)))}" fill="#1d3a2a" opacity="0.2" filter="url(#soft)"/>`)
}
function orb(c: Ctx, at: Pt, r: number) {
  c.add(`<circle cx="${n1(at[0])}" cy="${n1(at[1])}" r="${n1(r * 2.1)}" fill="${C.sun}" opacity="0.7" filter="url(#glow)"/>`)
  c.add(`<circle cx="${n1(at[0])}" cy="${n1(at[1])}" r="${n1(r)}" fill="url(#orb)" ${stroke()}/>`)
}
const sparkle = (x: number, y: number, s: number, fill: string = C.sun) =>
  `<path d="M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z" fill="${fill}" ${stroke()}/>`
const ring = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" ${stroke()}/>`

/** Lays the art out twice: once to measure, then scaled and centred so it sits well inside the crop circle. */
export { Ctx, extrude, face, line, roundPoly, rect, shadow, orb, sparkle, ring, C, d, n1, LINE, SW, mix, stroke }; export type { Pt }
