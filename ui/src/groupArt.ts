/**
 * Preset photos for the group Keeps creates: soft isometric art of Keeps' own motifs (the inbox tray, a
 * topic folder, a paper plane, the sorting box, the bookmark) in mint, lime and white with a sun-yellow accent.
 * Each is a 512×512 SVG, kept inside the circle Telegram crops to, and turned into a PNG only when the group is created.
 */

// ------------------------------------------------------------------ soft isometric art
// Gradient-sliced rounded sides, thin soft-ink lines, a blurred floor shadow, on a soft ground.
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
function compose(draw: (c: Ctx) => void, bg: string, accents: string, fit = 300): string {
  const m = new Ctx(0, 0, 1); draw(m)
  const w = m.bb.x1 - m.bb.x0, h = m.bb.y1 - m.bb.y0
  const k = Math.min(fit / Math.max(w, h), 2 * 212 / Math.hypot(w, h))
  const c = new Ctx(256 - (m.bb.x0 + w / 2) * k, 262 - (m.bb.y0 + h / 2) * k, k); draw(c)
  const defs = `<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="9"/></filter>` +
    `<filter id="glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="9"/></filter>` +
    `<radialGradient id="orb" cx="38%" cy="34%" r="70%"><stop offset="0" stop-color="#fffbe0"/><stop offset="0.45" stop-color="${C.sun}"/><stop offset="1" stop-color="#f5b81e"/></radialGradient>` +
    `<radialGradient id="halo" cx="50%" cy="46%" r="50%"><stop offset="0" stop-color="#fff" stop-opacity="0.85"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>` + c.defs.join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" stroke-linejoin="round"><defs>${defs}</defs>` +
    `<rect width="512" height="512" fill="${bg}"/><circle cx="256" cy="250" r="230" fill="url(#halo)"/>${c.out.join('')}${accents}</svg>`
}

// ------------------------------------------------------------------ presets
function inboxTray(): string {
  return compose((c) => {
    shadow(c, rect(-104, -124, 150, 84, 30))
    const zt = 58
    extrude(c, 'z', rect(-120, -96, 120, 96, 26), 0, zt, C.white, C.mintD, C.mint)
    const hole = rect(-102, -78, 102, 78, 14)
    const holePts = hole.map((q) => c.P(q[0], q[1], zt))
    c.defs.push(`<clipPath id="hole"><path d="${d(holePts)}"/></clipPath>`)
    c.add(`<g clip-path="url(#hole)"><path d="${d(holePts)}" fill="${C.l3}"/>`)
    face(c, 'z', zt - 40, hole, `fill="${C.l2}"`)
    c.add(`</g><path d="${d(holePts)}" fill="none" ${stroke()}/>`)
    // cards standing in the tray: each shows above the rim and through the opening
    const card = (y: number, x0: number, x1: number, top: number, fill: string, lines: string | null, id: string) => {
      const above = [[x0, zt], [x1, zt], [x1, top], [x0, top]].map((q) => c.P(q[0]!, y, q[1]!))
      c.defs.push(`<clipPath id="${id}"><path d="${d(holePts)}"/><path d="${d(above)}"/></clipPath>`)
      c.add(`<g clip-path="url(#${id})">`)
      face(c, 'y', y, rect(x0, zt - 40, x1, top, 9), `fill="${fill}" ${stroke()}`)
      if (lines) for (const [lz, dx] of [[top - 24, 22], [top - 42, 48], [top - 60, 34]] as const) line(c, 'y', y, [[x0 + 18, lz], [x1 - dx, lz]], `stroke="${lines}" stroke-width="${n1(7 * c.k)}"`)
      c.add('</g>')
    }
    card(-46, -70, 40, zt + 92, C.lime, null, 'ca')
    card(-12, -50, 66, zt + 80, C.white, C.mint, 'cb')
    card(24, -84, 10, zt + 56, C.sun, null, 'cc')
  }, '#eef7ee', sparkle(132, 140, 22) + sparkle(392, 150, 13, '#fff') + ring(388, 352, 6))
}

function topicFolder(): string {
  return compose((c) => {
    shadow(c, rect(-86, -50, 140, 30, 24))
    const back = roundPoly([[-110, 0], [110, 0], [110, 196], [-18, 196], [-34, 222], [-110, 222]], [4, 4, 14, 8, 8, 14])
    extrude(c, 'y', back, -24, -12, C.mintD, '#3aa868', C.lime)
    extrude(c, 'y', rect(-94, 0, 84, 210, 8), -11, -9, C.white, C.l3, C.white)
    extrude(c, 'y', rect(-74, 0, 96, 194, 8), -8, -6, C.white, C.l3, C.white)
    line(c, 'y', -6, [[-52, 176], [40, 176]], `stroke="${C.mint}" stroke-width="${n1(8 * c.k)}"`)
    extrude(c, 'y', roundPoly([[-110, 0], [110, 0], [110, 166], [-110, 166]], [4, 4, 18, 18]), -5, 8, C.mint, C.mintD, C.lime)
    face(c, 'y', 8.3, rect(-84, 112, -14, 140, 10), `fill="${C.sun}" ${stroke()}`)
  }, '#e9f6ee', sparkle(386, 138, 22) + sparkle(100, 222, 13, '#fff') + ring(404, 330, 6))
}

