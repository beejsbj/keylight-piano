const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const output = path.join(root, 'site-next', 'audio')
const clip = path.join(output, 'piano-example.m4a')
const analysis = path.join(output, 'piano-example.json')

const ANCHORS = [
  [24, 'C1'], [30, 'Fs1'], [36, 'C2'], [42, 'Fs2'], [48, 'C3'], [54, 'Fs3'],
  [60, 'C4'], [66, 'Fs4'], [72, 'C5'], [78, 'Fs5'], [84, 'C6']
]

function sha256() {
  return createHash('sha256').update(readFileSync(clip)).digest('hex')
}

if (process.argv.includes('--check')) {
  const hash = sha256()
  assert.equal(hash, JSON.parse(readFileSync(analysis, 'utf8')).sha256, 'recording hash; rebuild clip and analysis together')
  console.log(`recording demo SHA-256 ${hash}`)
} else {
  build()
}

function ffmpeg(args, input) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], { input, maxBuffer: 32 * 1024 ** 2 })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(result.stderr.toString())
  return result.stdout
}

function nearestAnchor(pitch) {
  let best = ANCHORS[0]
  for (const anchor of ANCHORS) if (Math.abs(pitch - anchor[0]) < Math.abs(pitch - best[0])) best = anchor
  return best
}

function hermite(y0, y1, y2, y3, t) {
  const c0 = y1
  const c1 = 0.5 * (y2 - y0)
  const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3
  const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2)
  return ((c3 * t + c2) * t + c1) * t + c0
}

