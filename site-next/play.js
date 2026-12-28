import { animateBand, motion } from './loop.js'
import { keyboard, noteName, pianoNotes, registerKeys, WHITE } from './keys.js'
import { playNote } from './synth.js'
import { createKeyLight } from './key-light-engine.js'
import { drawFall } from './fall.js'

const stage = document.querySelector('#findC')
if (stage) mount(stage)

function mount(root) {
  const find = (selector) => root.querySelector(selector)
  const canvas = find('#practiceRail'), lane = find('#practiceNotes'), keysRoot = find('#fcKeys')
  const prompt = find('#fcTitle'), tally = find('#fcFound'), total = find('#fcTotal')
  const status = find('#fcStatus'), next = find('#practiceNext'), again = find('#practiceAgain'), end = find('#fcEnd')
  const count = find('.play-count'), origin = find('.play-from')
  const notes = pianoNotes(48, 72)
  const cs = [48, 60, 72]
  const rounds = [64, 67, 62, 69, 65]
  const rail = createKeyLight(canvas, {
    layers: 'split', observe: false, calm: () => motion.matches, clock: () => now,
    baseH: 76, whites: 15, firstSemi: 48, cap: .92, rise: .72
  })
  const found = new Set()
  const releases = new Map()
  let now = 0, until = 0, round = 0, misses = 0, game = 0, finale = []
  let complete = false, digit = null, target = 48, since = now
  const buttons = keyboard(keysRoot, notes, strike)

  const refreshKeys = registerKeys(root, () => animator.visible, (index) => {
    const base = game || target == null || target === 72 ? 60 : target
    strike(base + WHITE[index])
  })

  function text() {
    const value = game ? round : found.size
    if (tally.textContent !== String(value)) {
      tally.textContent = value
      if (!motion.matches) {
        digit?.cancel()
        digit = tally.animate([
          { transform: 'translateY(80%)', opacity: 0 },
          { transform: 'translateY(-8%)', opacity: 1, offset: .72 },
          { transform: 'translateY(0)', opacity: 1 }
        ], { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)' })
      }
    }
    total.textContent = game ? ' of 5' : ' of 3 Cs'
    count.hidden = complete
    if (complete) status.textContent = game ? 'Five notes found.' : 'All three Cs found.'
    else if (misses >= 2) status.textContent = game
      ? `Look for ${noteName(target)} in the higher octave.`
      : 'Look just left of each group of two black keys.'
    else status.textContent = game ? `Click or tap any ${noteName(target).replace(/\d+$/, '')}. Count up from C: C, D, E, F, G, A, B.` : 'Click or tap all three Cs.'
    for (const [note, button] of buttons) {
      button.toggleAttribute('data-found', !game && found.has(note))
      button.toggleAttribute('data-target', !complete && misses >= 2 && note === target)
    }
  }

  function touch(pitch) {
    rail.press(pitch)
    if (motion.matches) {
      const key = rail.keys.find((key) => key.semi === pitch)
      rail.showChord(true, key ? [key.i] : [])
      rail.release(pitch)
      return
    }
    releases.set(pitch, now + 160)
    until = now + 440
    animator.wake()
  }

  function strike(pitch) {
    playNote(pitch)
    touch(pitch)
    if (complete) return
    if ((!game && !cs.includes(pitch)) || (game && pitch % 12 !== target % 12)) {
      misses++
      text()
      draw()
      return
    }
    if (!game && found.has(pitch)) return
    found.add(pitch)
    if (game) round++
    misses = 0
    target = game ? rounds[round] : cs.find((note) => !found.has(note))
    since = now
    complete = target == null
    if (complete) finish()
    text()
    draw()
  }

  function finish() {
    if (!motion.matches) {
      const replay = [...found].map((pitch, index) => ({ pitch, at: now + 130 + index * 120, sound: true }))
      const start = now + 150 + found.size * 120
      finale = replay.concat([60, 64, 67, 72, 55, 52, 48].map((pitch, index) => ({
        pitch, at: start + index * 40, sound: [0, 1, 2, 3].includes(index)
      })))
      animator.wake()
    } else rail.showChord(true, [0, 12, 16, 19, 24])
    end.hidden = false
    next.hidden = game !== 0
    again.hidden = game === 0
    find('#practiceKeep').hidden = game === 0
  }

  function reset(which, moveFocus) {
    game = which
    found.clear()
    releases.clear()
    finale = []
    rail.clear()
    rail.showChord(false)
    complete = false
    misses = round = 0
    target = game ? rounds[0] : cs[0]
    since = now
    prompt.textContent = game ? 'Find the Key' : 'Find every C'
    origin.textContent = game ? 'Five rounds' : 'From lesson 1, Find middle C'
    end.hidden = true
    text()
    draw()
    if (moveFocus) buttons.get(60).focus({ preventScroll: true })
    if (!motion.matches) animator.wake()
  }

  function draw() {
    rail.tick(now)
    const hinted = !complete && misses >= 2
    const timing = Math.min(1, (now - since) / 220)
    drawFall(lane, rail, hinted ? [{ pitch: target, at: 1, length: .18, hand: target < 60 ? 'l' : 'r' }] : [],
      motion.matches ? .84 : .45 + timing * .39)
  }

  function tick(_stamp, dt) {
    now += dt
    while (finale.length && finale[0].at <= now) {
      const { pitch, sound } = finale.shift()
      touch(pitch)
      if (sound) playNote(pitch, 0, .11)
    }
    for (const [pitch, expires] of releases) if (now >= expires) {
      releases.delete(pitch)
      rail.release(pitch)
    }
    draw()
    return finale.length > 0 || now < until
  }

  const animator = animateBand(root, tick, (entry) => {
    refreshKeys()
    if (!entry.isIntersecting) finale.length = 0
  })
  next.addEventListener('click', () => reset(1, true))
  again.addEventListener('click', () => reset(0, true))
  motion.addEventListener('change', () => {
    finale = []
    releases.clear()
    rail.clear()
    rail.showChord(motion.matches && complete, [0, 12, 16, 19, 24])
    draw()
  })
  new ResizeObserver(draw).observe(canvas)
  reset(0, false)
}
