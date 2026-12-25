import { plural, type Analysis } from './api'
import { useLoad } from './useLoad'

const COLORS: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' }

/** What a deck is made of, and where it can be played. */
export function DeckAnalysis({ deck, version, onChanged }: { deck: number; version: number; onChanged: () => void }) {
  const { data, error, send } = useLoad<Analysis>(`/decks/${deck}/analysis`, version)
  if (!data) return error ? <p className="error" role="alert">{error}</p> : <p role="status">Looking at the deck…</p>
  const top = Math.max(...data.curve, 1)

  async function lead(at: number, id: string) {
    const next = [...data!.commander]
    if (id) next[at] = id
    else next.splice(at, 1)
    if (await send(`/decks/${deck}/commander`, 'PUT', { oracle_ids: [...new Set(next)] })) onChanged()
  }

  return (
    <div className="analysis">
      <section>
        <h3>Mana curve</h3>
        <ol className="curve" aria-label="Cards of each mana cost">
          {data.curve.map((n, cost) => (
            <li key={cost} title={`${plural(n, 'card')} of cost ${cost === 7 ? '7 or more' : cost}`}>
              <span>{n || ''}</span><i style={{ height: `${(n / top) * 7}rem` }} /><small>{cost === 7 ? '7+' : cost}</small>
            </li>
          ))}
        </ol>
        {data.average !== null && <p className="hint">{data.average.toLocaleString()} mana on average, without lands</p>}
      </section>
      <section>
        <h3>Colors</h3>
        {data.colors.length ? (
          <table>
            <thead><tr><th>Color</th><th>Cards that need it</th><th>Cards that make it</th></tr></thead>
            <tbody>
              {data.colors.map((c) => (
                <tr key={c.color}>
                  <th><img src={`https://svgs.scryfall.io/card-symbols/${c.color}.svg`} alt="" width="20" height="20" />{COLORS[c.color]}</th>
                  <td>{c.needs}</td><td>{c.makes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="hint">No card in this deck needs colored mana.</p>}
      </section>
      <section>
        <h3>Types</h3>
        <table><tbody>{data.types.map((t) => <tr key={t.name}><th>{t.name}</th><td>{t.cards}</td></tr>)}</tbody></table>
      </section>
      <section>
        <h3>Where you can play it</h3>
        {data.candidates.length > 0 && (
          <div className="fields">
            {[0, 1].map((at) => (at === 0 || data.commander[0]) && (
              <label key={at} className="wide">{at ? 'Partner or background' : 'Commander'}
                <select value={data.commander[at] ?? ''} onChange={(e) => lead(at, e.target.value)}>
                  <option value="">{at ? 'None' : 'Not chosen'}</option>
                  {data.candidates.filter((c) => c.oracle_id !== data.commander[1 - at])
                    .map((c) => <option key={c.oracle_id} value={c.oracle_id}>{c.name}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <ul className="formats">
          {data.formats.map((f) => (
            <li key={f.format}>
              {f.legal ? <p><span>{f.format}</span><span className="success">Legal</span></p> : (
                <details>
                  <summary><span>{f.format}</span><span className="soft">{f.unsure ? 'Choose its commander' : 'Not legal'}</span></summary>
                  <ul>
                    {f.problems.map((p) => (
                      <li key={p.text}>{p.text}{!!p.cards.length && <small>{p.cards.slice(0, 12).join(', ')}
                        {p.cards.length > 12 && ` and ${p.cards.length - 12} more`}</small>}</li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          ))}
        </ul>
        <p className="hint">Counts every card you put in this deck, also a sideboard or tokens if they are there.</p>
      </section>
    </div>
  )
}
