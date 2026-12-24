const COLORS = [
  ['W', 'White'], ['U', 'Blue'], ['B', 'Black'], ['R', 'Red'], ['G', 'Green'], ['C', 'Colorless'], ['M', 'Multicolor'],
]

export function ManaFilter({ counts, value, onChange }: {
  counts: Record<string, number> | undefined
  value: string
  onChange: (color: string) => void
}) {
  return (
    <div className="mana-filter" role="group" aria-label="Filter by color">
      {COLORS.map(([code, name]) => (
        <button key={code} aria-pressed={value === code} title={name}
          aria-label={`${name}, ${counts?.[code] ?? 0} cards`}
          onClick={() => onChange(value === code ? '' : code)}>
          {code === 'M' ? <i className="multicolor" />
            : <img src={`https://svgs.scryfall.io/card-symbols/${code}.svg`} alt="" width="26" height="26" />}
          <span>{(counts?.[code] ?? 0).toLocaleString()}</span>
        </button>
      ))}
    </div>
  )
}
