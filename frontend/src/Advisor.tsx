import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react'
import { api, stream, type CatalogCard, type Currency, type Deck } from './api'
import { Results } from './Ask'

interface Message {
  from: 'you' | 'advisor'
  text: string
  cards?: CatalogCard[]
  unknown?: string[]
}

type Line = { text: string } | { error: string; code: string } | { cards: CatalogCard[]; unknown: string[] }

const SAVED = 'advisor'
const KEPT = 20 // Messages sent along, so that it can follow the conversation.

function saved(): Message[] {
  try {
    return JSON.parse(localStorage.getItem(SAVED) ?? '[]')
  } catch {
    return []
  }
}

/** Card names in gold, and **bold**. */
function Words({ text }: { text: string }) {
  return text.split(/(\[\[[^\]]+\]\]|\*\*[^*]+\*\*)/).map((part, i) =>
    part.startsWith('[[') && part.endsWith(']]') ? <span key={i} className="named">{part.slice(2, -2)}</span>
      : part.startsWith('**') && part.length > 4 ? <strong key={i}><Words text={part.slice(2, -2)} /></strong>
        : <Fragment key={i}>{part}</Fragment>)
}

function Advice({ text }: { text: string }) {
  const blocks: { kind: 'h' | 'p' | 'ul'; lines: string[] }[] = []
  for (const line of text.split('\n').map((l) => l.trim())) {
    const item = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)/)
    const heading = line.match(/^#+\s+(.*)/)
    const last = blocks[blocks.length - 1]
    if (!line) continue
    if (item && last?.kind === 'ul') last.lines.push(item[1])
    else blocks.push(item ? { kind: 'ul', lines: [item[1]] } : heading ? { kind: 'h', lines: [heading[1]] } : { kind: 'p', lines: [line] })
  }
  return (
    <div className="advice">
      {blocks.map((b, i) => b.kind === 'ul' ? <ul key={i}>{b.lines.map((l, j) => <li key={j}><Words text={l} /></li>)}</ul>
        : b.kind === 'h' ? <h3 key={i}><Words text={b.lines[0]} /></h3> : <p key={i}><Words text={b.lines[0]} /></p>)}
    </div>
  )
}

function Help({ code, text, onPC, onAgain }: { code: string; text: string; onPC: boolean; onAgain: () => void }) {
  const [opened, setOpened] = useState('')
  return (
    <div className="help" role="alert">
      <p className="error">{text}</p>
      {code === 'install' && <p>Install it from <a href="https://claude.com/download" target="_blank" rel="noreferrer">claude.com/download</a>, sign in with your plan and ask again.</p>}
      {code === 'login' && (onPC ? <>
        <button className="primary" onClick={() => api('/advisor/sign-in', 'POST')
          .then(() => setOpened('A Claude window has opened. Accept in the browser, and then ask again.'))
          .catch((e) => setOpened(e.message))}>Sign in to Claude</button>
        {opened && <p>{opened}</p>}
      </> : <p>Open mtgDB on your PC, go to Deck advisor and sign in there.</p>)}
      <button onClick={onAgain}>Ask again</button>
    </div>
  )
}

