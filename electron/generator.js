'use strict'

/**
 * Motor de música local de MelodyFlow Studio.
 *
 * Sintetiza una canción instrumental completa (pads, bajo, arpegio, melodía y
 * batería) con JavaScript puro, sin modelos ni dependencias externas. No es IA:
 * es un generador procedural pensado para que la app funcione nada más
 * instalarse. Si ACE-Step está disponible, la app usa ACE-Step en su lugar.
 */

const fs = require('fs')
const path = require('path')

const SR = 44100
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

// Perfil por género: tempo y patrón de batería.
const GENRES = {
  pop: { bpm: 112, drums: 'pop', arp: true },
  rock: { bpm: 120, drums: 'rock', arp: true },
  electronic: { bpm: 124, drums: 'four', arp: true },
  'hip-hop': { bpm: 90, drums: 'boom', arp: false },
  'r&b': { bpm: 92, drums: 'boom', arp: false },
  jazz: { bpm: 108, drums: 'jazz', arp: true },
  classical: { bpm: 96, drums: 'none', arp: true },
  ambient: { bpm: 72, drums: 'none', arp: false },
  'lo-fi': { bpm: 80, drums: 'lofi', arp: true },
  reggaeton: { bpm: 96, drums: 'dembow', arp: true },
  folk: { bpm: 100, drums: 'sparse', arp: true },
  cinematic: { bpm: 84, drums: 'cinematic', arp: false },
}

const BASS_PATTERNS = {
  four: [0, 1, 2, 3],
  rock: [0, 2],
  pop: [0, 2],
  boom: [0, 0.75, 2.5],
  lofi: [0, 2.5],
  dembow: [0, 1.5, 2.5],
  jazz: [0, 1, 2, 3],
  cinematic: [0],
  sparse: [0, 2],
  none: [0, 2],
}

const SCALE_MAJOR = [0, 2, 4, 5, 7, 9, 11]
const SCALE_MINOR = [0, 2, 3, 5, 7, 8, 10]

// Progresiones de acordes (semitonos desde la tónica).
const PROG_MAJOR = [
  [0, 4, 7],
  [7, 11, 14],
  [9, 12, 16],
  [5, 9, 12],
]
const PROG_MINOR = [
  [0, 3, 7],
  [8, 12, 15],
  [3, 7, 10],
  [10, 14, 17],
]

const MINOR_HINTS = [
  'oscuro', 'oscura', 'dark', 'melanc', 'sad', 'triste', 'tenso', 'tensa',
  'drama', 'épico', 'epico', 'epic', 'mister', 'myst', 'minor', 'menor',
]
const MAJOR_HINTS = [
  'alegre', 'feliz', 'happy', 'bright', 'lumin', 'románt', 'romant',
  'relaj', 'chill', 'uplift',
]

const midiToFreq = (midi) => 440 * Math.pow(2, (midi - 69) / 12)

