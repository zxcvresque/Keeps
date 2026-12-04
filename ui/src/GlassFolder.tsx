import type { CSSProperties, ReactNode } from 'react'
import { Icon, type IconName } from './icons.tsx'

export interface Paper {
  icon: IconName
  text: string
}

/**
 * A glass topic folder: a dark (or, in light mode, milky) back panel with its own tab, paper cards
 * tucked inside, and a frosted front panel that glows softly where the papers show through it.
 * `size` is the width in px; everything else scales from it. The topic's color tints the edges.
 */
export function GlassFolder({
  color,
  size = 160,
  papers = 0,
  children,
  className = '',
  style,
}: {
  color: string
  size?: number
  /** A count for blank papers, or papers with content. */
  papers?: number | Paper[]
  children?: ReactNode
  className?: string
  style?: CSSProperties
}) {
  const mini = size < 48
  const list: (Paper | null)[] = typeof papers === 'number' ? Array.from({ length: Math.min(papers, 2) }, () => null) : papers.slice(0, 2)
  return (
    <span
      className={`gf ${mini ? 'gf-mini' : ''} ${className}`}
      style={{ ...style, '--c': color, '--w': `${size}px`, width: size, height: Math.round(size * 0.74) } as CSSProperties}
      aria-hidden={children ? undefined : true}
    >
      <svg className="gf-back" viewBox="0 0 100 74" preserveAspectRatio="none" aria-hidden="true">
        {/* The tab, then the body: two pieces of glass, the tab a shade deeper. */}
        <path className="gf-tab" d="M2 14V7.5Q2 2.5 7 2.5H30Q34.5 2.5 36 6.5L38 12.5V14Z" vectorEffect="non-scaling-stroke" />
        <path className="gf-body" d="M2 14.5Q2 9.5 7 9.5H92Q98 9.5 98 15.5V67.5Q98 72.5 93 72.5H7Q2 72.5 2 67.5Z" vectorEffect="non-scaling-stroke" />
      </svg>
      {!mini &&
        list.map((p, i) => (
          <span key={i} className={`gf-paper gf-paper-${i}`}>
            {p && (
              <>
                <Icon name={p.icon} size={Math.max(10, Math.round(size * 0.07))} />
                <b>{p.text}</b>
              </>
            )}
          </span>
        ))}
      <span className="gf-front">{children}</span>
    </span>
  )
}
