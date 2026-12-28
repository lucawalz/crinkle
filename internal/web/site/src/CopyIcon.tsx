// Adapted from GooseUI's copy button (MIT), https://gooseui.pro, with icon paths from Lucide (ISC).
export function CopyIcon() {
  return (
    <svg className="copy-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path className="copy-back" d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
      <g className="copy-pop">
        <path className="copy-front" d="M8 11.5V20a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2H10a2 2 0 0 0-2 2v1.5l7 7 7-7" />
      </g>
    </svg>
  )
}
