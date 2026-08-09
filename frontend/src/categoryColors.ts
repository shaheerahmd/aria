// A distinct hairline colour per category. Deliberately muted and drawn from the
// same warm/desaturated family as the palette — the pill's 3px left edge is the
// only place colour is used, so the ledger stays typographic rather than becoming
// a colour-coded dashboard.
const PALETTE = [
  '#3A5A4A', // ledger green
  '#A8432F', // ledger rust
  '#5B6B8A', // slate blue
  '#8A6B3A', // ochre
  '#6B4A6B', // plum
  '#3A6B6B', // teal
  '#8A5A4A', // brick
  '#4A5A2F', // olive
  '#7A4A6B', // mulberry
  '#2F4A5A', // deep petrol
]

/** Stable per-name colour: the same category always gets the same edge. */
export function categoryColor(category: string | null): string {
  if (category === null) return '#A8432F' // rust: needs review
  let hash = 0
  for (let i = 0; i < category.length; i++) hash = (hash * 31 + category.charCodeAt(i)) | 0
  return PALETTE[Math.abs(hash) % PALETTE.length]
}
