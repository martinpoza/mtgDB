// Every sound is made here, so there is nothing to download. Off until someone turns it on.
let context: AudioContext | null = null
let ambience: GainNode | null = null
let on = localStorage.getItem('sound') === 'on'

function audio() {
  context ??= new AudioContext()
  if (context.state === 'suspended') context.resume().catch(() => {})
  return context
}

/** A low chord that slowly breathes. */
function startAmbience() {
  const ctx = audio()
  if (ambience) return void ambience.gain.setTargetAtTime(0.028, ctx.currentTime, 2)
  ambience = ctx.createGain()
  ambience.gain.value = 0
  ambience.gain.setTargetAtTime(0.028, ctx.currentTime, 2)
  const soft = ctx.createBiquadFilter()
  soft.type = 'lowpass'
  soft.frequency.value = 420
  soft.connect(ambience).connect(ctx.destination)
  for (const [i, pitch] of [55, 82.4, 110, 164.8].entries()) {
    const tone = ctx.createOscillator()
    const level = ctx.createGain()
    const breath = ctx.createOscillator()
    const depth = ctx.createGain()
    tone.type = i % 2 ? 'sine' : 'triangle'
    tone.frequency.value = pitch
    tone.detune.value = i * 3 - 4
    level.gain.value = 0.5 / (i + 1)
    breath.frequency.value = 0.04 + i * 0.017
    depth.gain.value = 0.3 / (i + 1)
    breath.connect(depth).connect(level.gain)
    tone.connect(level).connect(soft)
    tone.start()
    breath.start()
  }
}

/** A card sliding over a table. */
export function slide(strength = 1) {
  if (!on) return
  const ctx = audio()
  const length = 0.16
  const noise = ctx.createBuffer(1, ctx.sampleRate * length, ctx.sampleRate)
  const data = noise.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * i / data.length) ** 2
  const source = ctx.createBufferSource()
  const band = ctx.createBiquadFilter()
  const level = ctx.createGain()
  source.buffer = noise
  band.type = 'bandpass'
  band.Q.value = 0.8
  band.frequency.setValueAtTime(1500 + Math.random() * 500, ctx.currentTime)
  band.frequency.exponentialRampToValueAtTime(3600, ctx.currentTime + length)
  level.gain.value = 0.11 * strength
  source.connect(band).connect(level).connect(ctx.destination)
  source.start()
}

export const soundOn = () => on
export function setSound(wanted: boolean) {
  on = wanted
  localStorage.setItem('sound', on ? 'on' : 'off')
  if (on) { startAmbience(); slide() }
  else if (ambience) ambience.gain.setTargetAtTime(0, audio().currentTime, 0.3)
}

// Browsers stay silent until the first click.
if (on) addEventListener('pointerdown', () => { if (on) startAmbience() }, { once: true })
document.addEventListener('visibilitychange', () => {
  if (context && on) (document.hidden ? context.suspend() : context.resume()).catch(() => {})
})
