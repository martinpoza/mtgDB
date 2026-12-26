import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { api, money, plural, type Currency, type Entry } from './api'
import { FullView } from './FullView'
import { isStill } from './motion'
import { slide } from './sound'
import { createLoader, createStage, ease, isSmall, painted, type Stage } from './stage'

const ARMS = 'WUBRG'
const LIGHT: Record<string, string> = { W: '#ffe0a3', U: '#4d99ff', B: '#a880e0', R: '#ff5c38', G: '#52db85', C: '#b9c2cc', M: '#ffcf70' }
const CARD_TALL = 2.4
const SEEN_FROM = 13 // Nearer than this, a star is its card.

/** Always the same number, from 0 to 1, for a card. */
function chance(id: number, which: number) {
  let t = Math.imul(id ^ (which * 0x9e3779b1), 0x85ebca6b)
  t = Math.imul(t ^ (t >>> 13), 0xc2b2ae35)
  return ((t ^ (t >>> 16)) >>> 0) / 4294967296
}
const bell = (id: number, which: number) => chance(id, which) + chance(id, which + 1) - 1
const kindOf = (card: Entry) => (card.colors.length > 1 ? 'M' : card.colors || 'C')

/** Each color has an arm, with the most valuable cards nearest to the center. Gold cards are the center. */
function chart(cards: Entry[]) {
  const size = 16 + Math.sqrt(cards.length) * 1.5
  const kinds = new Map<string, Entry[]>()
  for (const card of cards) kinds.set(kindOf(card), [...kinds.get(kindOf(card)) ?? [], card])
  const places = new Map<number, THREE.Vector3>()
  for (const [kind, list] of kinds) {
    list.sort((a, b) => (b.eur ?? 0) - (a.eur ?? 0)).forEach((card, i) => {
      const share = Math.sqrt((i + 0.5) / list.length)
      const arm = ARMS.indexOf(kind)
      const r = kind === 'M' ? 2.5 + share * size * 0.2 : size * (0.24 + share * 0.76)
      const angle = arm < 0 ? chance(card.id, 1) * Math.PI * 2 : arm / 5 * Math.PI * 2 + r / size * 3.3 + bell(card.id, 2) * 0.42
      const height = (arm < 0 ? 0.12 : 0.05) * size * bell(card.id, 4) * (1.4 - r / size)
      places.set(card.id, new THREE.Vector3(Math.cos(angle) * r, height, Math.sin(angle) * r))
    })
  }
  const all = cards.map((c) => places.get(c.id)!)
  // Room for each card, so that they do not cover each other.
  for (let round = 0; round < 14 && all.length < 2000; round++) {
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const [dx, dz] = [all[j].x - all[i].x, all[j].z - all[i].z]
        const away = Math.hypot(dx, dz) || 0.001
        if (away >= CARD_TALL) continue
        const push = (CARD_TALL - away) / away / 2
        all[i].x -= dx * push; all[i].z -= dz * push
        all[j].x += dx * push; all[j].z += dz * push
      }
    }
  }
  return { size, places: all }
}

/** The shortest lines that join all the stars of a deck. */
function constellation(places: THREE.Vector3[]) {
  const lines: THREE.Vector3[] = []
  if (places.length > 500) return lines
  const left = places.slice(1).map((p) => ({ p, from: places[0], away: p.distanceToSquared(places[0]) }))
  while (left.length) {
    let best = 0
    for (let i = 1; i < left.length; i++) if (left[i].away < left[best].away) best = i
    const [{ p, from }] = left.splice(best, 1)
    lines.push(from, p)
    for (const other of left) {
      const away = other.p.distanceToSquared(p)
      if (away < other.away) { other.away = away; other.from = p }
    }
  }
  return lines
}

const POINT = `
attribute float size; attribute float lit; attribute vec3 tint;
uniform float ratio; varying vec3 vTint; varying float vLit;
void main() {
  vec4 at = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * at;
  gl_PointSize = clamp(size * ratio / -at.z, 1.5, 150.0 * ratio / 600.0);
  vTint = tint; vLit = lit;
}`
const LIGHTS = `
varying vec3 vTint; varying float vLit;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float halo = pow(max(0.0, 1.0 - d), 2.6);
  float core = smoothstep(0.34, 0.0, d);
  gl_FragColor = vec4(mix(vTint, vec3(1.0), core * 0.8) * (halo * 0.9 + core) * vLit, 1.0);
}`

