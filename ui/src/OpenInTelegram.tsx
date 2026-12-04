import { useEffect, useRef, useState } from 'react'
import { api } from './api.ts'

interface Links { copy: string | null; source: string | null; saved: string | null }

/** Telegram's mark: a white paper plane on the blue circle. */
function TelegramMark() {
  return (
    <svg className="tg-mark" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
      <defs>
        <linearGradient id="tg-mark-g" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#37aee2" />
          <stop offset="1" stopColor="#1e96c8" />
        </linearGradient>
      </defs>
      <circle cx="12" cy="12" r="12" fill="url(#tg-mark-g)" />
      <path fill="#fff" d="M5.43 11.87c3.5-1.52 5.83-2.53 7-3.02 3.33-1.39 4.02-1.63 4.47-1.64.1 0 .32.02.47.14.12.1.15.23.17.33.02.1.04.31.02.48-.18 1.9-.96 6.5-1.36 8.63-.17.9-.5 1.2-.82 1.23-.7.06-1.23-.46-1.9-.9-1.06-.7-1.66-1.13-2.68-1.8-1.19-.79-.42-1.22.26-1.92.18-.18 3.25-2.97 3.3-3.23 0-.03.01-.15-.06-.21-.07-.06-.17-.04-.25-.02-.1.02-1.79 1.14-5.06 3.35-.48.33-.91.49-1.3.48-.43-.01-1.25-.24-1.86-.44-.75-.24-1.35-.37-1.3-.79.03-.22.33-.44.9-.67Z" />
    </svg>
  )
}

/** "View in Telegram": the message in Saved, the moved copy in your group, or the original post. */
export function OpenInTelegram({ id }: { id: number }) {
  const [open, setOpen] = useState(false)
  const [links, setLinks] = useState<Links | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setLinks(null)
    setOpen(false)
  }, [id])
  useEffect(() => {
    if (!open) return
    if (!links) void api<Links>(`/api/links/${id}`).then(setLinks).catch(() => setLinks({ copy: null, source: null, saved: null }))
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open, id, links])
  const rows: [string, string, string | null][] = links
    ? [
        ['Jump to it in Saved Messages', 'Telegram app: opens Saved Messages at this message', links.saved],
        ['Jump to it in Telegram Web', 'Same, in the browser (web.telegram.org)', links.saved ? `https://web.telegram.org/k/#?tgaddr=${encodeURIComponent(links.saved)}` : null],
        ['Copy in your group', 'Where Keeps moved it', links.copy],
        ['Original post', 'The channel it was forwarded from', links.source],
      ]
    : []
  return (
    <div className="tg-open" ref={ref}>
      <button className="btn btn-small tg-open-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open} title="View this message in Telegram">
        <TelegramMark /> View in Telegram
      </button>
      {open && (
        <div className="popover tg-open-pop" role="menu">
          {!links ? (
            <p className="tg-open-empty">Looking…</p>
          ) : rows.some(([, , u]) => u) ? (
            rows
              .filter(([, , u]) => u)
              .map(([title, sub, url]) => (
                <a key={title} role="menuitem" href={url!} target="_blank" rel="noreferrer noopener" onClick={() => setOpen(false)}>
                  <b>{title}</b>
                  <small>{sub}</small>
                </a>
              ))
          ) : (
            <p className="tg-open-empty">No Telegram link for this one yet. Once it's moved, its copy in your group opens from here.</p>
          )}
        </div>
      )}
    </div>
  )
}
