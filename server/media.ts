import type { Database } from 'bun:sqlite'
import { join } from 'node:path'
import { existsSync, statSync, readdirSync, unlinkSync } from 'node:fs'
import { strippedPhotoToJpg } from '@mtcute/core/utils.js'
import { TgError } from './gateway.ts'
import { parseSaved, type MediaRef } from './parse.ts'
import { namesFrom, type Telegram } from './telegram.ts'

const bytesBody = (u: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(u)

export type Variant = 'stripped' | 'thumb' | 'preview' | 'full'

const CACHE_CAP = 2 * 1024 ** 3 // 2 GB
const SMALL_FULL = 25 * 1024 ** 2 // full files up to 25 MB are cached whole
const CHUNK = 1024 ** 2 // range requests are served one Telegram-sized 1 MB block at a time

class Limiter {
  private active = 0
  private waiting: (() => void)[] = []
  constructor(private max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.waiting.push(r))
    this.active++
    try {
      return await fn()
    } finally {
      this.active--
      this.waiting.shift()?.()
    }
  }
}

function pickThumb(ref: MediaRef, variant: Variant): string {
  const t = ref.thumbs
  if (!t.length) return ''
  if (variant === 'thumb') return (t.find((x) => Math.max(x.w, x.h) >= 160) ?? t[t.length - 1]!).type
  // preview: largest up to 1280px
  const fit = t.filter((x) => Math.max(x.w, x.h) <= 1280)
  return (fit[fit.length - 1] ?? t[0]!).type
}

export class Media {
  private limiter = new Limiter(2)
  private dir: string

  constructor(
    private db: Database,
    private tg: Telegram,
    dataDir: string,
  ) {
    this.dir = join(dataDir, 'cache')
  }

  private row(id: number): { stripped: Uint8Array | null; media: string | null; mime: string | null } | null {
    return this.db.query('SELECT stripped, media, mime FROM messages WHERE id = ?').get(id) as never
  }

  private async refresh(id: number): Promise<MediaRef | null> {
    const res = await this.tg.savedRaw([id])
    if (!('messages' in res)) return null
    const m = res.messages.find((x) => x.id === id)
    if (!m || m._ !== 'message') return null
    const row = parseSaved(m, namesFrom(res.users, res.chats))
    this.db.query('UPDATE messages SET media = ? WHERE id = ?').run(row.media, id)
    return row.media ? (JSON.parse(row.media) as MediaRef) : null
  }

  private async collect(ref: MediaRef, thumb: string, offset = 0, limit?: number): Promise<Uint8Array> {
    const parts: Uint8Array[] = []
    for await (const chunk of this.tg.download(ref, thumb, offset, limit)) parts.push(chunk)
    return Buffer.concat(parts)
  }

  private async withRef<T>(id: number, fn: (ref: MediaRef) => Promise<T>): Promise<T> {
    const r = this.row(id)
    if (!r?.media) throw new TgError('NO_MEDIA', true)
    try {
      return await fn(JSON.parse(r.media) as MediaRef)
    } catch (e) {
      if (e instanceof TgError && e.code.startsWith('FILE_REFERENCE_')) {
        const fresh = await this.refresh(id)
        if (fresh) return fn(fresh)
      }
      throw e
    }
  }

