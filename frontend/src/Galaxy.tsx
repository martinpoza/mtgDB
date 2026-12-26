import { useEffect, useRef } from 'react'
import { isStill } from './motion'

// One arm for each color of mana, as RGB from 0 to 1.
const ARMS: [string, number[]][] = [
  ['W', [1, 0.88, 0.64]], ['U', [0.3, 0.6, 1]], ['B', [0.66, 0.5, 0.88]], ['R', [1, 0.36, 0.22]], ['G', [0.32, 0.86, 0.52]],
]
const CORE = 5
const SKY = 6

const VERTEX = `
precision highp float;
attribute vec4 place;  // radius, angle, height, size
attribute vec4 look;   // color, which arm it belongs to
attribute float soft;  // 1 for dust, 0 for stars
uniform float time, scroll, aspect, scale, push;
uniform vec2 mouse, center;
uniform float glow[7];
varying vec4 color;
varying float dust;
void main() {
  int arm = int(look.w + 0.5);
  vec3 p;
  if (arm == 6) {
    p = vec3(place.xy, place.z);
    p.xy += mouse * 0.03 * place.z;
    gl_Position = vec4(p.x, p.y + scroll * 0.12 * place.z, 0.0, 1.0);
  } else {
    float angle = place.y + time * 0.022;
    p = vec3(cos(angle) * place.x, place.z, sin(angle) * place.x);
    // The mouse turns the whole galaxy; scrolling turns it to face you.
    float turn = mouse.x * 0.16, tilt = 0.5 - mouse.y * 0.13 + scroll * 0.75, roll = -0.3;
    p.xz = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * p.xz;
    p.yz = mat2(cos(tilt), sin(tilt), -sin(tilt), cos(tilt)) * p.yz;
    p.xy = mat2(cos(roll), sin(roll), -sin(roll), cos(roll)) * p.xy;
    float near = 2.1 / (3.0 - p.z);
    vec2 at = p.xy * near * scale;
    at = vec2(at.x / aspect, at.y) + center;
    gl_Position = vec4(at, 0.0, 1.0);
    p.z = near;
  }
  // Stars drift away from the pointer.
  vec2 away = (gl_Position.xy - mouse) * vec2(aspect, 1.0);
  float d = dot(away, away);
  gl_Position.xy += normalize(away + 0.0001) / vec2(aspect, 1.0) * 0.075 * exp(-d * 22.0) * push * (1.0 - soft * 0.6);
  float lit = exp(-d * 9.0) * push * 0.7;
  float twinkle = 0.85 + 0.15 * sin(time * 1.3 + place.y * 40.0);
  color = vec4(look.rgb, glow[arm] * (twinkle + lit));
  dust = soft;
  gl_PointSize = place.w * (arm == 6 ? 1.0 : p.z);
}`
const FRAGMENT = `
precision mediump float;
varying vec4 color;
varying float dust;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float light = dust > 0.5 ? (1.0 - d) * (1.0 - d) * 0.06 : pow(1.0 - d, 1.6);
  gl_FragColor = vec4(color.rgb * color.a * light, 1.0);
}`

