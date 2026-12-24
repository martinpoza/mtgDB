import { useState } from 'react'
import {
  api, CONDITIONS, FINISHES, money, plural, printingPrice, small,
  type Currency, type Finish, type NameMatch, type Printing, type Spare,
} from './api'
import type { PanelProps } from './Extras'
import { NameSearch } from './NameSearch'
import { useLoad } from './useLoad'

const FAIR = 0.1 // of the bigger side

interface Received { key: number; card: NameMatch; printings: Printing[]; choice: string; quantity: number }

const options = (r: Received) => r.printings.flatMap((p) =>
  (p.finishes.split(',') as Finish[]).map((finish) => ({ id: `${p.id} ${finish}`, printing: p, finish })))

const priceOf = (r: Received, currency: Currency) => {
  const chosen = options(r).find((o) => o.id === r.choice)
  return chosen ? printingPrice(chosen.printing, chosen.finish, currency) : null
}

export function TradesPanel({ currency, version, onChanged }: PanelProps) {
  const [keep, setKeep] = useState(4)
  const { data: spares, error } = useLoad<Spare[]>(`/trades/spares?keep=${keep}`, version)
  const [filter, setFilter] = useState('')
  const [given, setGiven] = useState<{ card: Spare; quantity: number }[]>([])
  const [received, setReceived] = useState<Received[]>([])
  const [round, setRound] = useState(0) // a new one empties the search
  const [problem, setProblem] = useState('')
  const [shown, setShown] = useState(30)

  const give = given.reduce((sum, g) => sum + g.quantity * (g.card[currency] ?? 0), 0)
  const get = received.reduce((sum, r) => sum + r.quantity * (priceOf(r, currency) ?? 0), 0)
  const unpriced = given.filter((g) => g.card[currency] === null).length + received.filter((r) => priceOf(r, currency) === null).length
  const left = (spares ?? []).filter((s) => !given.some((g) => g.card.id === s.id)
    && s.name.toLowerCase().includes(filter.trim().toLowerCase()))
  const valid = [...given, ...received].every((x) => x.quantity >= 1) && given.every((g) => g.quantity <= g.card.quantity)

  async function receive(card: NameMatch) {
    setRound(round + 1)
    try {
      const printings = await api<Printing[]>(`/cards/printings?oracle_id=${encodeURIComponent(card.oracle_id)}`)
      const row: Received = { key: Date.now(), card, printings, choice: '', quantity: 1 }
      row.choice = (options(row).find((o) => printingPrice(o.printing, o.finish, currency) !== null) ?? options(row)[0]).id
      setReceived((r) => [...r, row])
      setProblem('')
    } catch (e) {
      setProblem((e as Error).message)
    }
  }

  async function trade() {
    try {
      const done = await api<{ given: number; received: number }>('/trades', 'POST', {
        give: given.map((g) => ({ id: g.card.id, quantity: g.quantity })),
        receive: received.map((r) => {
          const [card_id, finish] = r.choice.split(' ')
          return { oracle_id: r.card.oracle_id, card_id, finish, quantity: r.quantity, lang: r.card.lang }
        }),
      })
      setGiven([])
      setReceived([])
      setProblem('')
      onChanged(`Trade saved: ${plural(done.given, 'card')} out, ${plural(done.received, 'card')} in.`)
    } catch (e) {
      setProblem((e as Error).message)
    }
  }

  const gap = get - give
  return (
    <>
      {(!!given.length || !!received.length) && (
        <div className="verdict" role="status">
          <p className="figure"><b>{Math.abs(gap) <= FAIR * Math.max(give, get) ? 'A fair trade'
            : gap > 0 ? `You gain ${money(gap, currency)}` : `You lose ${money(-gap, currency)}`}</b>
            You give {money(give, currency)} and get {money(get, currency)}
            {unpriced > 0 && `, without ${plural(unpriced, 'card')} that ${unpriced === 1 ? 'has' : 'have'} no price`}</p>
          <button className="primary" disabled={!valid} onClick={trade}>Trade done, update my cards</button>
        </div>
      )}
      {(problem || error) && <p className="error" role="alert">{problem || error}</p>}
      <div className="columns">
        <div>
          <h3>You give</h3>
          <ul className="rows">
            {given.map((g) => (
              <li key={g.card.id}>
                {g.card.image && <img src={small(g.card.image)} alt="" />}
                <span className="row-name">{g.card.name}
                  <small>{g.card.set_code.toUpperCase()} {g.card.collector_number}, {money(g.card[currency], currency)}</small></span>
                <input type="number" min={1} max={g.card.quantity} aria-label={`Copies of ${g.card.name} you give`} value={g.quantity || ''}
                  onChange={(e) => setGiven(given.map((x) => (x === g ? { ...g, quantity: e.target.valueAsNumber || 0 } : x)))} />
                <button className="quiet" onClick={() => setGiven(given.filter((x) => x !== g))}>Remove</button>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3>You get</h3>
          <ul className="rows">
            {received.map((r) => (
              <li key={r.key}>
                {r.card.image && <img src={small(r.card.image)} alt="" />}
                <span className="row-name">{r.card.name}
                  <select aria-label={`Edition of ${r.card.name}`} value={r.choice}
                    onChange={(e) => setReceived(received.map((x) => (x === r ? { ...r, choice: e.target.value } : x)))}>
                    {options(r).map((o) => (
                      <option key={o.id} value={o.id}>{o.printing.set_name} {o.printing.collector_number}
                        {o.finish !== 'nonfoil' && `, ${FINISHES[o.finish].toLowerCase()}`}, {money(printingPrice(o.printing, o.finish, currency), currency)}</option>
                    ))}
                  </select></span>
                <input type="number" min={1} max={9999} aria-label={`Copies of ${r.card.name} you get`} value={r.quantity || ''}
                  onChange={(e) => setReceived(received.map((x) => (x === r ? { ...r, quantity: e.target.valueAsNumber || 0 } : x)))} />
                <button className="quiet" onClick={() => setReceived(received.filter((x) => x !== r))}>Remove</button>
              </li>
            ))}
          </ul>
          <NameSearch key={round} label="Add a card you get" autoFocus={round > 0} onPick={receive} />
        </div>
      </div>
      <h3>Cards you can trade</h3>
      <div className="fields">
        <label className="wide">Copies you keep of each card
          <input type="number" min={0} max={99} value={keep} onChange={(e) => setKeep(Math.min(Math.max(e.target.valueAsNumber || 0, 0), 99))} />
        </label>
        <label className="wide">Find a card
          <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </label>
      </div>
      <p className="hint">Only singles. Copies in your decks count as kept, and basic lands are left out.
        {keep > 0 && ' Write 0 to see every single you have.'}</p>
      <ul className="rows">
        {left.slice(0, shown).map((s) => (
          <li key={s.id}>
            {s.image && <img src={small(s.image)} alt="" loading="lazy" />}
            <span className="row-name">{s.name}
              <small>{[s.confirmed ? `${s.set_code.toUpperCase()} ${s.collector_number}` : 'Edition to check',
                s.finish !== 'nonfoil' && FINISHES[s.finish], s.condition !== 'NM' && CONDITIONS[s.condition],
                `${s.spare} to spare`].filter(Boolean).join(', ')}</small></span>
            <span className="price">{money(s[currency], currency)}</span>
            <button onClick={() => setGiven([...given, { card: s, quantity: 1 }])}>Give</button>
          </li>
        ))}
      </ul>
      {spares && !left.length && <p className="hint">{filter ? 'None of them has that name.' : `You have no more than ${plural(keep, 'copy').replace('copys', 'copies')} of any card.`}</p>}
      {left.length > shown && <button className="more" onClick={() => setShown(shown + 60)}>Show more ({left.length - shown} left)</button>}
    </>
  )
}
