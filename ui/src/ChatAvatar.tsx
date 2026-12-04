import { useState } from 'react'
import { avatarUrl } from './api.ts'
import { Icon, type IconName } from './icons.tsx'

const KIND_ICON: Record<string, IconName> = { self: 'notes', user: 'user', bot: 'user', group: 'group', channel: 'channel' }
/** Telegram's stand-in account for forwards whose sender hid their name. */
const HIDDEN_AUTHOR = '2666000'

/**
 * A chat's picture: its current public photo when it has one. My Notes is always the notes icon,
 * "Author Hidden" a hidden-person mark, and anyone without a public photo the icon for their kind.
 */
export function ChatAvatar({ peer, kind, hasPhoto, size = 14 }: { peer: string; kind: string; hasPhoto: boolean | number; size?: number }) {
  const [failed, setFailed] = useState(false)
  const [tries, setTries] = useState(0)
  const hidden = peer === HIDDEN_AUTHOR
  return (
    <span className={`avatar ${kind === 'self' ? 'avatar-self' : ''} ${hidden ? 'avatar-hidden' : ''}`} aria-hidden="true">
      {hidden ? (
        <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 3l18 18M10.6 5.1A8.9 8.9 0 0 1 12 5c5 0 9 5.5 9 7 0 .7-.9 2.3-2.5 3.9M6.4 6.4C4.3 7.9 3 10.9 3 12c0 1.5 4 7 9 7 1.6 0 3.1-.5 4.4-1.3" />
          <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
        </svg>
      ) : hasPhoto && kind !== 'self' && !failed ? (
        <img
          src={avatarUrl(peer) + (tries ? `&t=${tries}` : '')}
          alt=""
          onError={() => setFailed(true)}
          onLoad={(e) => {
            // A tiny image is the blurry placeholder: the real photo is still downloading. Ask again shortly.
            if (e.currentTarget.naturalWidth < 64 && tries < 4) setTimeout(() => setTries((t) => t + 1), 6000 * (tries + 1))
          }}
        />
      ) : (
        <Icon name={KIND_ICON[kind] ?? 'group'} size={size} />
      )}
    </span>
  )
}
