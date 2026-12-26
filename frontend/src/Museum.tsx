import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { api, money, plural, type Currency, type Entry } from './api'
import { FullView } from './FullView'
import { isStill } from './motion'
import { slide } from './sound'
import { createLoader, createStage, ease, isSmall, painted, type Stage } from './stage'
import { artOf } from './World'

// Meters.
const WIDE = 11
const TALL = 5
const EACH = 4.4 // wall for one picture
const DOOR = 3
const DOOR_TALL = 3.5
const EYES = 1.65
const ART_TALL = 1.9
const ART_WIDE = 2.7
const HUNG = 2.15
const TOUR = 8000

interface Room { name: string; works: Entry[]; from: number; to: number } // from and to: along the way in
interface Work { entry: Entry; x: number; z: number; room: number }
interface Guide {
  room: (index: number) => void
  work: (index: number) => void
  pause: (on: boolean) => void
}

/** A room for each artist with several works, the most collected first. The others share rooms. */
function plan(cards: Entry[]): { rooms: Room[]; works: Work[] } {
  const artists = new Map<string, Entry[]>()
  const seen = new Set<string>()
  for (const card of cards) {
    if (!card.image) continue
    const picture = artOf(card.image).split('?')[0]
    if (seen.has(picture)) continue
    seen.add(picture)
    const name = card.artist || 'Unknown artist'
    artists.set(name, [...artists.get(name) ?? [], card])
  }
  const several = [...artists].filter(([, works]) => works.length > 1).sort((a, b) => b[1].length - a[1].length)
  const single = [...artists].filter(([, works]) => works.length === 1).flatMap(([, works]) => works)
  const named = several.map(([name, works]) => ({ name, works }))
  for (let i = 0; i < single.length; i += 14) {
    named.push({ name: i || single.length > 14 ? `More artists ${i / 14 + 1}` : 'More artists', works: single.slice(i, i + 14) })
  }
  let at = 0
  const rooms = named.map(({ name, works }) => {
    const from = at
    at += Math.ceil(works.length / 2) * EACH + 2.6
    return { name, works, from, to: at }
  })
  const works = rooms.flatMap((room, r) => room.works.map((entry, i) => ({
    entry, room: r, x: i % 2 ? WIDE / 2 : -WIDE / 2, z: -(room.from + 1.3 + (Math.floor(i / 2) + 0.5) * EACH),
  })))
  return { rooms, works }
}