export function Advisor({ open, deck, decks, currency, onPC, onDeck, onAdd, onClose }: {
  open: boolean
  deck: number | null
  decks: Deck[]
  currency: Currency
  onPC: boolean
  onDeck: (deck: number | null) => void
  onAdd: (card: CatalogCard) => void
  onClose: () => void
}) {
  const [messages, setMessages] = useState<Message[]>(saved)
  const [draft, setDraft] = useState('')
  const [writing, setWriting] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ code: string; text: string } | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const chosen = decks.find((d) => d.id === deck && d.cards > 0)
  const name = chosen?.name

  useEffect(() => { if (open) input.current?.focus() }, [open])
  useEffect(() => localStorage.setItem(SAVED, JSON.stringify(messages.slice(-40))), [messages])
  useEffect(() => {
    const questions = log.current?.querySelectorAll<HTMLElement>('.you')
    const newest = questions?.[questions.length - 1]
    if (open && newest) log.current!.scrollTo({ top: newest.offsetTop - 16, behavior: 'smooth' })
  }, [messages.length, open])

  async function consult(talk: Message[]) {
    setMessages(talk)
    setProblem(null)
    setWriting('')
    let said = ''
    let found: Pick<Message, 'cards' | 'unknown'> = {}
    try {
      await stream<Line>('/advisor', {
        deck: chosen?.id ?? null, messages: talk.slice(-KEPT).map(({ from, text }) => ({ from, text })),
      }, (line) => {
        if ('text' in line) setWriting(said += line.text)
        else if ('error' in line) setProblem({ code: line.code, text: line.error })
        else found = line
      })
    } catch (e) {
      setProblem({ code: 'other', text: (e as Error).message })
    }
    setWriting(null)
    if (said.trim()) setMessages([...talk, { from: 'advisor', text: said, ...found }])
  }

  function ask(question: string) {
    const text = question.trim()
    if (!text || writing !== null) return
    setDraft('')
    // A question that got no answer is replaced by the new one.
    const before = messages[messages.length - 1]?.from === 'you' ? messages.slice(0, -1) : messages
    consult([...before, { from: 'you', text }])
  }

  const examples = name ? [
    `How does my ${name} deck win, and what is its weak point?`,
    `Which 5 cards would you swap in ${name}, and for what?`,
    `What are the best combos in ${name}?`,
    'Is the mana right for this deck?',
  ] : ['Which of my decks is the strongest, and why?', 'What new deck could I build with the cards I have?',
    'Which cards are in the wrong deck?']

  return (
    <section className="advisor" aria-label="Deck advisor" hidden={!open}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <header>
        <h2>Deck advisor</h2>
        {messages.length > 0 && <button className="quiet" disabled={writing !== null}
          onClick={() => { setMessages([]); setProblem(null); input.current?.focus() }}>New chat</button>}
        <button className="quiet" onClick={onClose}>Close</button>
      </header>
      <div className="advisor-decks" role="group" aria-label="What to talk about">
        <button aria-pressed={!chosen} onClick={() => onDeck(null)}>All my cards</button>
        {decks.filter((d) => d.cards > 0).map((d) => (
          <button key={d.id} aria-pressed={d.id === chosen?.id} onClick={() => onDeck(d.id)}>{d.name}</button>
        ))}
      </div>
      <div className="log" ref={log} role="log">
        {messages.length === 0 && (
          <div className="examples">
            <p>{name ? `Claude reads every card in ${name} before it answers.`
              : 'Choose a deck above for detailed advice, or ask about your whole collection.'} In English or Spanish.</p>
            {examples.map((e) => <button key={e} onClick={() => ask(e)}>{e}</button>)}
          </div>
        )}
        {messages.map((m, i) => m.from === 'you' ? <div key={i} className="message you"><p>{m.text}</p></div> : (
          <div key={i} className="message">
            <Advice text={m.text} />
            {!!m.unknown?.length && <p className="hint">Check these names, I found no such card: {m.unknown.join(', ')}</p>}
            {!!m.cards?.length && <Results currency={currency} onOpen={() => {}} onAdd={onAdd}
              group={{ title: 'Cards it mentions', scope: 'all_cards', total: m.cards.length, copies: 0, items: m.cards }} />}
          </div>
        ))}
        {writing !== null && (writing ? <Advice text={writing} />
          : <p className="waiting" role="status">Claude is thinking<i /><i /><i /></p>)}
        {problem && <Help {...problem} onPC={onPC} onAgain={() => {
          const talk = messages[messages.length - 1]?.from === 'you' ? messages : messages.slice(0, -1)
          if (talk.length) consult(talk)
        }} />}
      </div>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); ask(draft) }}>
        <textarea ref={input} rows={2} maxLength={4000} aria-label="Your question"
          placeholder={name ? `Ask about ${name}` : 'Ask about your decks'} value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(draft) }
          }} />
        {writing !== null
          ? <button type="button" onClick={() => api('/advisor/stop', 'POST').catch(() => {})}>Stop</button>
          : <button className="primary" disabled={!draft.trim()}>Ask</button>}
      </form>
      <p className="hint">Uses your own Claude plan. It can be wrong, so check before you buy.</p>
    </section>
  )
}
