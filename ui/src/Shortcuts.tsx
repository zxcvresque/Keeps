import { useEffect } from 'react'

const GROUPS: [string, [string, string][]][] = [
  ['Move around', [['← →  or  J K', 'Previous / next'], ['Space', 'Quick Look'], ['⌘K', 'Search everything'], ['⌘K  Shift ↩', 'Full search view'], ['?', 'This list']]],
  ['Decide', [['1 – 9', 'Move to a recent topic'], ['↩', 'Move to the top suggestion'], ['/  or  ⌘F', 'Find or create a topic'], ['E', 'Keep in Saved'], ['S', 'Skip'], ['⌫', 'Delete'], ['⌘Z', 'Undo']]],
  ['Extras', [['M', 'Note for the next move'], ['B', 'Bookmark']]],
  ['Select', [['X', 'Select this one'], ['[  ]', 'Previous / next N'], ['A', 'Everything left in this chat'], ['Shift / ⌘-click', 'Range / add']]],
]

/** The full keyboard map, opened with ?. */
export function Shortcuts({ onClose }: { onClose(): void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  }, [onClose])
  return (
    <div className="palette-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette shortcuts" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <header className="shortcuts-head">
          <strong>Keyboard shortcuts</strong>
          <kbd>esc</kbd>
        </header>
        <div className="shortcuts-grid">
          {GROUPS.map(([title, rows]) => (
            <section key={title}>
              <h3>{title}</h3>
              {rows.map(([keys, what]) => (
                <div key={keys} className="shortcut-row">
                  <span>{what}</span>
                  <span className="shortcut-keys">
                    {keys.split('  ').map((k, i) => (
                      <kbd key={i}>{k}</kbd>
                    ))}
                  </span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
