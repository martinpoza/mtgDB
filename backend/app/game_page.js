// Runs in Forge's page, before Forge's own script. It sets the table that was chosen in mtgDB.
const game = /*GAME*/ null

const note = document.createElement('p')
note.id = 'mtgdb-note'
const say = (text) => { note.textContent = text }

/** The seat belongs to whoever has this id. Forge's script finds it here too. */
function seatId() {
  let id = localStorage.getItem('forge.clientId')
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('')
    localStorage.setItem('forge.clientId', id)
  }
  return id
}

function setTable() {
  return new Promise((done, failed) => {
    const socket = new WebSocket(`ws://${location.host}/ws?client=${encodeURIComponent(seatId())}`)
    const last = {}
    let step = 0
    const late = setTimeout(() => end('The game took too long to answer. End it and try again.'), 60_000)
    function end(problem) {
      clearTimeout(late)
      socket.onmessage = socket.onclose = null
      socket.close()
      if (problem) failed(new Error(problem))
      else done()
    }
    const send = (t, values) => socket.send(JSON.stringify({ t, ...values }))
    const keys = game.seats.map((s) => `yours:/${s.deck}`)
    const table = () => last.lobby?.table
    // Each step waits for its condition, and then acts. Its number says how far the table is.
    const steps = [
      [() => last.hello, () => {
        if (last.hello.screen === 'playing' || last.hello.screen === 'setup') return end() // Reloaded: keep the game.
        send('claimHost')
      }],
      [() => last.hello.host, () => { send('setName', { name: 'You' }); send('lobby') }],
      [() => table(), () => {
        send('setFormat', { format: 'Commander' })
        send('setPlayerCount', { count: keys.length })
        send('setMatchLength', { games: 1 })
      }],
      [() => table().format === 'Commander' && table().seats.length === keys.length
        && keys.every((k) => last.decks?.decks.some((d) => d.key === k)), () => {
        game.seats.forEach((s, index) => send('setSeat', {
          index, deck: keys[index], ...(index ? { name: s.name, aiProfile: game.style } : {}),
        }))
      }],
      [() => keys.every((k, i) => table().seats[i].deck === k), () => {
        if (table().problems.length) return end(`A deck cannot be played: ${table().problems.join('. ')}`)
        send('ready', { ready: true })
        send('start', { spectate: false })
      }],
      [() => last.hello.screen === 'playing', () => end()],
    ]
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data)
      last[message.t] = message
      if (message.t === 'error') return end(message.message)
      while (step < steps.length && steps[step][0]()) {
        const act = steps[step++][1]
        act()
        if (!socket.onmessage) return
      }
    }
    socket.onclose = () => end('The connection with the game was cut. End it and try again.')
  })
}

/** Now and then Forge's page starts without the opponents. Loading it again brings them, and the game goes on. */
function watchSeats() {
  let missing = 0
  const timer = setInterval(() => {
    const table = document.querySelector('#match:not([hidden])')
    missing = table && document.querySelectorAll('#opponent .player').length < game.seats.length - 1 ? missing + 1 : 0
    if (missing < 4) return
    clearInterval(timer)
    if (sessionStorage.getItem('mtgdb.reloaded')) return
    sessionStorage.setItem('mtgdb.reloaded', '1')
    location.reload()
  }, 1000)
  setTimeout(() => clearInterval(timer), 60_000)
}

document.body.append(note)
say('Shuffling the decks')
try {
  await setTable()
  await import('./app.js')
  note.remove()
  watchSeats()
} catch (error) {
  say(error.message)
}