function hashSeed(str) {
  let h = 2166136261 >>> 0
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function mulberry32(a) {
  return function next() {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function detectGenre(prompt) {
  const p = ' ' + String(prompt || '').toLowerCase() + ' '
  const rules = [
    ['reggaet', 'reggaeton'],
    ['lo-fi', 'lo-fi'],
    ['lofi', 'lo-fi'],
    ['hip-hop', 'hip-hop'],
    ['hip hop', 'hip-hop'],
    ['rap ', 'hip-hop'],
    ['r&b', 'r&b'],
    ['rnb', 'r&b'],
    ['soul', 'r&b'],
    ['jazz', 'jazz'],
    ['clas', 'classical'],
    ['orquest', 'classical'],
    ['piano', 'classical'],
    ['ambient', 'ambient'],
    ['chill', 'ambient'],
    ['electron', 'electronic'],
    ['techno', 'electronic'],
    ['house', 'electronic'],
    ['edm', 'electronic'],
    ['sintet', 'electronic'],
    ['synth', 'electronic'],
    ['rock', 'rock'],
    ['metal', 'rock'],
    ['punk', 'rock'],
    ['guitarra', 'rock'],
    ['folk', 'folk'],
    ['acust', 'folk'],
    ['country', 'folk'],
    ['cinematic', 'cinematic'],
    ['epic', 'cinematic'],
    ['epico', 'cinematic'],
    ['épico', 'cinematic'],
    ['orquestal', 'cinematic'],
    ['banda sonora', 'cinematic'],
    ['balada', 'pop'],
    ['pop', 'pop'],
  ]
  for (const [needle, genre] of rules) {
    if (p.includes(needle)) return genre
  }
  return 'pop'
}

function detectMinor(prompt) {
  const p = String(prompt || '').toLowerCase()
  const minor = MINOR_HINTS.some((h) => p.includes(h))
  const major = MAJOR_HINTS.some((h) => p.includes(h))
  if (major && !minor) return false
  if (minor && !major) return true
  return false
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function env(t, dur, attack, release) {
  if (t < 0 || t > dur) return 0
  const a = Math.max(0.001, Math.min(attack, dur * 0.5))
  const r = Math.max(0.001, Math.min(release, dur * 0.9))
  const up = t < a ? t / a : 1
  const down = t > dur - r ? Math.max(0, (dur - t) / r) : 1
  return up * down
}

function noiseAt(index, seed) {
  const x = Math.sin((index + 1) * 12.9898 + seed * 78.233) * 43758.5453
  return (x - Math.floor(x)) * 2 - 1
}

function toneSample(inst, t, dur, freq) {
  const ph = 2 * Math.PI * freq * t
  if (inst === 'pad') {
    const e = env(t, dur, 0.6, 0.9)
    return (Math.sin(ph) + 0.35 * Math.sin(2 * ph) + 0.18 * Math.sin(3 * ph)) * e
  }
  if (inst === 'bass') {
    const e = env(t, dur, 0.008, 0.1)
    return (Math.sin(ph) + 0.22 * Math.sin(2 * ph)) * e
  }
  if (inst === 'pluck') {
    const e = Math.min(1, t / 0.005) * Math.exp(-t * (5.5 / Math.max(0.15, dur)))
    return (Math.sin(ph) + 0.4 * Math.sin(2 * ph) + 0.15 * Math.sin(3 * ph)) * e
  }
  // lead
  const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * t)
  const e = env(t, dur, 0.02, Math.min(0.25, dur * 0.3))
  return (Math.sin(ph * vib) + 0.2 * Math.sin(2 * ph)) * e
}

function drumSample(kind, t, index, seed) {
  if (kind === 'kick') {
    const ph = 2 * Math.PI * (45 * t + (90 * (1 - Math.exp(-30 * t))) / 30)
    return Math.sin(ph) * Math.exp(-t * 13)
  }
  if (kind === 'snare') {
    const n = noiseAt(index, seed)
    return (0.75 * n + 0.35 * Math.sin(2 * Math.PI * 190 * t)) * Math.exp(-t * 22)
  }
  // hi-hat: ruido con paso alto sencillo
  const n1 = noiseAt(index, seed)
  const n0 = noiseAt(index - 1, seed)
  return (n1 - n0) * 0.5 * Math.exp(-t * 70)
}

function pushTone(events, start, dur, midi, inst, amp, pan, attack, release) {
  if (dur <= 0) return
  events.push({
    kind: 'tone',
    start,
    dur,
    freq: midiToFreq(midi),
    inst,
    amp,
    pan,
    attack,
    release,
  })
}

function scheduleDrums(events, start, beat, style) {
  const kick = (offset, amp = 0.9) =>
    events.push({ kind: 'kick', start: start + offset * beat, dur: 0.35, amp, pan: 0 })
  const snare = (offset, amp = 0.32) =>
    events.push({ kind: 'snare', start: start + offset * beat, dur: 0.22, amp, pan: 0.05 })
  const hat = (offset, amp = 0.1) =>
    events.push({ kind: 'hat', start: start + offset * beat, dur: 0.07, amp, pan: -0.25 })

  switch (style) {
    case 'four':
      ;[0, 1, 2, 3].forEach((o) => kick(o))
      ;[1, 3].forEach((o) => snare(o))
      ;[0.5, 1.5, 2.5, 3.5].forEach((o) => hat(o))
      break
    case 'rock':
      ;[0, 2.5].forEach((o) => kick(o))
      ;[1, 3].forEach((o) => snare(o))
      for (let o = 0; o < 4; o += 0.5) hat(o, o % 1 === 0 ? 0.12 : 0.08)
      break
    case 'pop':
      ;[0, 2].forEach((o) => kick(o))
      ;[1, 3].forEach((o) => snare(o))
      for (let o = 0; o < 4; o += 0.5) hat(o, 0.1)
      break
    case 'boom':
      ;[0, 0.75, 2.5].forEach((o) => kick(o, 0.85))
      ;[1, 3].forEach((o) => snare(o, 0.28))
      ;[0, 2].forEach((o) => hat(o, 0.08))
      break
    case 'lofi':
      ;[0, 2.5].forEach((o) => kick(o, 0.7))
      ;[1, 3].forEach((o) => snare(o, 0.22))
      ;[0, 1, 2, 3].forEach((o) => hat(o, 0.06))
      break
    case 'dembow':
      ;[0, 2].forEach((o) => kick(o, 0.8))
      ;[0.75, 1.5, 2.25, 3].forEach((o) => snare(o, 0.25))
      ;[0.5, 1.5, 2.5, 3.5].forEach((o) => hat(o, 0.08))
      break
    case 'jazz':
      ;[0, 2].forEach((o) => kick(o, 0.55))
      ;[1, 3].forEach((o) => snare(o, 0.18))
      for (let o = 0; o < 4; o += 0.5) hat(o, 0.07)
      break
    case 'cinematic':
      ;[0, 2].forEach((o) => kick(o, 0.95))
      snare(3, 0.35)
      break
    case 'sparse':
      ;[0, 2].forEach((o) => kick(o, 0.7))
      hat(1, 0.06)
      hat(3, 0.06)
      break
    default:
      break
  }
}

function schedule(events, ctx) {
  const { bars, bar, beat, rootMidi, chordProg, scale, cfg, duration, rand } = ctx
  const introBars = bars >= 6 ? 1 : 0

  for (let b = 0; b < bars; b++) {
    const barStart = b * bar
    if (barStart >= duration) break
    const chord = chordProg[b % chordProg.length]
    const isIntro = b < introBars
    const isOutro = barStart + bar > duration - bar * 0.75

    // Pad: acorde sostenido durante el compás.
    chord.forEach((interval, i) => {
      const dur = Math.min(bar * 1.02, duration - barStart)
      pushTone(events, barStart, dur, rootMidi + interval, 'pad',
        isIntro ? 0.075 : 0.055, i === 1 ? -0.35 : 0.35, 0.6, 0.9)
    })

    // Bajo.
    const bassMidi = rootMidi + chord[0] - 12
    const pattern = BASS_PATTERNS[cfg.drums] || [0, 2]
    for (const offset of pattern) {
      pushTone(events, barStart + offset * beat, beat * 0.9, bassMidi, 'bass', 0.2, 0, 0.008, 0.1)
    }

    // Arpegio.
    if (cfg.arp && !isIntro) {
      for (let s = 0; s < 8; s++) {
        if (rand() < 0.18) continue
        const interval = chord[s % chord.length]
        const octave = s % 4 === 3 ? 24 : 12
        pushTone(events, barStart + s * (beat / 2), beat * 0.42,
          rootMidi + interval + octave, 'pluck', 0.07, s % 2 ? 0.3 : -0.3, 0.005, 0.12)
      }
    }

    // Melodía.
    if (!isIntro && !isOutro && bars > 4) {
      for (let s = 0; s < 4; s++) {
        if (rand() < 0.45) continue
        const degree = 2 + Math.floor(rand() * 5)
        const octave = rand() < 0.25 ? 24 : 12
        pushTone(events, barStart + s * beat, beat * 0.8,
          rootMidi + scale[degree % scale.length] + octave, 'lead', 0.085, 0.15, 0.02, 0.2)
      }
    }

    // Batería (sin intro ni outro).
    if (cfg.drums !== 'none' && !isIntro && !isOutro) {
      scheduleDrums(events, barStart, beat, cfg.drums)
    }
  }

  // Eco suave para arpegio y melodía (delay a 3/4 de tiempo).
  const echoes = events.filter(
    (e) => e.kind === 'tone' && (e.inst === 'lead' || e.inst === 'pluck')
  )
  for (const e of echoes) {
    const start = e.start + beat * 0.75
    if (start + e.dur > duration) continue
    events.push({
      ...e,
      start,
      dur: e.dur * 0.8,
      amp: e.amp * 0.28,
      pan: -e.pan,
    })
  }
}

function renderEvent(ev, from, to, left, right, seed) {
  const startSample = Math.round(ev.start * SR)
  const panL = Math.cos(((ev.pan || 0) + 1) * Math.PI / 4)
  const panR = Math.sin(((ev.pan || 0) + 1) * Math.PI / 4)

  for (let i = from; i < to; i++) {
    const t = (i - startSample) / SR
    if (t < 0 || t > ev.dur) continue
    const sample = ev.kind === 'tone'
      ? toneSample(ev.inst, t, ev.dur, ev.freq)
      : drumSample(ev.kind, t, i, seed)
    const value = sample * ev.amp
    left[i] += value * panL
    right[i] += value * panR
  }
}

function writeWav(filePath, left, right) {
  const frames = left.length
  const dataSize = frames * 4
  const buffer = Buffer.alloc(44 + dataSize)

  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVE', 8)
  buffer.write('fmt ', 12)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20) // PCM
  buffer.writeUInt16LE(2, 22) // estéreo
  buffer.writeUInt32LE(SR, 24)
  buffer.writeUInt32LE(SR * 4, 28)
  buffer.writeUInt16LE(4, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)

  let offset = 44
  for (let i = 0; i < frames; i++) {
    buffer.writeInt16LE(toPcm(left[i]), offset)
    buffer.writeInt16LE(toPcm(right[i]), offset + 2)
    offset += 4
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, buffer)
}

function toPcm(value) {
  const v = Math.max(-1, Math.min(1, value))
  return Math.max(-32768, Math.min(32767, Math.round(v * 32767)))
}

/**
 * Genera un WAV y devuelve sus metadatos.
 * @param {object} params Parámetros recibidos de la interfaz.
 * @param {string} outPath Ruta del .wav de salida.
 * @param {{onProgress?: (p:number)=>void}} [options]
 */
async function renderToFile(params, outPath, options = {}) {
  const prompt = String(params.prompt || '')
  const genre = detectGenre(prompt)
  const cfg = GENRES[genre] || GENRES.pop

  const requested = Number(params.duration)
  const duration = clamp(Number.isFinite(requested) && requested > 0 ? requested : 30, 3, 300)
  const requestedBpm = Number(params.bpm)
  const bpm = clamp(Number.isFinite(requestedBpm) && requestedBpm > 0 ? requestedBpm : cfg.bpm, 40, 220)
  const minor = detectMinor(prompt)
  const scale = minor ? SCALE_MINOR : SCALE_MAJOR
  const chordProg = minor ? PROG_MINOR : PROG_MAJOR

  const seedInput = Number.isFinite(Number(params.seed)) && Number(params.seed) >= 0
    ? String(params.seed)
    : prompt + '|' + String(params.taskId || '')
  const seed = Number(seedInput) >= 0 && Number.isInteger(Number(seedInput))
    ? Number(seedInput)
    : hashSeed(seedInput)
  const rand = mulberry32(seed)

  const beat = 60 / bpm
  const bar = beat * 4
  const bars = Math.ceil(duration / bar)
  const rootMidi = 48 + (seed % 7)
  const keyscale = `${NOTES[rootMidi % 12]} ${minor ? 'menor' : 'mayor'}`

  const events = []
  schedule(events, { bars, bar, beat, rootMidi, chordProg, scale, cfg, duration, rand })

  const total = Math.max(1, Math.ceil(duration * SR))
  const left = new Float32Array(total)
  const right = new Float32Array(total)

  const BLOCK = 4096
  let lastYield = Date.now()
  for (let offset = 0; offset < total; offset += BLOCK) {
    const end = Math.min(total, offset + BLOCK)
    for (const ev of events) {
      const startSample = Math.round(ev.start * SR)
      const endSample = Math.round((ev.start + ev.dur) * SR)
      if (endSample <= offset || startSample >= end) continue
      renderEvent(ev, Math.max(offset, startSample), Math.min(end, endSample), left, right, seed)
    }
    // Ceder el event loop para que el servidor siga respondiendo.
    if (Date.now() - lastYield > 60) {
      lastYield = Date.now()
      options.onProgress?.(Math.min(0.99, offset / total))
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setImmediate(resolve))
    }
  }

  // Saturación suave, normalización a -1 dBFS y fundidos.
  let peak = 0
  for (let i = 0; i < total; i++) {
    left[i] = Math.tanh(left[i] * 1.15)
    right[i] = Math.tanh(right[i] * 1.15)
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]))
  }

  const target = 0.89
  const gain = peak > 0 ? target / peak : 1
  const fadeIn = Math.min(Math.floor(0.06 * SR), Math.floor(total / 6))
  const fadeOut = Math.min(Math.floor(1.2 * SR), Math.floor(total / 3))

  for (let i = 0; i < total; i++) {
    let g = gain
    if (i < fadeIn) g *= i / fadeIn
    const remaining = total - 1 - i
    if (remaining < fadeOut) g *= remaining / fadeOut
    left[i] *= g
    right[i] *= g
  }

  writeWav(outPath, left, right)
  options.onProgress?.(1)

  return {
    duration: Math.round(duration * 10) / 10,
    bpm,
    keyscale,
    seed,
    genre,
    mode: 'local',
  }
}

module.exports = {
  renderToFile,
  detectGenre,
  detectMinor,
  SR,
}
