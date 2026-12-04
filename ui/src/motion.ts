// One switch for motion across the app. "system" follows macOS (Reduce motion in Accessibility),
// "reduce" and "full" override it. The choice is stored per browser.

export type MotionSetting = 'system' | 'reduce' | 'full'
const KEY = 'sorter-motion'

export function motionSetting(): MotionSetting {
  const v = localStorage.getItem(KEY)
  return v === 'reduce' || v === 'full' ? v : 'system'
}

export function reducedMotion(): boolean {
  const s = motionSetting()
  if (s === 'reduce') return true
  if (s === 'full') return false
  return matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Mirrors the setting onto <html data-motion>, which the stylesheet keys its calm mode off. */
export function applyMotion(): void {
  document.documentElement.dataset.motion = reducedMotion() ? 'reduce' : 'full'
}

export function setMotion(v: MotionSetting): void {
  if (v === 'system') localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, v)
  applyMotion()
}

matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', applyMotion)