function build(stage: Stage, rooms: Room[], works: Work[]) {
  const { scene } = stage
  const loader = createLoader()
  scene.background = new THREE.Color('#040303')
  scene.fog = new THREE.Fog('#040303', 14, 46)
  const flat = (color: string, more: THREE.MeshBasicMaterialParameters = {}) => new THREE.MeshBasicMaterial({ color, ...more })
  const length = rooms[rooms.length - 1].to

  // Light painted on the walls: darker towards the ceiling and the floor.
  const wash = painted(4, 128, (pen) => {
    const light = pen.createLinearGradient(0, 0, 0, 128)
    for (const [at, color] of [[0, '#0b0908'], [0.45, '#2a231d'], [0.7, '#241e19'], [1, '#0d0b09']] as const) light.addColorStop(at, color)
    pen.fillStyle = light
    pen.fillRect(0, 0, 4, 128)
  })
  const spot = painted(128, 128, (pen) => {
    const light = pen.createRadialGradient(64, 56, 4, 64, 64, 64)
    light.addColorStop(0, 'rgb(255 214 150 / 0.5)')
    light.addColorStop(0.5, 'rgb(255 200 130 / 0.16)')
    light.addColorStop(1, 'rgb(255 200 130 / 0)')
    pen.fillStyle = light
    pen.fillRect(0, 0, 128, 128)
  })
  const wall = flat('#ffffff', { map: wash })
  const gold = flat('#b8955c')
  const dark = flat('#080706')
  const glow = flat('#ffffff', { map: spot, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: true })
  const add = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number, turn = 0, into: THREE.Object3D = scene) => {
    const mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(x, y, z)
    mesh.rotation.y = turn
    into.add(mesh)
    return mesh
  }

  // The floor is polished: under it hangs a second copy of every picture, upside down.
  const floor = add(new THREE.PlaneGeometry(WIDE, length), flat('#0a0807', { transparent: true, opacity: 0.84 }), 0, 0, -length / 2)
  floor.rotation.x = -Math.PI / 2
  const ceiling = add(new THREE.PlaneGeometry(WIDE, length), dark, 0, TALL, -length / 2)
  ceiling.rotation.x = Math.PI / 2
  for (const side of [-1, 1]) {
    add(new THREE.PlaneGeometry(length, TALL), wall, side * WIDE / 2, TALL / 2, -length / 2, -side * Math.PI / 2)
    add(new THREE.BoxGeometry(0.02, 0.025, length), gold, side * (WIDE / 2 - 0.01), 0.14, -length / 2)
    add(new THREE.BoxGeometry(0.03, 0.02, length), flat('#ffdfa8'), side * (WIDE / 2 - 0.35), TALL - 0.02, -length / 2)
  }

  // Walls between rooms, with a door. The name of the next artist is beside it.
  const flank = (WIDE - DOOR) / 2
  const title = (room: Room) => painted(1024, 512, (pen) => {
    pen.fillStyle = '#ece5d8'
    let size = 118
    const font = () => { pen.font = `400 ${size}px "Bodoni Moda Variable", serif` }
    const lines = room.name.split(' ').reduce<string[]>((all, word) => {
      font()
      const last = all[all.length - 1]
      if (last !== undefined && pen.measureText(`${last} ${word}`).width < 980) all[all.length - 1] = `${last} ${word}`
      else all.push(word)
      return all
    }, [])
    while (size > 40 && (lines.some((l) => pen.measureText(l).width > 1000) || lines.length * size * 1.05 > 370)) { size -= 6; font() }
    lines.forEach((l, i) => pen.fillText(l, 6, 20 + size * (i + 0.85) * 1.05, 1010))
    pen.fillStyle = '#e3c795'
    pen.font = '350 46px "Jost Variable", sans-serif'
    pen.fillText(plural(room.works.length, 'work'), 8, 20 + lines.length * size * 1.05 + 72)
  })
  rooms.forEach((room, i) => {
    const z = -room.from
    if (i) {
      for (const side of [-1, 1]) {
        add(new THREE.BoxGeometry(flank, TALL, 0.3), wall, side * (DOOR + flank) / 2, TALL / 2, z)
        add(new THREE.BoxGeometry(0.04, DOOR_TALL, 0.34), gold, side * DOOR / 2, DOOR_TALL / 2, z)
      }
      add(new THREE.BoxGeometry(DOOR, TALL - DOOR_TALL, 0.3), wall, 0, (TALL + DOOR_TALL) / 2, z)
      add(new THREE.BoxGeometry(DOOR, 0.04, 0.34), gold, 0, DOOR_TALL, z)
      add(new THREE.PlaneGeometry(3.4, 1.7), flat('#ffffff', { map: title(room), transparent: true }), -(DOOR + flank) / 2, 2.4, z + 0.17)
    }
  })
  add(new THREE.PlaneGeometry(WIDE, TALL), wall, 0, TALL / 2, 0, Math.PI)
  add(new THREE.PlaneGeometry(WIDE, TALL), wall, 0, TALL / 2, -length)

  // Pictures. Their images arrive when someone comes near, and leave with them.
  const plaque = ({ entry }: Work) => painted(512, 128, (pen) => {
    pen.textAlign = 'center'
    pen.fillStyle = '#ece5d8'
    pen.font = '400 44px "Bodoni Moda Variable", serif'
    pen.fillText((entry.lang === 'es' && entry.name_es) || entry.name, 256, 48, 500)
    pen.fillStyle = '#bfae90'
    pen.font = '350 30px "Jost Variable", sans-serif'
    pen.fillText(entry.artist || 'Unknown artist', 256, 96, 500)
  })
  const unit = new THREE.PlaneGeometry(1, 1)
  const box = new THREE.BoxGeometry(1, 1, 0.07)
  const spots = new THREE.PlaneGeometry(4.6, 4.4)
  const pools = new THREE.PlaneGeometry(3.6, 2.4)
  const pictures = works.map((work, index) => {
    const group = new THREE.Group()
    group.position.set(work.x, 0, work.z)
    group.rotation.y = work.x < 0 ? Math.PI / 2 : -Math.PI / 2
    group.visible = false
    scene.add(group)
    add(spots, glow, 0, HUNG + 0.1, 0.012, 0, group)
    const pool = add(pools, glow, 0, 0.012, 1.3, 0, group)
    pool.rotation.x = -Math.PI / 2
    return { ...work, index, group, art: null as THREE.Mesh | null, asked: false, own: [] as THREE.MeshBasicMaterial[] }
  })
  type Picture = (typeof pictures)[number]

  function hang(picture: Picture) {
    picture.asked = true
    loader.load(artOf(picture.entry.image!), (texture) => {
      const image = texture.image as HTMLImageElement
      const scale = Math.min(ART_WIDE / image.width, ART_TALL / image.height)
      const [w, h] = [image.width * scale, image.height * scale]
      if (!picture.asked) return texture.dispose()
      const label = plaque(picture)
      const material = flat('#ffffff', { map: texture, side: THREE.DoubleSide })
      const text = flat('#ffffff', { map: label, transparent: true })
      picture.own = [material, text]
      const sized = (geometry: THREE.BufferGeometry, m: THREE.Material, z: number, extra: number, under: boolean) => {
        const mesh = add(geometry, m, 0, under ? -HUNG : HUNG, z, 0, picture.group)
        mesh.scale.set(w + extra, (h + extra) * (under ? -1 : 1), 1)
        return mesh
      }
      sized(box, dark, 0.035, 0.2, false)
      sized(unit, gold, 0.073, 0.05, false)
      picture.art = sized(unit, material, 0.078, 0, false)
      picture.art.userData.index = picture.index
      sized(unit, material, 0.078, 0, true)
      add(unit, text, 0, HUNG - h / 2 - 0.36, 0.015, 0, picture.group).scale.set(1.5, 0.375, 1)
      stage.wake()
    })
  }
  function takeDown(picture: Picture) {
    picture.asked = false
    if (!picture.art) return
    picture.art = null
    // The light on the wall and on the floor stays.
    picture.group.remove(...picture.group.children.slice(2))
    for (const material of picture.own) { material.map?.dispose(); material.dispose() }
  }
  return {
    length, floor,
    arts: () => pictures.flatMap((p) => (p.art && p.group.visible ? [p.art] : [])),
    near(z: number) {
      const far = [...pictures].sort((a, b) => Math.abs(b.z - z) - Math.abs(a.z - z)) // The nearest is loaded first.
      for (const picture of far) {
        const away = Math.abs(picture.z - z)
        picture.group.visible = away < 46
        if (away < 26 && !picture.asked) hang(picture)
        if (away > 60 && picture.asked) takeDown(picture)
      }
    },
    close: loader.close,
  }
}