function paperPlane(): string {
  return compose((c) => {
    const z = 96
    const N: [number, number, number] = [0, -170, z + 10], T: [number, number, number] = [0, 80, z]
    const WL: [number, number, number] = [-118, 96, z + 26], WR: [number, number, number] = [118, 96, z + 26]
    const Kl: [number, number, number] = [0, 60, z - 56]
    shadow(c, [[10, -120], [-70, 84], [10, 70], [90, 84]])
    const P = (q: number[]) => c.P(q[0]!, q[1]!, q[2]!)
    // dashed trail behind the tail
    const t0 = P([0, 150, z - 6]), t1 = P([0, 260, z - 40])
    c.add(`<path d="M${n1(t0[0])} ${n1(t0[1])}Q${n1(t1[0] + 40)} ${n1(t1[1] - 10)} ${n1(t1[0] - 10)} ${n1(t1[1] + 30)}" fill="none" stroke="${C.mintD}" stroke-width="${n1(5 * c.k)}" stroke-linecap="round" stroke-dasharray="1 ${n1(16 * c.k)}"/>`)
    c.defs.push(`<linearGradient id="wl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="${C.l1}"/></linearGradient>`)
    c.defs.push(`<linearGradient id="wr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.l1}"/><stop offset="1" stop-color="${C.l3}"/></linearGradient>`)
    c.defs.push(`<linearGradient id="kl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.mint}"/><stop offset="1" stop-color="${C.mintD}"/></linearGradient>`)
    const tri = (q: number[][], fill: string) => c.add(`<path d="${d(q.map(P))}" fill="${fill}" ${stroke()}/>`)
    tri([N, WL, T], 'url(#wl)')
    tri([N, T, Kl], 'url(#kl)')
    tri([N, T, WR], 'url(#wr)')
  }, '#edf6f1', sparkle(286, 96, 22) + sparkle(96, 262, 13, '#fff') + ring(420, 332, 6), 320)
}

function sortBox(): string {
  return compose((c) => {
    shadow(c, rect(-70, -116, 118, 70, 34))
    extrude(c, 'z', rect(-90, -90, 90, 90, 28), 0, 128, C.white, C.l3, C.l1)
    extrude(c, 'z', rect(-95, -95, 95, 95, 30), 128, 162, C.mintT, C.mintD, C.mint)
    const op = rect(-56, 20, 56, 106, 16)
    const opPts = op.map((q) => c.P(q[0], 90, q[1]))
    c.defs.push(`<clipPath id="op"><path d="${d(opPts)}"/></clipPath>`)
    c.add(`<g clip-path="url(#op)"><path d="${d(opPts)}" fill="${C.deep}"/>`)
    face(c, 'z', 20, [[-56, 90], [56, 90], [56, 20], [-56, 20]], `fill="#33473b"`)
    face(c, 'x', -56, [[90, 20], [90, 106], [20, 106], [20, 20]], `fill="#2c3d33"`)
    orb(c, c.P(0, 58, 50), 27 * c.k)
    c.add(`</g><path d="${d(opPts)}" fill="none" ${stroke()}/>`)
    face(c, 'z', 162.3, [[64, 16], [95, 16], [95, 54], [64, 54]], `fill="${C.mint}" ${stroke()}`)
    face(c, 'x', 95.3, [[16, 162], [54, 162], [54, 64], [35, 80], [16, 64]], `fill="${C.mint}" ${stroke()}`)
    for (const y of [-56, -40, -24]) face(c, 'x', 90.2, rect(y - 4.5, 22, y + 4.5, 31, 4.5, 4), `fill="${C.l3}" ${stroke(1.2)}`)
  }, '#f3f6ec', sparkle(112, 128, 22) + sparkle(396, 150, 13, '#fff') + ring(424, 262, 6))
}

function bookmark(): string {
  return compose((c) => {
    shadow(c, rect(-52, -76, 112, 26, 26))
    const prof = roundPoly([[-80, 0], [0, 72], [80, 0], [80, 250], [-80, 250]], [5, 10, 5, 26, 26])
    extrude(c, 'y', prof, -46, 46, C.mint, C.l2, C.white)
    const chk: Pt[] = [[-42, 156], [-14, 124], [44, 190]]
    line(c, 'y', 46, chk, `stroke="${LINE}" stroke-width="${n1(17 * c.k)}"`)
    line(c, 'y', 46, chk, `stroke="#fff" stroke-width="${n1(13 * c.k)}"`)
  }, '#eef7ee', sparkle(362, 124, 22) + sparkle(106, 214, 13, '#fff') + ring(380, 300, 6), 310)
}

export const PRESETS: { id: string; name: string; svg: string }[] = [
  { id: 'tray', name: 'Inbox tray', svg: inboxTray() },
  { id: 'topic', name: 'Topic folder', svg: topicFolder() },
  { id: 'plane', name: 'Paper plane', svg: paperPlane() },
  { id: 'box', name: 'Sorting box', svg: sortBox() },
  { id: 'bookmark', name: 'Bookmark', svg: bookmark() },
]

export const svgUrl = (s: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`

/** Draws an image (a preset's SVG or a chosen file) into a 512×512 square, cropped to fill, as a data URL. */
export async function squareImage(src: string, type: 'image/png' | 'image/jpeg' = 'image/png'): Promise<string> {
  const img = new Image()
  img.src = src
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 512
  const g = canvas.getContext('2d')!
  // Presets are square SVGs: draw them whole. (An SVG without a size reports a default 300×150, which
  // used to crop a corner.) Photos are cropped to their centre square.
  if (src.startsWith('data:image/svg')) g.drawImage(img, 0, 0, 512, 512)
  else {
    const s = Math.min(img.naturalWidth || 512, img.naturalHeight || 512)
    g.drawImage(img, ((img.naturalWidth || 512) - s) / 2, ((img.naturalHeight || 512) - s) / 2, s, s, 0, 0, 512, 512)
  }
  return canvas.toDataURL(type, 0.9)
}
