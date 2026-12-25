import { type Analysis, type Deck } from './api'
import { Dialog } from './Dialog'
import { useLoad } from './useLoad'

/** The cards of a deck that can lead it. A click chooses one. */
export function CommanderDialog({ deck, onChosen, onClose }: { deck: Deck; onChosen: () => void; onClose: () => void }) {
  const { data, error, send } = useLoad<Analysis>(`/decks/${deck.id}/analysis`)

  async function choose(ids: string[]) {
    if (await send(`/decks/${deck.id}/commander`, 'PUT', { oracle_ids: ids })) onChosen()
  }

  return (
    <Dialog title="Choose the commander" onClose={onClose}>
      {error && <p className="error" role="alert">{error}</p>}
      {!data ? !error && <p role="status">Looking at the deck…</p> : !data.candidates.length ? (
        <p>No card in {deck.name} can be its commander. Add a legendary creature to the deck first.</p>
      ) : (
        <>
          <p className="hint">Click a card. It will be the first one in {deck.name}.</p>
          <div className="edition-list">
            {data.candidates.map((c) => (
              <button key={c.oracle_id} type="button" className="edition" aria-pressed={data.commander.includes(c.oracle_id)}
                onClick={() => choose([c.oracle_id])}>
                <span className="edition-art">{c.image && <img src={c.image} alt="" loading="lazy" />}</span>
                <span>{c.name}</span>
              </button>
            ))}
          </div>
          {data.commander.length > 0 && <button type="button" className="quiet" onClick={() => choose([])}>No commander</button>}
        </>
      )}
    </Dialog>
  )
}
