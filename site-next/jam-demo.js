// Jam, small: a 4-bar loop at 100 BPM on the app's four tracks (renderer/jam/session.js defaultTracks).
// Drums, Bass and Chords are layers to switch on and off. Lead is the key strip, played over the loop.
import { animateBand, motion } from './loop.js'
import { keyboard, pianoNotes, registerKeys, WHITE } from './keys.js'
import { playDrum, playNote } from './synth.js'

const STEP = .3, LOOP = 32 * STEP // eighth notes at 100 BPM, 8 to a bar
// One bit per eighth of a bar. The beat is the app's starter beat (session.js starterBeat).
const KICK = 0b110001, SNARE = 0b1000100, BASS = 0b11001
const ROOTS = [48, 45, 41, 43]
const CHORDS = [[55, 60, 64], [57, 60, 64], [57, 60, 65], [55, 59, 62]]

const jam = document.querySelector('#jam')
if (jam) mount(jam)

function mount(root) {
  const $ = (s) => root.querySelector(s)
  const play = $('#jamPlay'), head = $('#jamHead')
  const dots = [...$('#jamBeats').children].flatMap((bar) => [...bar.children])
  const on = {}
  let playing = false, pos = 0, next = 0, step = 0, beat = -1
  for (const name of ['Drums', 'Bass', 'Chords']) {
    const button = $('#jam' + name)
    on[name] = true
    button.addEventListener('click', () => button.setAttribute('aria-pressed', on[name] = !on[name]))
  }

  function hit(s, at) {
    const bar = s >> 3, bit = 1 << (s & 7)
    if (on.Drums) {
      if (KICK & bit) playDrum('kick', at)
      if (SNARE & bit) playDrum('snare', at)
      playDrum('hat', at)
    }
    if (on.Bass && BASS & bit) playNote(ROOTS[bar], at, .3)
    if (on.Chords && bit & 0b10001) for (const n of CHORDS[bar]) playNote(n, at, bit > 1 ? .035 : .06)
  }

  // Moving playhead with motion; a lit beat, no movement, under reduced motion.
  function draw() {
    const p = pos % LOOP / LOOP, b = playing && motion.matches ? p * 16 | 0 : -1
    root.toggleAttribute('data-playing', playing)
    if (b !== beat) dots.forEach((dot, i) => dot.toggleAttribute('data-now', i === b))
    beat = b
    head.style.transform = motion.matches ? '' : `translateX(${p * 100}%)`
  }

  // The shared loop stops calling this offscreen and while the tab is hidden, so the loop pauses there.
  const band = animateBand(root, (_now, dt) => {
    if (!playing) return false
    pos += dt / 1000
    for (; next < pos + .1; next += STEP) hit(step++ % 32, Math.max(0, next - pos))
    draw()
    return true
  }, () => route())

  play.addEventListener('click', () => {
    playing = !playing
    pos = next = step = 0
    play.textContent = playing ? 'Stop' : 'Play'
    if (playing) band.wake()
    else band.stop()
    draw()
  })
  motion.addEventListener('change', draw)

  const timers = new Map()
  const keys = keyboard($('#jamKeys'), pianoNotes(60, 72), (note) => {
    clearTimeout(timers.get(note))
    timers.set(note, setTimeout(lead(note), 180))
  })
  function lead(note) {
    clearTimeout(timers.get(note))
    timers.delete(note)
    const key = keys.get(note)
    playNote(note, 0, .2)
    key.toggleAttribute('data-on', true)
    return () => key.toggleAttribute('data-on', false)
  }
  const route = registerKeys(root, () => band.visible, (i) => lead(60 + WHITE[i]))
}