/** Position, color and softness of every point. The same seed always gives the same sky. */
function build(stars: number, unit: number) {
  let seed = 7
  const random = () => { // mulberry32
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const bell = () => (random() + random() + random() + random() - 2) / 2
  const data: number[] = []
  const add = (r: number, a: number, h: number, size: number, rgb: number[], arm: number, soft = 0) =>
    data.push(r, a, h, size * unit, rgb[0], rgb[1], rgb[2], arm, soft)
  const tint = (rgb: number[], white: number, power: number) => rgb.map((v) => (v + (1 - v) * white) * power)

  const onArm = (soft: boolean) => {
    const arm = Math.floor(random() * 5)
    const r = 0.2 + 1.25 * Math.pow(random(), 0.8)
    const spread = bell() * (soft ? 0.5 : random() < 0.72 ? 0.34 : 1.1)
    const angle = (arm / 5) * Math.PI * 2 + Math.log(r / 0.2) * 1.75 + spread
    const fade = Math.min(1, (1.55 - r) * 1.6)
    if (soft) return add(r, angle, bell() * 0.05, 60 + random() * 110, tint(ARMS[arm][1], 0, fade), arm, 1)
    const bright = random() < 0.03
    add(r, angle, bell() * 0.07 * (1.6 - r * 0.6), bright ? 4.5 + random() * 4 : 1.5 + random() * 1.9,
      tint(ARMS[arm][1], bright ? 0.6 : random() * 0.55, fade * (0.5 + random() * 0.75)), arm)
  }
  for (let i = 0; i < stars * 0.03; i++) onArm(true)
  for (let i = 0; i < stars * 0.8; i++) onArm(false)
  for (let i = 0; i < stars * 0.14; i++) {
    const r = Math.abs(bell()) * 0.55
    add(r, random() * 6.283, bell() * 0.3 * Math.exp(-r * 4), 1.2 + random() * 1.6,
      tint([1, 0.86, 0.68], random() * 0.6, 0.4 + random() * 0.6), CORE)
  }
  for (let i = 0; i < 34; i++) add(Math.abs(bell()) * 0.2, random() * 6.283, 0, 160 + random() * 160, [1, 0.84, 0.66], CORE, 1)
  for (let i = 0; i < stars * 0.045; i++) {
    add(random() * 2.2 - 1.1, random() * 2.2 - 1.1, random(), 1 + random() * 1.6, tint([0.75, 0.85, 1], random(), 0.2 + random() * 0.6), SKY)
  }
  return new Float32Array(data)
}

/** How bright each arm shines: its share of the collection, or only the colors in focus. */
function brightness(counts: Record<string, number> | undefined, focus: string) {
  const most = Math.max(1, ...ARMS.map(([c]) => counts?.[c] ?? 0))
  const owned = ARMS.some(([c]) => counts?.[c])
  const arms = ARMS.map(([c]) => {
    if (focus) return focus.includes(c) ? 1.25 : 0.13
    return owned ? 0.38 + 0.72 * Math.sqrt((counts?.[c] ?? 0) / most) : 0.75
  })
  return [...arms, focus ? 0.8 : 1.2, 0.9]
}

/** A galaxy with one arm for each color of mana, which follows the mouse. */
export function Galaxy({ counts, focus, panel, paused }: {
  counts: Record<string, number> | undefined
  focus: string
  panel: boolean // Whether the side panel covers part of the page.
  paused: boolean // Something covers all of it.
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const wanted = useRef(brightness(counts, focus))
  const repaint = useRef(() => {})
  const covered = useRef(panel)
  const hidden = useRef(paused)
  const restart = useRef(() => {})
  useEffect(() => { hidden.current = paused; restart.current() }, [paused])

  useEffect(() => {
    wanted.current = brightness(counts, focus)
    covered.current = panel
    repaint.current()
  }, [counts, focus, panel])

  useEffect(() => {
    const element = canvas.current!
    const gl = element.getContext('webgl', { alpha: false, antialias: false, depth: false })
    if (!gl) return // The page stays black.
    const program = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader))
      gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
    gl.useProgram(program)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.clearColor(0, 0, 0, 1)

    const ratio = Math.min(devicePixelRatio || 1, 2)
    const points = build(innerWidth < 760 ? 16000 : 38000, ratio)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW)
    let offset = 0
    for (const [name, length] of [['place', 4], ['look', 4], ['soft', 1]] as const) {
      const at = gl.getAttribLocation(program, name)
      gl.enableVertexAttribArray(at)
      gl.vertexAttribPointer(at, length, gl.FLOAT, false, 36, offset)
      offset += length * 4
    }
    const uniform = Object.fromEntries(['time', 'scroll', 'aspect', 'scale', 'push', 'mouse', 'center', 'glow']
      .map((n) => [n, gl.getUniformLocation(program, n)]))

    const glow = [...wanted.current]
    const target = { x: 0, y: 0, push: 0 }
    const now = { x: 0, y: 0, push: 0, scroll: 0, center: 0.12 }
    let frame = 0
    let before = 0
    let time = 0

    function draw(ease: number) {
      const depth = Math.min(1, scrollY / innerHeight)
      now.x += (target.x - now.x) * ease
      now.y += (target.y - now.y) * ease
      now.push += (target.push - now.push) * ease
      now.scroll += (depth - now.scroll) * ease
      glow.forEach((v, i) => { glow[i] = v + (wanted.current[i] - v) * ease })
      const wide = innerWidth > 760
      now.center += ((covered.current && innerWidth >= 1100 ? -0.3 : 0.12) - now.center) * ease
      const fade = 1 - 0.72 * now.scroll // Quiet behind the cards.
      gl!.clear(gl!.COLOR_BUFFER_BIT)
      gl!.uniform1f(uniform.time, time)
      gl!.uniform1f(uniform.scroll, now.scroll)
      gl!.uniform1f(uniform.aspect, innerWidth / innerHeight)
      gl!.uniform1f(uniform.scale, wide ? Math.max(1.15, innerWidth / innerHeight * 0.78) : 0.85)
      gl!.uniform1f(uniform.push, now.push)
      gl!.uniform2f(uniform.mouse, now.x, now.y)
      gl!.uniform2f(uniform.center, wide ? now.center * (1 - now.scroll) : 0, wide ? 0.04 : 0.42)
      gl!.uniform1fv(uniform.glow, glow.map((v) => v * fade))
      gl!.drawArrays(gl!.POINTS, 0, points.length / 9)
    }
    function loop(at: number) {
      frame = requestAnimationFrame(loop)
      const step = Math.min(0.1, (at - before) / 1000)
      before = at
      time += step
      draw(1 - Math.exp(-step * 5)) // The same glide at any frame rate.
    }
    function start() {
      cancelAnimationFrame(frame)
      if (hidden.current) return
      if (isStill()) { target.x = target.y = target.push = 0; draw(1) }
      else if (!document.hidden) { before = performance.now(); frame = requestAnimationFrame(loop) }
    }
    function resize() {
      element.width = Math.round(innerWidth * ratio)
      element.height = Math.round(innerHeight * ratio)
      gl!.viewport(0, 0, element.width, element.height)
      draw(isStill() ? 1 : 0)
    }
    function move(event: globalThis.PointerEvent) {
      if (isStill() || event.pointerType === 'touch') return
      target.x = (event.clientX / innerWidth) * 2 - 1
      target.y = 1 - (event.clientY / innerHeight) * 2
      target.push = 1
    }
    const leave = () => { target.push = 0 }
    const scrolled = () => { if (isStill()) draw(1) }
    repaint.current = scrolled
    restart.current = start
    resize()
    start()
    addEventListener('resize', resize)
    addEventListener('pointermove', move, { passive: true })
    addEventListener('scroll', scrolled, { passive: true })
    document.documentElement.addEventListener('pointerleave', leave)
    document.addEventListener('visibilitychange', start)
    addEventListener('motion', start)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('resize', resize)
      removeEventListener('pointermove', move)
      removeEventListener('scroll', scrolled)
      document.documentElement.removeEventListener('pointerleave', leave)
      document.removeEventListener('visibilitychange', start)
      removeEventListener('motion', start)
    }
  }, [])

  return <canvas ref={canvas} className="galaxy" aria-hidden="true" />
}
