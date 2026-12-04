/** The Keeps mark from the landing page: a mint tile with a dark bookmark. Sign-in and welcome use it too. */
export function KeepsMark({ size = 30 }: { size?: number }) {
  return (
    <span className="keeps-mark" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 24 24" width={size * 0.56} height={size * 0.56}>
        <path d="M7 4h10v16l-5-3.4L7 20z" />
      </svg>
    </span>
  )
}
