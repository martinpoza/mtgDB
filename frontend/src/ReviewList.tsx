import { CONDITIONS, FINISHES, plural, type ListedCard } from './api'

/** Lines of a list that cannot be added. */
export function Problems({ rows, hint }: { rows: ListedCard[]; hint: string }) {
  if (!rows.length) return null
  return (
    <div className="problems" role="alert">
      <p className="error">{plural(rows.length, 'line')} will be left out. {hint}</p>
      <ul>{rows.map((r, i) => <li key={i}>{r.line}<small>{r.problem}</small></li>)}</ul>
    </div>
  )
}

/** The cards about to be added, to correct copies or leave some out. */
export function ReviewList({ rows, showSingles, onChange }: {
  rows: ListedCard[]
  showSingles: boolean
  onChange: (rows: ListedCard[]) => void
}) {
  const change = (row: ListedCard, quantity: number) =>
    onChange(rows.map((r) => (r === row ? { ...r, quantity } : r)))

  return (
    <ul className="review">
      {rows.map((r, i) => !r.problem && (
        <li key={i}>
          {r.image && <img src={r.image.replace('/normal/', '/small/')} alt="" loading="lazy" />}
          <span>{r.name}
            <small>{[
              r.card_id ? `${r.set_code.toUpperCase()} ${r.collector_number}` : 'Edition to check',
              r.finish !== 'nonfoil' && FINISHES[r.finish], r.condition !== 'NM' && CONDITIONS[r.condition],
              r.lang === 'es' && 'Spanish', showSingles && r.singles > 0 && plural(r.singles, 'single'),
            ].filter(Boolean).join(', ')}</small>
            {r.note && <small className="note">{r.note}</small>}
          </span>
          <input type="number" min={1} max={9999} required aria-label={`Copies of ${r.name}`}
            value={r.quantity || ''} onChange={(e) => change(r, e.target.valueAsNumber || 0)} />
          <button type="button" className="quiet" aria-label={`Leave out ${r.name}`}
            onClick={() => onChange(rows.filter((x) => x !== r))}>Remove</button>
        </li>
      ))}
    </ul>
  )
}
