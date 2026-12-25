import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, plural, type Currency, type NameMatch, type Stats, type Wish } from './api'
import type { Draft } from './CardForm'
import { BackupsPanel } from './BackupsPanel'
import { DeckPlan } from './DeckPlan'
import { Arrow } from './MoveMenu'
import { PhonePanel } from './PhonePanel'
import { PricesPanel } from './PricesPanel'
import { SetsPanel } from './SetsPanel'
import { TradesPanel } from './TradesPanel'
import { WishlistPanel } from './WishlistPanel'

export interface PanelProps {
  currency: Currency
  version: number // changes with the collection
  onChanged: (message: string) => void
}

/** What can be done with the collection besides looking at it. Each row opens in place. */
export function Extras({ stats, currency, version, onChanged, onCards, onFind, onGot }: PanelProps & {
  stats: Stats
  onCards: () => void // the phone added some
  onFind: (name: string) => void
  onGot: (card: NameMatch, draft: Partial<Draft>, wish: Wish) => void
}) {
  const [opened, setOpened] = useState('')
  const [reached, setReached] = useState(0)
  const open = useRef<HTMLLIElement>(null)
  const props = { currency, version, onChanged }

  useEffect(() => {
    api<Wish[]>('/wishlist').then((w) => setReached(w.filter((x) => x.reached).length)).catch(() => {})
  }, [version])
  useEffect(() => {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    open.current?.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' })
  }, [opened])

  const rows: { name: string; about: string; panel: () => ReactNode }[] = [
    { name: 'Prices', about: 'What went up or down, and what you paid', panel: () => <PricesPanel {...props} onFind={onFind} /> },
    { name: 'Build a deck', about: 'What you are missing, and its cost', panel: () => <DeckPlan {...props} /> },
    {
      name: 'Wishlist', about: reached ? `${plural(reached, 'card')} at your price` : 'Cards you want, at the price you want',
      panel: () => <WishlistPanel {...props} onGot={onGot} />,
    },
    { name: 'Trades', about: 'Spare copies, and whether a trade is fair', panel: () => <TradesPanel {...props} /> },
    { name: 'Sets', about: 'How much of each one you have', panel: () => <SetsPanel {...props} unconfirmed={stats.unconfirmed} /> },
    { name: 'Backups', about: 'Copies of your collection, to go back to', panel: () => <BackupsPanel {...props} /> },
    { name: 'On your phone', about: 'Scan cards with its camera', panel: () => <PhonePanel onCards={onCards} /> },
  ]

  return (
    <section className="collections extras" aria-label="More for your collection">
      <header><h2>More for your collection</h2></header>
      <ul>
        {rows.map(({ name, about, panel }) => (
          <li key={name} ref={opened === name ? open : undefined}>
            <button className="collection" aria-expanded={opened === name}
              onClick={() => setOpened(opened === name ? '' : name)}>
              <span className="collection-name">{name}</span>
              <span className={name === 'Wishlist' && reached ? 'about lit' : 'about'}>{about}</span>
              <Arrow />
            </button>
            {opened === name && <div className="opened panel">{panel()}</div>}
          </li>
        ))}
      </ul>
    </section>
  )
}
