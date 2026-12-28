let audio
let unlocked = false

function context() {
  audio ||= new (window.AudioContext || window.webkitAudioContext)()
  if (audio.state === 'suspended') audio.resume().catch(() => {})
  return audio
}

function unlock(event) {
  if (!event.isTrusted || event.metaKey || event.ctrlKey || event.altKey) return
  unlocked = true
  try { context() } catch (_error) {}
}

document.addEventListener('pointerdown', unlock, true)
document.addEventListener('keydown', unlock, true)
document.addEventListener('click', unlock, true)

export function tone(freq, delay = 0, volume = .3) {
  if (!unlocked || document.hidden) return
  try {
    const audio = context()
    const t = audio.currentTime + delay, g = audio.createGain(), lp = audio.createBiquadFilter()
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(3800, t); lp.frequency.exponentialRampToValueAtTime(700, t + 1.2)
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(volume, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0008, t + 1.6)
    for (const [mult, type, level] of [[1, 'triangle', 1], [2, 'sine', 0.3], [3, 'sine', 0.1]]) {
      const o = audio.createOscillator(), og = audio.createGain()
      o.type = type; o.frequency.value = freq * mult; og.gain.value = level
      o.connect(og).connect(lp); o.start(t); o.stop(t + 1.7)
    }
    lp.connect(g).connect(audio.destination)
  } catch (_error) {} // Lights still answer when Web Audio is unavailable.
}

export const playNote = (note, delay = 0, volume = .22) => tone(261.63 * 2 ** ((note - 60) / 12), delay, volume)

// Percussion for the Jam demo: a falling sine kick, and filtered noise for the snare and the hat.
let noise
export function playDrum(kind, delay = 0, volume = .5) {
  if (!unlocked || document.hidden) return
  try {
    const audio = context(), t = audio.currentTime + delay, g = audio.createGain(), hat = kind === 'hat'
    let source, out, end = hat ? .05 : .16
    if (kind === 'kick') {
      source = out = audio.createOscillator(); end = .3
      source.frequency.setValueAtTime(140, t); source.frequency.exponentialRampToValueAtTime(42, t + .14)
    } else {
      if (!noise) { noise = audio.createBuffer(1, audio.sampleRate >> 2, audio.sampleRate); noise.getChannelData(0).forEach((_, i, d) => { d[i] = Math.random() * 2 - 1 }) }
      const f = audio.createBiquadFilter()
      source = audio.createBufferSource(); source.buffer = noise
      f.type = 'highpass'; f.frequency.setValueAtTime(hat ? 7000 : 1500, t)
      out = source.connect(f)
    }
    g.gain.setValueAtTime(volume * (hat ? .3 : 1), t); g.gain.exponentialRampToValueAtTime(.001, t + end)
    out.connect(g).connect(audio.destination); source.start(t); source.stop(t + end)
  } catch (_error) {} // Silent when Web Audio is unavailable.
}
