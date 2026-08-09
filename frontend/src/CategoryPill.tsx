import { useEffect, useRef, useState } from 'react'
import { categoryColor } from './categoryColors'

/**
 * Category as an editable pill. Null shows a dashed "+ category" placeholder
 * instead of an empty cell, so rows the extractor couldn't classify are visibly
 * unfinished rather than silently blank.
 */
export function CategoryPill({
  category,
  options,
  onChange,
  disabled,
}: {
  category: string | null
  options: string[]
  onChange: (next: string) => void
  disabled: boolean
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLSpanElement>(null)

  // Click-away and Escape both close it — a dropdown you can only dismiss by
  // choosing something is a trap.
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <span className="cat-cell" ref={wrapRef}>
      <button
        type="button"
        className={category === null ? 'cat-pill cat-pill-empty' : 'cat-pill'}
        style={{ borderLeftColor: categoryColor(category) }}
        onClick={() => setOpen((v) => !v)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={category === null ? 'No category — click to set one' : `Category: ${category}`}
      >
        {category ?? '+ category'}
      </button>

      {open && (
        <ul className="cat-menu" role="listbox">
          {options.map((opt) => (
            <li key={opt}>
              <button
                type="button"
                role="option"
                aria-selected={opt === category}
                className={`cat-option ${opt === category ? 'cat-option-current' : ''}`}
                style={{ borderLeftColor: categoryColor(opt) }}
                onClick={() => {
                  setOpen(false)
                  if (opt !== category) onChange(opt)
                }}
              >
                {opt}
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  )
}