/** The art of the collection on the walls of a building to walk through. */
export default function Museum({ currency, covered, onOpen, onClose }: {
  currency: Currency
  covered: boolean // a card is open on top
  onOpen: (entry: Entry, list: Entry[]) => void
  onClose: () => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const guide = useRef<Guide | null>(null)
  const [museum, setMuseum] = useState<ReturnType<typeof plan> | null>(null)
  const [room, setRoom] = useState(0)
  const [at, setAt] = useState<number | null>(null) // the picture in front
  const [tour, setTour] = useState(false)
  const [moved, setMoved] = useState(false)
  const [error, setError] = useState('')
  const open = useRef((_: number) => {})
  open.current = (index) => onOpen(museum!.works[index].entry, museum!.works.map((w) => w.entry))

  useEffect(() => {
    Promise.all([api<Entry[]>('/collection/cards'), document.fonts.load('400 40px "Bodoni Moda Variable"'),
      document.fonts.load('350 40px "Jost Variable"')])
      .then(([cards]) => {
        const made = plan(cards)
        if (made.works.length) setMuseum(made)
        else setError('There are no pictures to hang yet. Add some cards first.')
      }).catch((e) => setError(e.message))
  }, [])

  useEffect(() => {
    if (!museum) return
    const { rooms, works } = museum
    const element = canvas.current!
    const me = { x: 0, z: -1, yaw: 0, tip: 0 }
    let way: { x: number; z: number }[] = [] // where to walk, one door after another
    let facing: number | null = null
    let tipping = false
    const keys = new Set<string>()
    let shownRoom = -1
    let shownWork: number | null = null
    let lastNear = NaN
    let place: ReturnType<typeof build>
    let stage: Stage

    const step = (seconds: number) => {
      const turnBy = (keys.has('ArrowLeft') ? 1 : 0) - (keys.has('ArrowRight') ? 1 : 0)
      const ahead = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0)
      const aside = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0)
      let more = false
      if (turnBy) { me.yaw += turnBy * seconds * 1.7; facing = null; more = true }
      if (ahead || aside) {
        way = []
        facing = null
        const pace = seconds * 4.2 / Math.hypot(ahead, aside)
        walk((-Math.sin(me.yaw) * ahead + Math.cos(me.yaw) * aside) * pace, (-Math.cos(me.yaw) * ahead - Math.sin(me.yaw) * aside) * pace)
        more = true
      }
      if (way.length) {
        if (isStill()) { Object.assign(me, way[way.length - 1]); way = [] } else {
          let left = 0
          let from: { x: number; z: number } = me
          for (const p of way) { left += Math.hypot(p.x - from.x, p.z - from.z); from = p }
          let pace = Math.min(left, seconds * Math.min(left > 30 ? left / 3 : 5, left * 2.4 + 0.25))
          while (way.length && pace > 0) {
            const [dx, dz] = [way[0].x - me.x, way[0].z - me.z]
            const away = Math.hypot(dx, dz)
            if (away <= pace + 0.005) { me.x = way[0].x; me.z = way[0].z; pace -= away; way.shift() } else {
              me.x += dx / away * pace
              me.z += dz / away * pace
              pace = 0
            }
          }
        }
        more = true
      }
      if (facing !== null) {
        const turn = Math.atan2(Math.sin(facing - me.yaw), Math.cos(facing - me.yaw))
        me.yaw += turn * ease(seconds, 2.6)
        if (Math.abs(turn) < 0.002) { me.yaw = facing; facing = null } else more = true
      }
      if (tipping) {
        me.tip -= me.tip * ease(seconds, 3)
        if (Math.abs(me.tip) < 0.002) { me.tip = 0; tipping = false } else more = true
      }
      stage.camera.position.set(me.x, EYES + (HUNG - EYES) * 0.45, me.z)
      stage.camera.rotation.set(me.tip, me.yaw, 0, 'YXZ')
      if (!(Math.abs(me.z - lastNear) < 1)) { lastNear = me.z; place.near(me.z) }

      const inside = Math.max(0, rooms.findIndex((r) => -me.z < r.to))
      if (inside !== shownRoom) setRoom(shownRoom = inside)
      if (!way.length) {
        const front = works.findIndex((w) => Math.abs(w.z - me.z) < 1.3 && Math.abs(w.x - me.x) < WIDE - 1
          && Math.sin(me.yaw) * -Math.sign(w.x) > 0.8)
        const seen = front < 0 ? null : front
        if (seen !== shownWork) setAt(shownWork = seen)
      } else if (shownWork !== null) setAt(shownWork = null)
      return more
    }

    /** Walls stop the way, and doors let through. */
    function walk(dx: number, dz: number) {
      const side = WIDE / 2 - 0.7
      const z = Math.max(-place.length + 0.7, Math.min(-0.7, me.z + dz))
      const wall = rooms.slice(1).map((r) => -r.from).find((w) => Math.abs(z - w) < 0.55 || (z - w) * (me.z - w) < 0)
      if (wall === undefined) { me.z = z; me.x = Math.max(-side, Math.min(side, me.x + dx)); return }
      const door = DOOR / 2 - 0.4
      if (Math.abs(me.x) <= door) { me.z = z; me.x = Math.max(-door, Math.min(door, me.x + dx)) }
      else me.x = Math.max(-side, Math.min(side, me.x + dx))
    }
    function go(x: number, z: number, yaw: number | null) {
      const low = Math.min(me.z, z)
      const high = Math.max(me.z, z)
      const doors = rooms.slice(1).map((r) => ({ x: 0, z: -r.from })).filter((d) => d.z > low && d.z < high)
      if (z > me.z) doors.reverse()
      way = [...doors, { x, z }]
      facing = yaw
      tipping = yaw !== null
      stage.wake()
    }
    const visit = (index: number) => {
      const work = works[index]
      slide(0.5)
      // Back enough to see all of it, also on a narrow screen.
      const back = Math.min(WIDE - 1.4, Math.max(2.9, 1.65 / (Math.tan(Math.PI / 6) * stage.camera.aspect)))
      go(work.x - Math.sign(work.x) * back, work.z, work.x < 0 ? Math.PI / 2 : -Math.PI / 2)
    }

    try {
      stage = createStage(element, step)
    } catch {
      setError('This browser cannot show 3D. Turn on hardware acceleration in its settings.')
      return
    }
    if (isSmall()) stage.camera.fov = 72
    stage.camera.updateProjectionMatrix()
    place = build(stage, rooms, works)
    stage.wake()
    guide.current = {
      room(index) {
        // Straight there, without crossing the whole building.
        Object.assign(me, { x: 0, z: -rooms[index].from - (index ? 0.4 : 1), yaw: 0, tip: 0 })
        way = []
        facing = null
        stage.wake()
      },
      work: visit,
      pause: stage.pause,
    }

    let held: { x: number; y: number; far: boolean } | null = null
    const ray = new THREE.Raycaster()
    const down = (e: PointerEvent) => { held = { x: e.clientX, y: e.clientY, far: false }; element.setPointerCapture(e.pointerId) }
    const drag = (e: PointerEvent) => {
      if (!held) return
      const [dx, dy] = [e.clientX - held.x, e.clientY - held.y]
      if (!held.far && Math.hypot(dx, dy) < 7) return
      held = { x: e.clientX, y: e.clientY, far: true }
      facing = null
      tipping = false
      me.yaw += dx * 0.0042
      me.tip = Math.max(-0.7, Math.min(0.7, me.tip + dy * 0.0035))
      stage.wake()
    }
    const up = (e: PointerEvent) => {
      const click = held && !held.far
      held = null
      if (!click) return
      setMoved(true)
      setTour(false)
      ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2), stage.camera)
      const [hit] = ray.intersectObjects([...place.arts(), place.floor])
      if (!hit || hit.distance > 40) return
      if (hit.object === place.floor) {
        const inside = rooms.find((r) => -hit.point.z < r.to)!
        const z = Math.max(-inside.to + 0.8, Math.min(-inside.from - 0.8, hit.point.z))
        go(Math.max(-WIDE / 2 + 0.9, Math.min(WIDE / 2 - 0.9, hit.point.x)), z, null)
      } else if (hit.object.userData.index === shownWork) open.current(shownWork!)
      else visit(hit.object.userData.index)
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      way = []
      const by = -Math.sign(e.deltaY) * 0.55
      walk(-Math.sin(me.yaw) * by, -Math.cos(me.yaw) * by)
      stage.wake()
    }
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('select, input') || document.querySelector('#holder')
      if (e.type === 'keyup') keys.delete(e.code)
      else if (!typing && !e.ctrlKey && !e.metaKey && /^(Arrow(Up|Down|Left|Right)|Key[WASD])$/.test(e.code)) {
        e.preventDefault()
        keys.add(e.code)
        setMoved(true)
        setTour(false)
        stage.wake()
      }
    }
    const blur = () => keys.clear()
    element.addEventListener('pointerdown', down)
    element.addEventListener('pointermove', drag)
    element.addEventListener('pointerup', up)
    element.addEventListener('pointercancel', () => { held = null })
    element.addEventListener('wheel', wheel, { passive: false })
    addEventListener('keydown', key)
    addEventListener('keyup', key)
    addEventListener('blur', blur)
    return () => {
      removeEventListener('keydown', key)
      removeEventListener('keyup', key)
      removeEventListener('blur', blur)
      guide.current = null
      place.close()
      stage.close()
    }
  }, [museum])

  useEffect(() => guide.current?.pause(covered), [covered, museum])

  // The tour stops for a while at each picture.
  const next = useRef(0)
  if (at !== null) next.current = at + 1
  const step = (by: number) => {
    const count = museum!.works.length
    const from = at ?? (by > 0 ? museum!.works.findIndex((w) => w.room === room) - 1 : museum!.works.findIndex((w) => w.room === room) + 1)
    guide.current?.work((from + by + count) % count)
    setMoved(true)
  }
  useEffect(() => {
    if (!tour || !museum || covered) return
    const walk = () => guide.current?.work(next.current++ % museum.works.length)
    walk()
    const timer = setInterval(walk, TOUR)
    return () => clearInterval(timer)
  }, [tour, museum, covered])

  const work = at === null ? null : museum?.works[at].entry
  return (
    <FullView id="museum" label="Museum" onClose={onClose}>
      <canvas ref={canvas} />
      <nav className="view-bar">
        {museum && <>
          <select aria-label="Room" value={room} onChange={(e) => {
            setTour(false)
            next.current = museum.works.findIndex((w) => w.room === Number(e.target.value))
            guide.current?.room(Number(e.target.value))
            e.target.blur()
          }}>
            {museum.rooms.map((r, i) => <option key={i} value={i}>{r.name} ({r.works.length})</option>)}
          </select>
          <button onClick={() => { setTour(false); step(-1) }}>Previous</button>
          <button onClick={() => { setTour(false); step(1) }}>Next</button>
          <button aria-pressed={tour} onClick={() => { setMoved(true); setTour(!tour) }}>{tour ? 'Stop the tour' : 'Guided tour'}</button>
        </>}
        <button onClick={onClose}>Close</button>
      </nav>
      {error ? <p className="view-note error" role="alert">{error}</p>
        : !museum ? <p className="view-note waiting" role="status">Hanging the pictures<i /><i /><i /></p>
          : work ? (
            <div className="view-note">
              <p className="view-name">{(work.lang === 'es' && work.name_es) || work.name}</p>
              <p>Art by {work.artist || 'an unknown artist'}, {money(work[currency], currency)}</p>
              <button className="primary" onClick={() => open.current(at!)}>Open the card</button>
            </div>
          ) : !moved && (
            <p className="view-note">{isSmall() ? 'Tap a picture or the floor to walk there. Drag to look around.'
              : 'Click a picture or the floor to walk there, or use the arrow keys. Drag to look around.'}</p>
          )}
    </FullView>
  )
}
