import { clamp, mix } from './paper.ts'

const GRAINS = 32
const CREASE_GRAINS = 7
const REST_DELAY_MS = 1000

type Studio = { context: AudioContext; output: AudioNode; rustle: GainNode; grains: AudioBuffer[] }

let studio: Studio | undefined
let resting: ReturnType<typeof setTimeout> | undefined

function makeGrain(context: AudioContext): AudioBuffer {
  const length = Math.floor(context.sampleRate * mix(0.004, 0.022, Math.random()))
  const buffer = context.createBuffer(1, length, context.sampleRate)
  const data = buffer.getChannelData(0)
  const ring = (mix(1200, 6500, Math.random()) * 2 * Math.PI) / context.sampleRate
  const damping = 0.86
  let one = 0
  let two = 0
  for (let i = 0; i < length; i++) {
    const noise = (Math.random() * 2 - 1) * Math.exp((-6 * i) / length)
    const value = noise + 2 * damping * Math.cos(ring) * one - damping * damping * two
    two = one
    one = value
    data[i] = value * 0.18
  }
  return buffer
}

function openStudio(): Studio {
  const session = (navigator as { audioSession?: { type: string } }).audioSession
  if (session) session.type = 'playback'
  const context = new AudioContext()
  const output = context.createBiquadFilter()
  output.type = 'highpass'
  output.frequency.value = 700
  output.connect(context.createDynamicsCompressor()).connect(context.destination)
  const noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate)
  const wave = noise.getChannelData(0)
  for (let i = 0; i < wave.length; i++) wave[i] = Math.random() * 2 - 1
  const source = context.createBufferSource()
  source.buffer = noise
  source.loop = true
  const band = context.createBiquadFilter()
  band.type = 'bandpass'
  band.frequency.value = 3200
  band.Q.value = 0.6
  const rustle = context.createGain()
  rustle.gain.value = 0
  source.connect(band).connect(rustle).connect(output)
  source.start()
  return { context, output, rustle, grains: Array.from({ length: GRAINS }, () => makeGrain(context)) }
}

function play({ context, output, grains }: Studio, volume: number, delay: number) {
  const source = context.createBufferSource()
  const gain = context.createGain()
  source.buffer = grains[Math.floor(Math.random() * grains.length)]
  source.playbackRate.value = mix(0.6, 1.5, Math.random())
  gain.gain.value = volume
  source.connect(gain).connect(output)
  source.start(context.currentTime + delay)
}

const running = () => (studio?.context.state === 'running' ? studio : undefined)

export const crinkle = {
  unlock() {
    clearTimeout(resting)
    if (!('AudioContext' in globalThis)) return
    studio ??= openStudio()
    if (studio.context.state !== 'running') studio.context.resume().catch(() => {})
  },
  resume() {
    if (studio) crinkle.unlock()
  },
  move(pixels: number, seconds: number) {
    const now = running()
    if (!now) return
    const force = clamp(pixels / seconds / 1400, 0, 1)
    now.rustle.gain.setTargetAtTime(force * 0.05, now.context.currentTime, 0.03)
    const expected = Math.min(pixels * 0.3, 9)
    const count = Math.floor(expected) + (Math.random() < expected % 1 ? 1 : 0)
    for (let i = 0; i < count; i++) {
      const burst = Math.min(0.05 * (1 - Math.random()) ** -0.6, 0.6)
      play(now, burst * mix(0.5, 1.5, force), Math.random() * seconds)
    }
  },
  crease() {
    const now = running()
    if (!now) return
    for (let i = 0; i < CREASE_GRAINS; i++) play(now, mix(0.25, 0.7, Math.random()), Math.random() ** 2 * 0.05)
  },
  quiet() {
    const now = running()
    now?.rustle.gain.setTargetAtTime(0, now.context.currentTime, 0.03)
  },
  rest() {
    clearTimeout(resting)
    resting = setTimeout(() => void studio?.context.suspend().catch(() => {}), REST_DELAY_MS)
  },
}
