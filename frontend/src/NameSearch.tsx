import { useEffect, useState, type ReactNode } from 'react'
import { api, type NameMatch } from './api'

/** Finds any Magic card by typing its name. */
export function NameSearch({ label, initial = '', autoFocus, onType, onPick, children }: {
  label: string
  initial?: string
  autoFocus?: boolean
  onType?: () => void // whatever was picked no longer counts
  onPick: (match: NameMatch) => void
  children?: ReactNode // between the field and the names found
}) {
  const [query, setQuery] = useState(initial)
  const [picked, setPicked] = useState(!!initial)
  const [matches, setMatches] = useState<NameMatch[] | null>(null)
  const [active, setActive] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    if (picked || !query.trim()) return setMatches(null)
    let current = true
    const timer = setTimeout(() => {
      api<NameMatch[]>(`/cards/names?q=${encodeURIComponent(query)}`)
        .then((found) => {
          if (!current) return
          setMatches(found)
          setActive(0)
          setError('')
        })
        .catch((e) => current && setError(e.message))
    }, 120)
    return () => { current = false; clearTimeout(timer) }
  }, [query, picked])

  function pick(match: NameMatch) {
    setPicked(true)
    setQuery(match.matched)
    onPick(match)
  }

  return (
    <>
      <label className="name-search">{label}
        <input data-autofocus autoFocus={autoFocus} autoComplete="off" value={query}
          role="combobox" aria-expanded={!!matches?.length} aria-controls="matches"
          aria-activedescendant={matches?.length ? `match-${active}` : undefined}
          onChange={(e) => { setQuery(e.target.value); setPicked(false); onType?.() }}
          onKeyDown={(e) => {
            if (picked) return // Enter now submits the form.
            if (e.key === 'Enter') {
              e.preventDefault()
              if (matches?.[active]) pick(matches[active])
            } else if (matches?.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault()
              const step = e.key === 'ArrowDown' ? 1 : -1
              setActive((active + step + matches.length) % matches.length)
            }
          }} />
      </label>
      {children}
      {error && <p className="error" role="alert">{error}</p>}
      {matches && !picked && (
        matches.length === 0 ? <p>No card has that name. Check the spelling or type less of it.</p> : (
          <ul id="matches" role="listbox" className="matches">
            {matches.map((m, i) => (
              <li key={m.oracle_id} id={`match-${i}`} role="option" aria-selected={i === active}
                onMouseEnter={() => setActive(i)} onClick={() => pick(m)}>
                {m.image && <img src={m.image} alt="" />}
                <span>{m.matched}
                  <small>{m.matched !== m.name && `${m.name}, `}{m.type_line}</small>
                </span>
              </li>
            ))}
          </ul>
        )
      )}
    </>
  )
}
