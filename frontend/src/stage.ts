import * as THREE from 'three'
import { isStill } from './motion'
import { drawable } from './World'

export const isSmall = () => innerWidth <= 760

/** A 3D scene that fills the window. It only draws while something moves, to spare the battery. */
export function createStage(canvas: HTMLCanvasElement, step: (seconds: number) => boolean) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, isSmall() ? 1.5 : 1.75))
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(60, 1, 0.05, 400)
  let frame = 0
  let before = 0
  let paused = false

  function loop(at: number) {
    const more = step(Math.min(0.1, (at - before) / 1000))
    before = at
    renderer.render(scene, camera)
    frame = more && !paused ? requestAnimationFrame(loop) : 0
  }
  function wake() {
    if (frame || paused) return
    before = performance.now()
    frame = requestAnimationFrame(loop)
  }
  function resize() {
    renderer.setSize(innerWidth, innerHeight, false)
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
    wake()
  }
  resize()
  addEventListener('resize', resize)
  return {
    renderer, scene, camera, wake,
    pause(on: boolean) { paused = on; if (!on) wake() },
    close() {
      paused = true
      cancelAnimationFrame(frame)
      removeEventListener('resize', resize)
      scene.traverse((thing) => {
        const { geometry, material } = thing as THREE.Mesh
        geometry?.dispose()
        for (const m of [material].flat()) {
          (m as THREE.MeshBasicMaterial | undefined)?.map?.dispose()
          m?.dispose()
        }
      })
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
export type Stage = ReturnType<typeof createStage>

/** Loads pictures a few at a time. The last ones asked for come first. */
export function createLoader() {
  const waiting: { src: string; done: (texture: THREE.Texture) => void }[] = []
  let busy = 0
  let closed = false
  function next() {
    while (busy < 6 && waiting.length) {
      const { src, done } = waiting.pop()!
      busy++
      const image = new Image()
      image.crossOrigin = 'anonymous'
      const finish = (worked: boolean) => {
        busy--
        if (closed) return
        if (worked) {
          const texture = new THREE.Texture(image)
          texture.colorSpace = THREE.SRGBColorSpace
          texture.anisotropy = 4
          texture.needsUpdate = true
          done(texture)
        }
        next()
      }
      image.onload = () => finish(true)
      image.onerror = () => finish(false)
      image.src = drawable(src)
    }
  }
  return {
    load(src: string, done: (texture: THREE.Texture) => void) { waiting.push({ src, done }); next() },
    close() { closed = true; waiting.length = 0 },
  }
}

/** A picture made with a 2D drawing. */
export function painted(width: number, height: number, draw: (pen: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  draw(canvas.getContext('2d')!)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  return texture
}

/** How much of the way to go in this frame. Everything, when the page must not move. */
export const ease = (seconds: number, speed: number) => (isStill() ? 1 : 1 - Math.exp(-seconds * speed))
