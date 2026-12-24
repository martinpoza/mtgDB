import { useEffect, useRef } from 'react'

// Deep versions of the five colors of mana, as RGB from 0 to 1.
const MANA: Record<string, [number, number, number]> = {
  W: [0.5, 0.44, 0.3],
  U: [0.05, 0.26, 0.47],
  B: [0.3, 0.22, 0.35],
  R: [0.5, 0.13, 0.06],
  G: [0.06, 0.32, 0.18],
}
const COLORLESS: [number, number, number][] = [[0.21, 0.24, 0.27], [0.27, 0.25, 0.23]]

const VERTEX = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }'
const FRAGMENT = `
precision highp float;
uniform vec2 size; uniform float time; uniform vec3 a; uniform vec3 b;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 slope(vec2 p) { float a = 6.2832 * hash(p); return vec2(cos(a), sin(a)); }
// Gradient noise with every layer rotated, so no grid shows through.
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return 0.5 + 0.7 * mix(
    mix(dot(slope(i), f), dot(slope(i + vec2(1, 0)), f - vec2(1, 0)), u.x),
    mix(dot(slope(i + vec2(0, 1)), f - vec2(0, 1)), dot(slope(i + vec2(1, 1)), f - vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, k = 0.53;
  for (int i = 0; i < 4; i++) { v += k * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.1; k *= 0.5; }
  return v;
}
void main() {
  vec2 uv = gl_FragCoord.xy / size;
  vec2 p = uv * vec2(size.x / size.y, 1.0) * 1.7;
  // Noise bent by more noise moves like ink in water.
  vec2 q = vec2(fbm(p + time * 0.05), fbm(p + 5.2 - time * 0.04));
  float flow = fbm(p + 2.4 * q + time * 0.03);
  vec3 color = mix(a, b, smoothstep(0.35, 0.65, q.y));
  float light = smoothstep(0.36, 0.72, flow);
  vec3 ground = vec3(0.047, 0.051, 0.059);
  float grain = (hash(gl_FragCoord.xy) - 0.5) * 0.012; // hides color banding
  gl_FragColor = vec4(ground + color * (0.22 + light * 0.95) + grain, 1.0);
}`

/** Slow currents in the colors of the cards on screen. */
export function Backdrop({ colors }: { colors: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const wanted = useRef(COLORLESS)
  const repaint = useRef(() => {})

  useEffect(() => {
    const picked = [...colors].map((c) => MANA[c]).filter(Boolean)
    wanted.current = picked.length === 0 ? COLORLESS
      : [picked[0], picked[1] ?? (picked[0].map((v) => v * 0.45) as [number, number, number])]
    repaint.current()
  }, [colors])

  useEffect(() => {
    const element = canvas.current!
    const gl = element.getContext('webgl', { alpha: false, antialias: false, powerPreference: 'low-power' })
    if (!gl) return // The page background color stays visible.
    const program = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
    }
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.bindAttribLocation(program, 0, 'p')
    gl.vertexAttribPointer(gl.getAttribLocation(program, 'p'), 2, gl.FLOAT, false, 0, 0)
    const uniform = (name: string) => gl.getUniformLocation(program, name)
    const [size, time, a, b] = ['size', 'time', 'a', 'b'].map(uniform)

    const still = matchMedia('(prefers-reduced-motion: reduce)')
    const now = wanted.current.map((c) => [...c])
    let frame = 0
    let last = 0

    function draw(at: number, blend: number) {
      now.forEach((color, i) => color.forEach((v, j) => { color[j] = v + (wanted.current[i][j] - v) * blend }))
      gl!.uniform2f(size, element.width, element.height)
      gl!.uniform1f(time, at / 1000)
      gl!.uniform3fv(a, now[0])
      gl!.uniform3fv(b, now[1])
      gl!.drawArrays(gl!.TRIANGLES, 0, 3)
    }
    function loop(at: number) {
      frame = requestAnimationFrame(loop)
      if (at - last < 40) return // 25 frames a second is plenty for something this slow.
      last = at
      draw(at, 0.05)
    }
    function start() {
      cancelAnimationFrame(frame)
      if (still.matches) draw(20000, 1)
      else if (!document.hidden) frame = requestAnimationFrame(loop)
    }
    function resize() {
      // A quarter of the resolution: soft shapes look the same and cost far less.
      element.width = Math.max(1, Math.round(innerWidth / 4))
      element.height = Math.max(1, Math.round(innerHeight / 4))
      gl!.viewport(0, 0, element.width, element.height)
      draw(still.matches ? 20000 : last, 0)
    }
    repaint.current = () => { if (still.matches) draw(20000, 1) }
    resize()
    start()
    addEventListener('resize', resize)
    document.addEventListener('visibilitychange', start)
    still.addEventListener('change', start)
    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', start)
      still.removeEventListener('change', start)
    }
  }, [])

  return <canvas ref={canvas} className="backdrop" aria-hidden="true" />
}
