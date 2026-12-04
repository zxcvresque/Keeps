// The site's hero scene: the Inbox tray with cards flying into topic folders and a paper plane.
// Same isometric engine and palette as the group photos (ui/src/groupArt.ts) and the README banner.
import { Ctx, extrude, face, line, roundPoly, rect, shadow, sparkle, ring, C, d, n1, stroke } from './engine.ts'
import type { Pt } from './engine.ts'

export function heroSvg(): string {
  const defs: string[] = []
  const parts: string[] = []
  const take = (c: Ctx) => {
    defs.push(...c.defs)
    parts.push(c.out.join(''))
  }

  function tray(ox: number, oy: number, k: number) {
    const c = new Ctx(ox, oy, k)
    shadow(c, rect(-104, -124, 150, 84, 30))
    const zt = 58
    extrude(c, 'z', rect(-120, -96, 120, 96, 26), 0, zt, C.white, C.mintD, C.mint)
    const hole = rect(-102, -78, 102, 78, 14)
    const holePts = hole.map((q) => c.P(q[0], q[1], zt))
    c.defs.push(`<clipPath id="hole"><path d="${d(holePts)}"/></clipPath>`)
    c.add(`<g clip-path="url(#hole)"><path d="${d(holePts)}" fill="${C.l3}"/>`)
    face(c, 'z', zt - 40, hole, `fill="${C.l2}"`)
    c.add(`</g><path d="${d(holePts)}" fill="none" ${stroke()}/>`)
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
    take(c)
  }

  function folder(ox: number, oy: number, k: number, front: [string, string, string], label: string) {
    const c = new Ctx(ox, oy, k)
    shadow(c, rect(-86, -50, 140, 30, 24))
    const back = roundPoly([[-110, 0], [110, 0], [110, 196], [-18, 196], [-34, 222], [-110, 222]], [4, 4, 14, 8, 8, 14])
    extrude(c, 'y', back, -24, -12, front[1], C.l3, C.l1)
    extrude(c, 'y', rect(-94, 0, 84, 210, 8), -11, -9, C.white, C.l3, C.white)
    extrude(c, 'y', rect(-74, 0, 96, 194, 8), -8, -6, C.white, C.l3, C.white)
    extrude(c, 'y', roundPoly([[-110, 0], [110, 0], [110, 166], [-110, 166]], [4, 4, 18, 18]), -5, 8, front[0], front[1], front[2])
    face(c, 'y', 8.3, rect(-84, 112, -14, 140, 10), `fill="${label}" ${stroke()}`)
    take(c)
  }

  function flyCard(ox: number, oy: number, k: number, fill: string, rot = 0) {
    const c = new Ctx(ox, oy, k)
    const r = (p: Pt[]): Pt[] => p.map(([x, y]) => [x * Math.cos(rot) - y * Math.sin(rot), x * Math.sin(rot) + y * Math.cos(rot)])
    extrude(c, 'z', r(rect(-60, -40, 60, 40, 10)), 0, 6, fill, C.l3, C.l1)
    const ink = fill === C.white ? C.mint : '#ffffff'
    line(c, 'z', 6, r([[-38, -18], [30, -18]]), `stroke="${ink}" stroke-width="${n1(7 * k)}"`)
    line(c, 'z', 6, r([[-38, 4], [10, 4]]), `stroke="${ink}" stroke-width="${n1(7 * k)}"`)
    take(c)
  }

  function plane(ox: number, oy: number, k: number) {
    const c = new Ctx(ox, oy, k)
    const N = [0, -170, 10], T = [0, 80, 0], WL = [-118, 96, 26], WR = [118, 96, 26], Kl = [0, 60, -56]
    const P = (q: number[]) => c.P(q[0]!, q[1]!, q[2]!)
    c.defs.push(`<linearGradient id="wl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="${C.l1}"/></linearGradient>`)
    c.defs.push(`<linearGradient id="wr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.l1}"/><stop offset="1" stop-color="${C.l3}"/></linearGradient>`)
    c.defs.push(`<linearGradient id="kl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.mint}"/><stop offset="1" stop-color="${C.mintD}"/></linearGradient>`)
    const tri = (q: number[][], fill: string) => c.add(`<path d="${d(q.map(P))}" fill="${fill}" ${stroke()}/>`)
    tri([N, WL, T], 'url(#wl)')
    tri([N, T, Kl], 'url(#kl)')
    tri([N, T, WR], 'url(#wr)')
    take(c)
  }

  plane(548, 88, 0.24)
  folder(1004, 166, 0.31, [C.lime, '#9fdc78', C.lime], C.white)
  folder(946, 206, 0.31, [C.white, C.l3, C.l1], C.mint)
  folder(888, 246, 0.31, [C.mint, C.mintD, C.lime], C.sun)
  tray(690, 240, 0.66)
  parts.push(`<path d="M760 96 C 810 30, 890 34, 916 128" fill="none" stroke="${C.mintD}" stroke-width="3" stroke-linecap="round" stroke-dasharray="0.5 9"/>`)
  flyCard(808, 62, 0.3, C.white, 0.2)
  flyCard(872, 72, 0.27, C.sun, -0.3)
  const accents = sparkle(570, 318, 12) + sparkle(846, 150, 8, '#fff') + sparkle(1040, 70, 11) + ring(1046, 296, 4) + ring(690, 34, 3.5) + ring(500, 200, 3.5)

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="470 10 600 350" stroke-linejoin="round"><defs>
<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="6"/></filter>
<filter id="glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="6"/></filter>
<radialGradient id="halo" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff" stop-opacity="0.9"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
${defs.join('')}</defs>
<ellipse cx="790" cy="190" rx="300" ry="170" fill="url(#halo)"/>${parts.join('')}${accents}</svg>`
}