function build() {
  const rate = 44100
  const duration = 9.6
  const frames = Math.round(rate * duration)
  const mix = new Float32Array(frames)

  // Erik Satie, Gymnopédie No. 1 (1888, public domain), Bars 5-9:
  // tier 0 = right-hand melody (Easy), tier 1 = left-hand bass roots (Medium), tier 2 = left-hand 3-note chords (Full).
  const phrase = [
    // Bar 5: Gmaj7 + melody F#5 -> A5
    { at: 0.14, pitch: 43, dur: 2.05, hand: 'l', tier: 1, vel: 0.62 },
    { at: 0.86, pitch: 59, dur: 1.35, hand: 'l', tier: 2, vel: 0.44 },
    { at: 0.86, pitch: 62, dur: 1.35, hand: 'l', tier: 2, vel: 0.45 },
    { at: 0.86, pitch: 66, dur: 1.35, hand: 'l', tier: 2, vel: 0.47 },
    { at: 0.86, pitch: 78, dur: 0.72, hand: 'r', tier: 0, vel: 0.82 },
    { at: 1.58, pitch: 81, dur: 0.72, hand: 'r', tier: 0, vel: 0.86 },
    // Bar 6: Dmaj7 + melody G5 -> F#5 -> C#5
    { at: 2.30, pitch: 38, dur: 2.05, hand: 'l', tier: 1, vel: 0.60 },
    { at: 2.30, pitch: 79, dur: 0.72, hand: 'r', tier: 0, vel: 0.80 },
    { at: 3.02, pitch: 57, dur: 1.35, hand: 'l', tier: 2, vel: 0.44 },
    { at: 3.02, pitch: 61, dur: 1.35, hand: 'l', tier: 2, vel: 0.44 },
    { at: 3.02, pitch: 66, dur: 1.35, hand: 'l', tier: 2, vel: 0.46 },
    { at: 3.02, pitch: 78, dur: 0.72, hand: 'r', tier: 0, vel: 0.78 },
    { at: 3.74, pitch: 73, dur: 0.72, hand: 'r', tier: 0, vel: 0.76 },
    // Bar 7: Gmaj7 + melody B4 -> C#5 -> D5
    { at: 4.46, pitch: 43, dur: 2.05, hand: 'l', tier: 1, vel: 0.62 },
    { at: 4.46, pitch: 71, dur: 0.72, hand: 'r', tier: 0, vel: 0.78 },
    { at: 5.18, pitch: 59, dur: 1.35, hand: 'l', tier: 2, vel: 0.44 },
    { at: 5.18, pitch: 62, dur: 1.35, hand: 'l', tier: 2, vel: 0.45 },
    { at: 5.18, pitch: 66, dur: 1.35, hand: 'l', tier: 2, vel: 0.47 },
    { at: 5.18, pitch: 73, dur: 0.72, hand: 'r', tier: 0, vel: 0.80 },
    { at: 5.90, pitch: 74, dur: 0.72, hand: 'r', tier: 0, vel: 0.84 },
    // Bar 8: Dmaj7 + sustained A4
    { at: 6.62, pitch: 38, dur: 2.05, hand: 'l', tier: 1, vel: 0.58 },
    { at: 6.62, pitch: 69, dur: 1.95, hand: 'r', tier: 0, vel: 0.80 },
    { at: 7.34, pitch: 57, dur: 1.35, hand: 'l', tier: 2, vel: 0.42 },
    { at: 7.34, pitch: 61, dur: 1.35, hand: 'l', tier: 2, vel: 0.43 },
    { at: 7.34, pitch: 66, dur: 1.35, hand: 'l', tier: 2, vel: 0.44 },
    // Bar 9: Warm Gmaj7 cadence + F#4
    { at: 8.20, pitch: 43, dur: 1.25, hand: 'l', tier: 1, vel: 0.56 },
    { at: 8.20, pitch: 66, dur: 1.25, hand: 'r', tier: 0, vel: 0.74 },
    { at: 8.62, pitch: 59, dur: 0.90, hand: 'l', tier: 2, vel: 0.40 },
    { at: 8.62, pitch: 62, dur: 0.90, hand: 'l', tier: 2, vel: 0.42 },
    { at: 8.62, pitch: 66, dur: 0.90, hand: 'l', tier: 2, vel: 0.44 }
  ]

  const cache = new Map()
  const loadSample = (name) => {
    if (cache.has(name)) return cache.get(name)
    const src = path.join(root, 'renderer', 'samples', 'salamander', name + '.mp3')
    const raw = ffmpeg(['-i', src, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'])
    const arr = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
    cache.set(name, arr)
    return arr
  }

  for (const note of phrase) {
    const [anchorPitch, anchorName] = nearestAnchor(note.pitch)
    const src = loadSample(anchorName)
    const ratio = 2 ** ((note.pitch - anchorPitch) / 12)
    const startIdx = Math.round(note.at * rate)
    const relSec = 0.52
    const holdFrames = Math.round(note.dur * rate)
    const fadeInFrames = Math.round(0.004 * rate)
    const fadeOutFrames = Math.max(1, Math.round(relSec * rate))
    const len = Math.min(Math.round((note.dur + relSec) * rate), Math.floor((src.length - 4) / ratio))
    const gain = note.vel * 0.42

    for (let i = 0; i < len; i++) {
      const idx = startIdx + i
      if (idx < 0 || idx >= frames) break
      const pos = i * ratio
      const p1 = Math.floor(pos)
      const frac = pos - p1
      const p0 = Math.max(0, p1 - 1)
      const p2 = Math.min(src.length - 1, p1 + 1)
      const p3 = Math.min(src.length - 1, p1 + 2)
      let env = 1
      if (i < fadeInFrames) env = i / fadeInFrames
      else if (i > holdFrames) env = Math.max(0, (1 - (i - holdFrames) / fadeOutFrames) ** 1.8)
      mix[idx] += hermite(src[p0], src[p1], src[p2], src[p3], frac) * gain * env
    }
  }

  // Subtle Schroeder studio reverb + gentle room-speaker opening bloom (0..1.6s) + smooth tail fade
  const wet = new Float32Array(frames)
  for (const delay of [1422, 1557, 1617, 1356]) {
    const buf = new Float32Array(delay)
    let ptr = 0, lp = 0
    for (let i = 0; i < frames; i++) {
      const y = buf[ptr]
      lp = y * 0.72 + lp * 0.28
      buf[ptr] = mix[i] + lp * 0.72
      wet[i] += y * 0.25
      if (++ptr >= delay) ptr = 0
    }
  }
  let lpRoom = 0, hpRoom = 0, prevIn = 0
  const tailFade = Math.round(0.45 * rate)
  for (let i = 0; i < frames; i++) {
    const raw = mix[i] * 0.88 + wet[i] * 0.16
    const t = i / rate
    const open = Math.max(0, Math.min(1, (t - 1.1) / 1.1))
    const smooth = open * open * (3 - 2 * open)
    hpRoom = 0.985 * (hpRoom + raw - prevIn)
    prevIn = raw
    lpRoom += (hpRoom - lpRoom) * 0.16
    let sample = lpRoom * 0.92 * (1 - smooth) + raw * smooth
    if (i > frames - tailFade) sample *= (frames - i) / tailFade
    mix[i] = Math.max(-0.92, Math.min(0.92, sample))
  }

  // Normalize peak to -1.5 dBFS cleanly
  let maxAbs = 0
  for (let i = 0; i < frames; i++) if (Math.abs(mix[i]) > maxAbs) maxAbs = Math.abs(mix[i])
  const norm = maxAbs > 0 ? 0.84 / maxAbs : 1
  for (let i = 0; i < frames; i++) mix[i] *= norm

  mkdirSync(output, { recursive: true })
  ffmpeg(['-y', '-f', 'f32le', '-ar', String(rate), '-ac', '1', '-i', '-', '-c:a', 'aac',
    '-b:a', '96k', '-movflags', '+faststart', '-fflags', '+bitexact', '-flags:a', '+bitexact', clip],
    Buffer.from(mix.buffer))

  // Measure the shipped AAC for waveform peaks and verify real non-silent audio.
  const audio = ffmpeg(['-i', clip, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'])
  const sampleCount = audio.length / 4
  const measuredDuration = Number((sampleCount / rate).toFixed(3))
  const samples = new Float32Array(audio.buffer, audio.byteOffset, sampleCount)
  let peak = 0
  for (let i = 0; i < sampleCount; i++) if (Math.abs(samples[i]) > peak) peak = Math.abs(samples[i])
  assert.ok(peak > 0.25, `shipped audio peak too low (${peak})`)
  const bins = 144
  const peaks = Array.from({ length: bins }, (_, i) => {
    const start = Math.floor(i * sampleCount / bins)
    const end = Math.floor((i + 1) * sampleCount / bins)
    let m = 0
    for (let j = start; j < end; j++) if (Math.abs(samples[j]) > m) m = Math.abs(samples[j])
    return Math.round(m / peak * 255)
  })
  const data = {
    sha256: sha256(),
    duration: measuredDuration,
    title: 'Gymnopédie No. 1',
    peaks,
    onsets: phrase.map(({ at, pitch, dur, hand, tier }) => ({ at, pitch, dur, hand, tier }))
  }
  writeFileSync(analysis, JSON.stringify(data) + '\n')
  console.log(`recording demo: ${readFileSync(clip).length} bytes, ${measuredDuration}s, ${data.onsets.length} notes`)
}
