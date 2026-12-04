/** The Keeps mark: the Bookmark Block logo (ui/public/favicon.svg). Sign-in and welcome use it. */
export function KeepsMark({ size = 30 }: { size?: number }) {
  return <img className="keeps-mark" src={`${import.meta.env.BASE_URL}favicon.svg`} width={size} height={size} alt="" aria-hidden="true" draggable={false} />
}