interface Pilot {
  fly: (index: number) => void
  home: () => void
  light: (deck: string) => void
  pause: (on: boolean) => void
}

/** The collection as a galaxy. Every bright star is a card. */
export default function CardGalaxy({ currency, covered, onOpen, onClose }: {
  currency: Currency
  covered: boolean
  onOpen: (entry: Entry, list: Entry[]) => void
  onClose: () => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const label = useRef<HTMLDivElement>(null)
  const pilot = useRef<Pilot | null>(null)
  const [cards, setCards] = useState<Entry[] | null>(null)
  const [chosen, setChosen] = useState<number | null>(null)
  const [pointed, setPointed] = useState<number | null>(null)
  const [deck, setDeck] = useState('')
  const [q, setQ] = useState('')
  const [error, setError] = useState('')
  const open = useRef((_: number) => {})
  open.current = (index) => onOpen(cards![index], cards!)
  const decks = useMemo(() => [...new Set(cards?.map((c) => c.deck).filter((d) => d !== null))].sort(), [cards])

  useEffect(() => {
    api<Entry[]>('/collection/cards').then((found) => {
      if (found.length) setCards(found)
      else setError('There are no stars yet. Each card you add becomes one.')
    }).catch((e) => setError(e.message))
  }, [])

  useEffect(() => {
    if (!cards) return
    const element = canvas.current!
    const { size, places } = chart(cards)
    let stage: Stage
    let controls: OrbitControls
    let flight: { to: THREE.Vector3; eye: THREE.Vector3 } | null = null
    let selected: number | null = null
    let touched = false
    const loader = createLoader()

    try {
      stage = createStage(element, step)
    } catch {
      setError('This browser cannot show 3D. Turn on hardware acceleration in its settings.')
      return
    }
    const { scene, camera, renderer } = stage
    scene.background = new THREE.Color('#010103')
    const start = new THREE.Vector3(0, size * 1.0, size * 1.05).multiplyScalar(Math.max(1, 1.15 / camera.aspect))
    camera.position.copy(start)

    const uniforms = { ratio: { value: 1 } }
    const material = new THREE.ShaderMaterial({
      uniforms, vertexShader: POINT, fragmentShader: LIGHTS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    })
    const points = (count: number, fill: (i: number) => { at: THREE.Vector3; color: THREE.Color; size: number; lit: number }) => {
      const data = { position: new Float32Array(count * 3), tint: new Float32Array(count * 3), size: new Float32Array(count), lit: new Float32Array(count) }
      for (let i = 0; i < count; i++) {
        const p = fill(i)
        p.at.toArray(data.position, i * 3)
        p.color.toArray(data.tint, i * 3)
        data.size[i] = p.size
        data.lit[i] = p.lit
      }
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(data.position, 3))
      geometry.setAttribute('tint', new THREE.BufferAttribute(data.tint, 3))
      geometry.setAttribute('size', new THREE.BufferAttribute(data.size, 1))
      geometry.setAttribute('lit', new THREE.BufferAttribute(data.lit, 1))
      const mesh = new THREE.Points(geometry, material)
      mesh.frustumCulled = false
      scene.add(mesh)
      return geometry
    }
    // Dust, only to give the arms their shape.
    points(isSmall() ? 7000 : 18000, (i) => {
      const core = i % 9 === 0
      const r = core ? Math.abs(bell(i, 20)) * size * 0.3 : size * (0.12 + Math.sqrt(chance(i, 21)) * 1.05)
      const arm = i % 5
      const angle = core ? chance(i, 22) * 6.283 : arm / 5 * Math.PI * 2 + r / size * 3.3 + bell(i, 23) * (chance(i, 28) < 0.75 ? 0.42 : 1.2)
      const color = new THREE.Color(core ? '#ffd9a0' : LIGHT[ARMS[arm]])
      return {
        at: new THREE.Vector3(Math.cos(angle) * r, bell(i, 25) * size * (core ? 0.09 : 0.035), Math.sin(angle) * r),
        color, size: 0.16 + chance(i, 27) * 0.3, lit: core ? 0.7 : 0.75 * Math.min(1, 1.35 - r / size),
      }
    })
    const stars = points(cards.length, (i) => ({
      at: places[i], color: new THREE.Color(LIGHT[kindOf(cards[i])]), size: 1.3 + Math.log2(1 + (cards[i].eur ?? 0)) * 0.5, lit: 1,
    }))
    const haze = painted(128, 128, (pen) => {
      const light = pen.createRadialGradient(64, 64, 0, 64, 64, 64)
      for (const [at, power] of [[0, 1], [0.3, 0.55], [0.65, 0.14], [1, 0]]) light.addColorStop(at, `rgb(255 255 255 / ${power})`)
      pen.fillStyle = light
      pen.fillRect(0, 0, 128, 128)
    })
    // Clouds of light along the arms. They fade when someone goes in, so that the cards are clear.
    const clouds = [...ARMS].map((c) => new THREE.SpriteMaterial({
      map: haze, color: LIGHT[c], blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }))
    for (let i = 0; i < (isSmall() ? 45 : 90); i++) {
      const r = size * (0.16 + chance(i, 31) * 0.85)
      const angle = i % 5 / 5 * Math.PI * 2 + r / size * 3.3 + bell(i, 32) * 0.3
      const cloud = new THREE.Sprite(clouds[i % 5])
      cloud.position.set(Math.cos(angle) * r, bell(i, 34) * size * 0.03, Math.sin(angle) * r)
      cloud.scale.setScalar(size * (0.2 + chance(i, 36) * 0.24))
      scene.add(cloud)
    }
    const glow = painted(128, 128, (pen) => {
      const light = pen.createRadialGradient(64, 64, 0, 64, 64, 64)
      light.addColorStop(0, 'rgb(255 222 170 / 0.85)')
      light.addColorStop(0.35, 'rgb(255 190 120 / 0.22)')
      light.addColorStop(1, 'rgb(255 170 90 / 0)')
      pen.fillStyle = light
      pen.fillRect(0, 0, 128, 128)
    })
    const sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, blending: THREE.AdditiveBlending, depthWrite: false }))
    sun.scale.setScalar(size * 0.55)
    scene.add(sun)
    const joined = new THREE.LineSegments(new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: '#e3c795', transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false }))
    joined.frustumCulled = false
    scene.add(joined)

    controls = new OrbitControls(camera, element)
    controls.enableDamping = !isStill()
    controls.dampingFactor = 0.07
    controls.zoomToCursor = true
    controls.minDistance = 1.5
    controls.maxDistance = size * 4
    controls.autoRotateSpeed = 0.25
    controls.addEventListener('start', () => { flight = null; touched = true; controls.autoRotate = false; stage.wake() })
    controls.addEventListener('change', stage.wake)
    controls.autoRotate = !isStill()

    // Near stars turn into their cards.
    const corners = painted(244, 340, (pen) => {
      pen.fillStyle = '#000'
      pen.fillRect(0, 0, 244, 340)
      pen.fillStyle = '#fff'
      pen.beginPath()
      pen.roundRect(0, 0, 244, 340, 12)
      pen.fill()
    })
    const shown = new Map<number, THREE.Sprite>()
    const asked = new Set<number>()
    const most = isSmall() ? 16 : 36
    function bring() {
      // Cards in front of the chosen one, or right at the eyes, step aside.
      const front = selected === null ? 0 : Math.min(8, places[selected].distanceTo(camera.position) - 0.2)
      const near = places.map((p, i) => ({ i, away: p.distanceTo(camera.position) }))
        .filter((s) => s.away < SEEN_FROM && s.away > 0.8 && lit(s.i)).sort((a, b) => a.away - b.away).slice(0, most)
      const wanted = new Set(near.map((s) => s.i))
      for (const [i, sprite] of shown) {
        if (wanted.has(i)) continue
        scene.remove(sprite)
        sprite.material.map?.dispose()
        sprite.material.dispose()
        shown.delete(i)
        asked.delete(i)
      }
      for (const { i, away } of near.reverse()) {
        const sprite = shown.get(i)
        if (sprite) sprite.material.opacity = i !== selected && away < front ? 0 : Math.max(0, Math.min(1, (SEEN_FROM - away) / 4, away - 1.2))
        else if (!asked.has(i) && cards![i].image) {
          asked.add(i)
          loader.load(cards![i].image!, (map) => {
            const made = new THREE.Sprite(new THREE.SpriteMaterial({ map, alphaMap: corners, transparent: true, opacity: 0, depthWrite: false }))
            made.renderOrder = 1 // Over the stars: nothing covers a card.
            made.scale.set(CARD_TALL * 488 / 680, CARD_TALL, 1)
            made.position.copy(places[i])
            made.userData.index = i
            scene.add(made)
            shown.set(i, made)
            stage.wake()
          })
        }
      }
    }

    let only = ''
    const lit = (i: number) => !only || cards![i].deck === only
    function step(seconds: number) {
      let more = controls.autoRotate
      uniforms.ratio.value = renderer.domElement.height / (2 * Math.tan(camera.fov * Math.PI / 360)) * 0.8
      if (flight) {
        const share = ease(seconds, 2.2)
        controls.target.lerp(flight.to, share)
        camera.position.lerp(flight.eye, share)
        if (camera.position.distanceTo(flight.eye) < 0.02) flight = null
        more = true
      }
      if (controls.update(seconds)) more = true
      const depth = Math.min(1, Math.max(0, (camera.position.length() - size * 0.7) / (size * 0.6)))
      for (const cloud of clouds) cloud.opacity = 0.13 * depth * (only ? 0.35 : 1)
      sun.material.opacity = 0.35 + 0.65 * depth
      bring()
      name()
      return more
    }

    // Under the mouse, or the chosen one.
    let over: number | null = null
    const on = new THREE.Vector3()
    function name() {
      const element = label.current
      const which = over
      if (!element) return
      if (which === null) { element.style.opacity = '0'; return }
      on.copy(places[which]).project(camera)
      element.style.opacity = on.z < 1 ? '1' : '0'
      element.style.transform = `translate(${(on.x + 1) / 2 * innerWidth}px, ${(1 - on.y) / 2 * innerHeight}px)`
    }
    const ray = new THREE.Raycaster()
    function find(x: number, y: number, reach: number) {
      ray.setFromCamera(new THREE.Vector2((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2), camera)
      const [hit] = ray.intersectObjects([...shown.values()].filter((s) => s.material.opacity > 0.3))
      if (hit) return hit.object.userData.index as number
      let best: number | null = null
      let least = reach
      places.forEach((p, i) => {
        if (!lit(i)) return
        on.copy(p).project(camera)
        const away = Math.hypot((on.x + 1) / 2 * innerWidth - x, (1 - on.y) / 2 * innerHeight - y)
        if (on.z < 1 && away < least) { least = away; best = i }
      })
      return best
    }
    function fly(index: number) {
      slide(0.6)
      selected = index
      over = null
      setPointed(null)
      setChosen(index)
      touched = true
      controls.autoRotate = false
      // From the side it is seen from now, close enough to read it.
      const side = camera.position.clone().sub(places[index]).setY(0).normalize()
      if (!side.lengthSq()) side.set(0, 0, 1)
      flight = { to: places[index].clone(), eye: places[index].clone().addScaledVector(side, 4.6 * Math.max(1, 0.75 / camera.aspect)).add(new THREE.Vector3(0, 0.5, 0)) }
      stage.wake()
    }
    pilot.current = {
      fly,
      home() {
        selected = null
        setChosen(null)
        flight = { to: new THREE.Vector3(), eye: start.clone() }
        controls.autoRotate = !isStill()
        stage.wake()
      },
      light(name) {
        only = name
        const values = stars.getAttribute('lit') as THREE.BufferAttribute
        cards.forEach((_, i) => values.setX(i, lit(i) ? 1 : 0.07))
        values.needsUpdate = true
        joined.geometry.dispose()
        joined.geometry = new THREE.BufferGeometry().setFromPoints(name ? constellation(places.filter((_, i) => lit(i))) : [])
        stage.wake()
      },
      pause: stage.pause,
    }

    let press: { x: number; y: number } | null = null
    const down = (e: PointerEvent) => { press = e.isPrimary ? { x: e.clientX, y: e.clientY } : null }
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons) return
      const found = find(e.clientX, e.clientY, 16)
      if (found === over) return
      over = found
      element.style.cursor = found === null ? 'grab' : 'pointer'
      setPointed(found)
      stage.wake()
    }
    const up = (e: PointerEvent) => {
      if (!press || Math.hypot(e.clientX - press.x, e.clientY - press.y) > 7) return
      const found = find(e.clientX, e.clientY, e.pointerType === 'mouse' ? 16 : 28)
      if (found === null) return
      // The one already in front opens. Any other is flown to.
      if (found === selected && places[found].distanceTo(camera.position) < SEEN_FROM) open.current(found)
      else fly(found)
    }
    element.addEventListener('pointerdown', down)
    element.addEventListener('pointermove', move)
    element.addEventListener('pointerup', up)
    // Turns slowly again after a while alone, if nobody has gone anywhere.
    const idle = setInterval(() => {
      if (!touched && !isStill()) controls.autoRotate = true
      touched = touched && selected !== null
      if (controls.autoRotate) stage.wake()
    }, 20_000)
    stage.wake()
    return () => {
      clearInterval(idle)
      pilot.current = null
      controls.dispose()
      loader.close()
      corners.dispose()
      stage.close()
    }
  }, [cards])

  useEffect(() => pilot.current?.pause(covered), [covered, cards])

  function search(text: string, sure: boolean) {
    setQ(text)
    const wanted = text.trim().toLowerCase()
    if (!wanted || !cards) return
    // While typing, only a whole name counts, as when one is picked from the list.
    const names = cards.map((c) => [c.name.toLowerCase(), c.name_es?.toLowerCase() ?? ''])
    let found = names.findIndex((n) => n.includes(wanted))
    if (found < 0 && sure) found = names.findIndex((n) => n.some((x) => x.includes(wanted)))
    if (found < 0) { if (sure) setError('None of your cards has that name.'); return }
    setError('')
    if (deck && cards[found].deck !== deck) { setDeck(''); pilot.current?.light('') }
    pilot.current?.fly(found)
  }

  const nameOf = (card: Entry) => (card.lang === 'es' && card.name_es) || card.name
  const card = chosen === null ? null : cards?.[chosen]
  const hint = pointed === null ? null : cards?.[pointed]
  return (
    <FullView id="card-galaxy" label="Galaxy of your collection" onClose={onClose}>
      <canvas ref={canvas} />
      <div className="star-name" ref={label} aria-hidden="true">{hint && <><b>{nameOf(hint)}</b> {money(hint[currency], currency)}</>}</div>
      <nav className="view-bar">
        {cards && <>
          <form onSubmit={(e) => { e.preventDefault(); search(q, true) }}>
            <input type="search" list="star-names" aria-label="Fly to a card" placeholder="Fly to a card" value={q}
              onChange={(e) => search(e.target.value, false)} />
            <datalist id="star-names">{[...new Set(cards.map(nameOf))].map((n) => <option key={n} value={n} />)}</datalist>
          </form>
          {decks.length > 0 && <select aria-label="Light a deck" value={deck} onChange={(e) => {
            setDeck(e.target.value)
            pilot.current?.light(e.target.value)
            pilot.current?.home()
          }}>
            <option value="">Every deck</option>
            {decks.map((d) => <option key={d}>{d}</option>)}
          </select>}
          <button onClick={() => pilot.current?.home()}>Whole galaxy</button>
        </>}
        <button onClick={onClose}>Close</button>
      </nav>
      {error ? <p className="view-note error" role="alert">{error}</p>
        : !cards ? <p className="view-note waiting" role="status">Lighting the stars<i /><i /><i /></p>
          : card ? (
            <div className="view-note">
              <p className="view-name">{nameOf(card)}</p>
              <p>{money(card[currency], currency)}{card.deck ? `, in ${card.deck}` : ', single'}</p>
              <button className="primary" onClick={() => open.current(chosen!)}>Open the card</button>
            </div>
          ) : <p className="view-note">{deck ? `${plural(cards.filter((c) => c.deck === deck).length, 'star')} in ${deck}. ` : ''}
            {isSmall() ? 'Tap a star to fly to it. Pinch to go in, drag to turn.' : 'Click a star to fly to it. Use the wheel to go in, drag to turn.'}
            {!deck && ' Bigger stars are worth more.'}</p>}
    </FullView>
  )
}
