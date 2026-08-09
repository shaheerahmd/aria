// The functional minimum: mic, send, delete, source. Inline so there's no icon
// dependency and no external request; all inherit currentColor.
const base = {
  className: 'icon',
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.4,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
}

export const MicIcon = () => (
  <svg {...base}>
    <rect x="6" y="1.5" width="4" height="7.5" rx="2" />
    <path d="M3.5 7.5a4.5 4.5 0 0 0 9 0" />
    <path d="M8 12v2.5M5.5 14.5h5" />
  </svg>
)

export const SendIcon = () => (
  <svg {...base}>
    <path d="M2 8h11M9 4l4 4-4 4" />
  </svg>
)

export const DeleteIcon = () => (
  <svg {...base}>
    <path d="M2.5 4.5h11M6 4.5V2.5h4v2M4 4.5l.7 9h6.6l.7-9M6.5 7v4M9.5 7v4" />
  </svg>
)

// Stacked rows rather than a chain-link: a link glyph at 16px with a 1.4 stroke
// reads as a stray "2". This says "rows of data", which is what it points at.
export const SourceIcon = () => (
  <svg {...base}>
    <path d="M3 4.5h10M3 8h10M3 11.5h6" />
  </svg>
)

export const StopIcon = () => (
  <svg {...base}>
    <rect x="4" y="4" width="8" height="8" rx="1" />
  </svg>
)
