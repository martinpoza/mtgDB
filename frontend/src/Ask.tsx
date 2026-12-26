import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, money, type Answer, type CatalogCard, type Currency, type Entry, type ResultGroup } from './api'

interface Message {
  from: 'you' | 'app' | 'error'
  text: string
  groups?: ResultGroup[]
}

const EXAMPLES = [
  'What is my most expensive card?',
  'Which decks do I have?',
  'Blue uncommon sorceries that cost less than 3 mana',
  'Best commander for dragons',
  'Is Sol Ring in a deck?',
]
const FIRST = 6

export function Results({ group, currency, onOpen, onAdd }: {
  group: ResultGroup
  currency: Currency
  onOpen: (entry: Entry) => void
  onAdd: (card: CatalogCard) => void
}) {
  const [all, setAll] = useState(false)
  const shown = all ? group.items.length : FIRST
  return (
    <section className="results">
      <h3>{group.title} <span>{group.total.toLocaleString()}</span></h3>
      <ul>
        {group.scope === 'collection' ? group.items.slice(0, shown).map((e) => (
          <li key={e.id}><button onClick={() => onOpen(e)}>
            {e.image ? <img src={e.image} alt="" loading="lazy" /> : <span className="no-image" />}
            {(e.lang === 'es' && e.name_es) || e.name}
            <small>{e.quantity > 1 && `${e.quantity} copies, `}{money(e[currency], currency)}{e.deck && `, in ${e.deck}`}</small>
          </button></li>
        )) : group.items.slice(0, shown).map((c) => (
          <li key={c.card_id}><button onClick={() => onAdd(c)}>
            {c.image ? <img src={c.image} alt="" loading="lazy" /> : <span className="no-image" />}
            {c.name}
            <small>{c.owned > 0 && `You own ${c.owned}, `}{money(c[currency], currency)}{c.note && `, ${c.note}`}</small>
          </button></li>
        ))}
      </ul>
      {!all && group.items.length > FIRST && (
        <button className="more" onClick={() => setAll(true)}>Show {group.items.length - FIRST} more</button>
      )}
      {all && group.total > group.items.length && (
        <p>These are the first {group.items.length}. Ask for something narrower to see the rest.</p>
      )}
    </section>
  )
}

export function Ask({ open, currency, onOpen, onAdd, onClose }: {
  open: boolean
  currency: Currency
  onOpen: (entry: Entry) => void
  onAdd: (card: CatalogCard) => void
  onClose: () => void
}) {
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [waiting, setWaiting] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)

  useEffect(() => { if (open) input.current?.focus() }, [open])
  useEffect(() => {
    // Start of the newest question, so a long answer is read from the top.
    const questions = log.current?.querySelectorAll<HTMLElement>('.you')
    const newest = questions?.[questions.length - 1]
    if (newest) log.current!.scrollTo({ top: newest.offsetTop - 16, behavior: 'smooth' })
  }, [messages])

  async function send(question: string) {
    const text = question.trim()
    if (!text || waiting) return
    const add = (m: Message) => setMessages((old) => [...old, m])
    add({ from: 'you', text })
    setDraft('')
    setWaiting(true)
    try {
      const answer = await api<Answer>('/ask', 'POST', { question: text })
      add({ from: 'app', text: answer.text, groups: answer.groups })
    } catch (e) {
      add({ from: 'error', text: (e as Error).message })
      setDraft(text) // Ready to send again.
    } finally {
      setWaiting(false)
    }
  }

  function reset() {
    setMessages([])
    input.current?.focus()
  }

  return (
    <aside className="ask" aria-label="Ask for cards" hidden={!open}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <header>
        <h2>Ask for cards</h2>
        {messages.length > 0 && <button className="quiet" disabled={waiting} onClick={reset}>Clear</button>}
        <button className="quiet" onClick={onClose}>Close</button>
      </header>
      <div className="log" ref={log} role="log">
        {messages.length === 0 && (
          <div className="examples">
            <p>Ask about your cards and decks, what to add to a deck, or describe the cards you want. In English or Spanish.</p>
            {EXAMPLES.map((e) => <button key={e} onClick={() => send(e)}>{e}</button>)}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`message ${m.from}`}>
            <p>{m.text}</p>
            {m.groups?.map((g, j) => <Results key={j} group={g} currency={currency} onOpen={onOpen} onAdd={onAdd} />)}
          </div>
        ))}
        {waiting && <p className="waiting" role="status">Looking through your cards<i /><i /><i /></p>}
      </div>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); send(draft) }}>
        <textarea ref={input} rows={2} maxLength={500} aria-label="Your question" placeholder="Creatures with flying that cost 2 or less"
          value={draft} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(draft) }
          }} />
        <button className="primary" disabled={waiting || !draft.trim()}>Ask</button>
      </form>
    </aside>
  )
}
