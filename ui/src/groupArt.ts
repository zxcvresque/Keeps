/**
 * Preset photos for the group Keeps creates: drawn from Keeps' own motifs (the tile sphere, topic folders,
 * the bookmark), in the topic colours. Each is a 512×512 SVG, kept inside the circle Telegram crops to,
 * and turned into a PNG only when the group is created.
 */

const C = ['#6fb9f0', '#ffd67e', '#cb86db', '#8eee98', '#ff93b2', '#fb6f5f', '#ff9f4a']

const svg = (body: string, bg: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="${bg}"/>${body}</svg>`

function sphere(): string {
  const n = 110
  const golden = Math.PI * (3 - Math.sqrt(5))
  const tiles = Array.from({ length: n }, (_, i) => {
    const y = 1 - (i / (n - 1)) * 2
    const r = Math.sqrt(1 - y * y)
    const x = Math.cos(golden * i) * r
    const z = Math.sin(golden * i) * r
    return { x, y, z, c: C[(i * 5) % C.length]! }
  }).sort((a, b) => a.z - b.z)
  const body = tiles
    .map((t) => {
      const s = 22 + 16 * ((t.z + 1) / 2)
      const cx = 256 + t.x * 150
      const cy = 256 + t.y * 150
      return `<rect x="${(cx - s / 2).toFixed(1)}" y="${(cy - s / 2).toFixed(1)}" width="${s.toFixed(1)}" height="${s.toFixed(1)}" rx="${(s * 0.26).toFixed(1)}" fill="${t.c}" stroke="#fff" stroke-width="2.5" opacity="${(0.45 + 0.55 * ((t.z + 1) / 2)).toFixed(2)}" transform="rotate(${(t.x * 14).toFixed(1)} ${cx.toFixed(1)} ${cy.toFixed(1)})"/>`
    })
    .join('')
  return svg(body, '#fafbf3')
}

function folder(x: number, y: number, c: string, rot: number): string {
  return `<g transform="rotate(${rot} ${x + 95} ${y + 70})">
    <path d="M${x} ${y + 18}a14 14 0 0 1 14-14h52l18 18h92a14 14 0 0 1 14 14v8H${x}z" fill="${c}" opacity=".75"/>
    <rect x="${x + 22}" y="${y + 6}" width="146" height="86" rx="8" fill="#fff"/>
    <rect x="${x + 36}" y="${y + 24}" width="80" height="8" rx="4" fill="${c}" opacity=".6"/>
    <rect x="${x + 36}" y="${y + 40}" width="110" height="8" rx="4" fill="#e3e9d3"/>
    <rect x="${x}" y="${y + 40}" width="190" height="104" rx="16" fill="${c}"/>
    <rect x="${x}" y="${y + 40}" width="190" height="104" rx="16" fill="url(#sheen)"/>
  </g>`
}

function folders(): string {
  const defs = `<defs><linearGradient id="sheen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`
  return svg(defs + folder(70, 150, '#cb86db', -12) + folder(250, 140, '#6fb9f0', 10) + folder(160, 215, '#ff9f4a', -2), '#d0ffb7')
}

function bookmark(): string {
  const bits = [
    [150, 120, '#ff93b2', 18], [338, 104, '#6fb9f0', -14], [120, 250, '#ffd67e', -20],
    [372, 236, '#cb86db', 22], [196, 82, '#8eee98', 8], [300, 70, '#fb6f5f', -6],
  ] as const
  const body =
    bits.map(([x, y, c, r]) => `<rect x="${x}" y="${y}" width="34" height="34" rx="9" fill="${c}" transform="rotate(${r} ${x + 17} ${y + 17})"/>`).join('') +
    `<path d="M186 150h140a14 14 0 0 1 14 14v226l-84-56-84 56V164a14 14 0 0 1 14-14z" fill="url(#mint)"/>
     <path d="M216 236l28 28 52-58" fill="none" stroke="#12301f" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/>`
  const defs = `<defs><linearGradient id="mint" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#93ff96"/><stop offset="1" stop-color="#86e7b8"/></linearGradient></defs>`
  return svg(defs + body, '#12301f')
}

function shelf(): string {
  const row = (y: number, offset: number) => {
    let x = 96
    let out = ''
    for (let i = 0; i < 9; i++) {
      const w = 26 + ((i * 7 + offset) % 3) * 6
      const h = 92 + ((i * 11 + offset) % 4) * 12
      const c = C[(i + offset) % C.length]!
      const lean = i === 6 ? 'rotate(-9 ' + (x + w) + ' ' + y + ')' : ''
      out += `<g transform="${lean}"><rect x="${x}" y="${y - h}" width="${w}" height="${h}" rx="5" fill="${c}"/><rect x="${x + 6}" y="${y - h + 14}" width="${w - 12}" height="6" rx="3" fill="#fff" opacity=".7"/></g>`
      x += w + 4
    }
    return out + `<rect x="80" y="${y}" width="352" height="12" rx="6" fill="#12301f"/>`
  }
  return svg(row(250, 0) + row(400, 3), '#f2f5de')
}

function grid(): string {
  let out = ''
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) {
      const i = r * 3 + c
      if (i === 4) continue
      out += `<rect x="${118 + c * 96}" y="${118 + r * 96}" width="82" height="82" rx="20" fill="${C[i % C.length]}"/>`
    }
  // The middle tile on its way in, the way a message lands in its topic.
  out += `<rect x="214" y="214" width="82" height="82" rx="20" fill="none" stroke="#93ff96" stroke-width="4" stroke-dasharray="10 8"/>`
  out += `<g transform="rotate(-14 330 118)"><rect x="300" y="70" width="82" height="82" rx="20" fill="#93ff96"/><path d="M322 112l14 14 26-30" fill="none" stroke="#12301f" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/></g>`
  return svg(out, '#12301f')
}

export const PRESETS: { id: string; name: string; svg: string }[] = [
  { id: 'sphere', name: 'Sphere', svg: sphere() },
  { id: 'folders', name: 'Folders', svg: folders() },
  { id: 'bookmark', name: 'Bookmark', svg: bookmark() },
  { id: 'shelf', name: 'Shelf', svg: shelf() },
  { id: 'grid', name: 'Sorted', svg: grid() },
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
  const s = Math.min(img.naturalWidth || 512, img.naturalHeight || 512)
  g.drawImage(img, ((img.naturalWidth || 512) - s) / 2, ((img.naturalHeight || 512) - s) / 2, s, s, 0, 0, 512, 512)
  return canvas.toDataURL(type, 0.9)
}