  async serve(id: number, variant: Variant, req: Request): Promise<Response> {
    const cacheHeaders = { 'cache-control': 'private, max-age=86400' }
    if (variant === 'stripped') {
      const r = this.row(id)
      if (!r?.stripped) return new Response(null, { status: 404 })
      return new Response(bytesBody(strippedPhotoToJpg(r.stripped)), { headers: { 'content-type': 'image/jpeg', ...cacheHeaders } })
    }
    const file = join(this.dir, `${id}-${variant}`)
    if (existsSync(file)) {
      const r = this.row(id)
      const type = variant === 'full' ? r?.mime || 'application/octet-stream' : 'image/jpeg'
      return new Response(Bun.file(file, { type }), { headers: cacheHeaders })
    }
    if (variant !== 'full') {
      // An image sent as a file often has no Telegram thumbnail: the file itself is the picture.
      const r = this.row(id)
      const ref = r?.media ? (JSON.parse(r.media) as MediaRef) : null
      if (ref && !ref.thumbs.length && r?.mime?.startsWith('image/') && ref.size <= SMALL_FULL) return this.serve(id, 'full', req)
      const bytes = await this.limiter.run(() => this.withRef(id, (ref) => this.collect(ref, pickThumb(ref, variant))))
      await Bun.write(file, bytes)
      this.trim()
      return new Response(bytesBody(bytes), { headers: { 'content-type': 'image/jpeg', ...cacheHeaders } })
    }
    return this.withRef(id, async (ref) => {
      const thumb = ref.t === 'photo' ? ref.thumbs[ref.thumbs.length - 1]?.type ?? '' : ''
      const size = ref.t === 'photo' ? ref.thumbs[ref.thumbs.length - 1]?.size ?? 0 : ref.size
      const type = ref.mime || 'application/octet-stream'
      if (size <= SMALL_FULL) {
        const bytes = await this.limiter.run(() => this.collect(ref, thumb))
        await Bun.write(file, bytes)
        this.trim()
        return new Response(Bun.file(file, { type }), { headers: cacheHeaders })
      }
      // Large file: stream the requested byte range straight from Telegram.
      const m = /bytes=(\d+)-(\d*)/.exec(req.headers.get('range') ?? '')
      const start = m ? Number(m[1]) : 0
      // Telegram reads in blocks that may not cross a 1 MB boundary: serve at most the rest of the
      // 1 MB block the range starts in. Players and ffmpeg simply ask again for the next part.
      const aligned = start - (start % CHUNK)
      const blockEnd = Math.min(aligned + CHUNK, size) - 1
      const end = Math.min(m && m[2] ? Number(m[2]) : blockEnd, blockEnd, size - 1)
      // Always ask for a whole block: Telegram stops at the end of the file by itself.
      const bytes = await this.collect(ref, thumb, aligned, CHUNK)
      const body = bytes.subarray(start - aligned, start - aligned + (end - start + 1))
      return new Response(bytesBody(body), {
        status: 206,
        headers: {
          'content-type': type,
          'accept-ranges': 'bytes',
          'content-range': `bytes ${start}-${start + body.length - 1}/${size}`,
          'content-length': String(body.length),
        },
      })
    })
  }

  /** Keep the cache under its cap, oldest files first. */
  /** Cached message pictures, previews and video frames (folders like avatars are left out). */
  private files(): { p: string; size: number; t: number }[] {
    return readdirSync(this.dir).flatMap((f) => {
      const p = join(this.dir, f)
      const st = statSync(p)
      return st.isFile() ? [{ p, size: st.size, t: st.atimeMs }] : []
    })
  }

  /** Size of everything cached on disk, chat photos included. */
  cacheSize(): { bytes: number; files: number } {
    const all = [...this.files(), ...this.sub('avatars')]
    return { bytes: all.reduce((a, f) => a + f.size, 0), files: all.length }
  }

  /** Delete every cached file. They download again from Telegram when they are next shown. */
  clearCache(): { bytes: number; files: number } {
    const all = [...this.files(), ...this.sub('avatars')]
    for (const f of all) unlinkSync(f.p)
    return { bytes: all.reduce((a, f) => a + f.size, 0), files: all.length }
  }

  private sub(name: string): { p: string; size: number; t: number }[] {
    const d = join(this.dir, name)
    if (!existsSync(d)) return []
    return readdirSync(d).flatMap((f) => {
      const p = join(d, f)
      const st = statSync(p)
      return st.isFile() ? [{ p, size: st.size, t: st.atimeMs }] : []
    })
  }

  private trim(): void {
    const files = this.files()
    let total = files.reduce((a, f) => a + f.size, 0)
    if (total <= CACHE_CAP) return
    files.sort((a, b) => a.t - b.t)
    for (const f of files) {
      unlinkSync(f.p)
      total -= f.size
      if (total <= CACHE_CAP * 0.9) break
    }
  }
}
