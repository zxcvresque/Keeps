// Builds the GitHub Pages site into dist-site/: the landing page, its isometric art (drawn with the
// same code as the group photos), and the app itself as an in-browser demo under app/.
//   bun run site          (then open dist-site/index.html through any static server)
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { PRESETS } from '../ui/src/groupArt.ts'
import { heroSvg } from './art.ts'

const root = resolve(import.meta.dir, '..')
const out = join(root, 'dist-site')
const assets = join(out, 'assets')
rmSync(out, { recursive: true, force: true })
mkdirSync(assets, { recursive: true })

cpSync(join(root, 'site/index.html'), join(out, 'index.html'))
writeFileSync(join(assets, 'hero.svg'), heroSvg())
for (const p of PRESETS) writeFileSync(join(assets, `${p.id}.svg`), p.svg)
cpSync(join(root, 'ui/public/favicon.svg'), join(assets, 'favicon.svg'))
cpSync(join(root, 'site/og.png'), join(assets, 'og.png')) // link preview, 1200×630 at 2x (made from the hero art)
for (const f of ['Geist-Variable.woff2', 'GeistMono-Variable.woff2']) cpSync(join(root, 'ui/src/fonts', f), join(assets, f))
writeFileSync(join(out, '.nojekyll'), '')

// The app, with its /api calls answered in the browser (ui/src/pagesDemo).
const build = Bun.spawnSync(['bun', 'x', 'vite', 'build', '--base', './', '--outDir', join(out, 'app'), '--emptyOutDir'], {
  cwd: root,
  env: { ...process.env, VITE_PAGES: '1' },
  stdout: 'inherit',
  stderr: 'inherit',
})
if (build.exitCode !== 0) process.exit(build.exitCode ?? 1)
console.log(`Site ready in ${out}`)
