/** Pictures for the online demo, drawn in the browser (the same synthetic art `bun run demo` serves). */
const svgUrl = (s: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}`

export function demoMedia(id: number, variant: string): string {
  const hues = [12, 205, 268, 140, 42, 330, 190]
  const h = hues[id % hues.length]!
  const big = variant === 'full' || variant === 'preview'
  const w = big ? 1280 : 320
  const hh = big ? 900 : 240
  const shapes = Array.from({ length: 5 }, (_, i) => {
    const x = ((id * 37 + i * 211) % 100) / 100
    const y = ((id * 53 + i * 97) % 100) / 100
    const r = 0.12 + (((id + i) * 13) % 20) / 100
    return `<circle cx="${(x * w).toFixed(0)}" cy="${(y * hh).toFixed(0)}" r="${(r * w).toFixed(0)}" fill="hsl(${(h + i * 24) % 360} 62% ${48 + i * 6}%)" opacity="0.85"/>`
  }).join('')
  return svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${hh}" width="${w}" height="${hh}"><rect width="100%" height="100%" fill="hsl(${h} 30% 18%)"/>${shapes}<text x="${w - 16}" y="${hh - 16}" text-anchor="end" font-family="-apple-system, sans-serif" font-size="${big ? 22 : 14}" fill="rgba(255,255,255,.8)">Synthetic demo #${id}</text></svg>`,
  )
}

const NAMES: Record<string, string> = { self: 'My Notes', '-1001': 'Weekend Watchlist', '-1002': 'Indie Devs Hub', '-1003': 'Snack Reviews', '-1004': 'Design Inspo Daily', '-1005': 'Reading Club', '201': 'Maya', '202': 'Arjun' }
export function demoAvatar(peer: string): string {
  const name = NAMES[peer] ?? '?'
  const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()
  const hue = [...peer].reduce((a, c) => a + c.charCodeAt(0) * 17, 0) % 360
  return svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(${hue} 70% 66%)"/><stop offset="1" stop-color="hsl(${hue} 62% 52%)"/></linearGradient></defs><rect width="96" height="96" fill="url(#g)"/><text x="48" y="60" text-anchor="middle" font-family="-apple-system, Segoe UI, sans-serif" font-weight="600" font-size="36" fill="#fff">${initials}</text></svg>`,
  )
}
