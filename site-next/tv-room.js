import { animateBand, motion, watch } from './loop.js'
import { keyboard, noteName, pianoNotes, registerKeys, WHITE } from './keys.js'
import { playNote } from './synth.js'
import { createKeyLight } from './key-light-engine.js'
import { drawFall } from './fall.js'

const BEAT = .46
const BAR = BEAT * 4
const DURATION = BAR * 16
const PHRASES = [
  [60, 60, 67, 67, 69, 69, 67, null, 65, 65, 64, 64, 62, 62, 60, null],
  [67, 67, 65, 65, 64, 64, 62, null, 67, 67, 65, 65, 64, 64, 62, null]
]
const MELODY = [PHRASES[0], PHRASES[1], PHRASES[0], PHRASES[0]].flat().flatMap((pitch, index, phrase) => pitch === null ? [] : [{
  pitch, at: (index + .33) * BEAT, length: BEAT * (phrase[index + 1] === null ? 1.6 : .78), hand: 'r'
}])
const BASS = [48, 53, 53, 48, 48, 55, 48, 55, 48, 53, 53, 48, 48, 53, 53, 48].map((pitch, bar) => ({
  pitch, at: bar * BAR + BEAT * .05, length: BEAT * 1.6, hand: 'l'
}))
const SONG = [...MELODY, ...BASS].sort((a, b) => a.at - b.at)

export function createSongClock() {
  let time = 0, playing = false, wait = false, hands = 'both', pending = null
  let index = 0, hits = 0
  const selected = (note) => hands === 'both' || note.hand === hands
  return {
    get time() { return time },
    get playing() { return playing },
    get wait() { return wait },
    get hands() { return hands },
    get pending() { return pending },
    get score() { return hits * 100 },
    get bar() { return Math.min(16, Math.floor(time / BAR) + 1) },
    seek(value) {
      time = Math.max(0, Math.min(DURATION, value))
      pending = null
      index = SONG.findIndex((note) => note.at >= time)
      if (index < 0) index = SONG.length
      hits = SONG.slice(0, index).filter(selected).length
    },
    play(value) {
      if (value && time >= DURATION) this.seek(0)
      playing = value
    },
    select(value) {
      hands = value
      if (pending && !selected(pending)) pending = null
    },
    setWait(value) {
      wait = value
      if (!wait) pending = null
    },
    press(pitch) {
      if (!playing || pending?.pitch !== pitch) return false
      pending = null
      index++
      hits++
      return true
    },
    step(dt) {
      if (!playing || pending) return []
      const next = Math.min(DURATION, time + dt / 1000)
      const struck = []
      while (index < SONG.length && SONG[index].at <= next) {
        const note = SONG[index]
        if (selected(note)) {
          if (wait) {
            pending = note
            time = note.at
            return struck
          }
          struck.push(note)
          hits++
        }
        index++
      }
      time = next
      if (time === DURATION) playing = false
      return struck
    }
  }
}

const band = document.querySelector('#tv')
if (band) mount(band)

function mount(root) {
  const find = (selector) => root.querySelector(selector), tv = (id) => find('#tv' + id)
  const room = find('.tv-room'), remote = find('.room-remote'), glass = find('.tv-glass')
  const railCanvas = tv('Rail'), notesCanvas = tv('Notes'), phone = tv('Phone'), keysRoot = tv('Keys'), scrub = tv('Scrub')
  const play = tv('Play'), wait = tv('Wait'), hands = tv('Hands'), sync = tv('Sync'), syncPanel = tv('SyncPanel')
  const replay = tv('Replay'), live = tv('Live'), status = tv('Status'), bar = tv('Bar'), count = tv('RemoteBar')
  const progress = tv('Progress'), score = tv('Score'), panel = tv('Mirroring'), transfer = tv('Transfer')
  const walls = { l: find('.tv-light-left'), r: find('.tv-light-right') }
  const compact = matchMedia('(max-width: 640px)')
  const clock = createSongClock()
  let at = 0, fxUntil = 0, called = false, handoff = null, canEnter = false, syncMs = 160, stillTime = 0
  let lastBar = 0, lastScore = -1, announcedWait = null, animations = []
  const handChoices = ['both', 'r', 'l'], energy = { l: 0, r: 0 }, releases = new Map(), audioQueue = []
  const rail = createKeyLight(railCanvas, {
    layers: 'split', observe: false, clock: () => at, calm: () => motion.matches,
    firstSemi: 48, whites: 15, baseH: 46, cap: .85, rise: .48
  })
  rail.setHands((key) => key.semi < 60 ? 'l' : 'r')
  const buttonByNote = keyboard(keysRoot, pianoNotes(48, 72), strike)
  const refreshKeys = registerKeys(root, () => animator.visible, (index) => {
    const octave = clock.pending?.hand === 'l' || clock.hands === 'l' ? 48 : 60
    strike(octave + WHITE[index])
  })

  function strike(pitch) {
    playNote(pitch)
    trigger(pitch, pitch < 60 ? 'l' : 'r')
    if (clock.press(pitch)) {
      stillTime = clock.time
      announce(`Score ${clock.score}`)
    }
    refresh()
  }

  function trigger(pitch, hand, hold = 115) {
    rail.press(pitch)
    releases.set(pitch, at + hold)
    fxUntil = Math.max(fxUntil, at + hold + 300)
    energy[hand] = 1
    if (motion.matches) {
      rail.showChord(true, [rail.keys.find((key) => key.semi === pitch)?.i].filter(Number.isInteger))
      rail.release(pitch)
      releases.delete(pitch)
    } else animator.wake()
  }

  function resize() {
    const baseH = Math.max(30, Math.min(76, railCanvas.clientHeight * .22))
    if (baseH !== Number(keysRoot.dataset.height)) {
      keysRoot.dataset.height = baseH
      keysRoot.style.height = baseH + 'px'
      rail.configure({ baseH })
      releases.clear()
    }
    render()
  }

  function clearLight() {
    rail.clear()
    releases.clear()
    fxUntil = at
    energy.l = energy.r = 0
  }

  const announce = (text) => { live.textContent = text }

  function tellClock() {
    announce(`Bar ${clock.bar} of 16. Score ${clock.score}.`)
  }

  function drawNotes() {
    rail.tick(at)
    const time = motion.matches ? (clock.pending?.at ?? stillTime) : clock.time
    drawFall(notesCanvas, rail, SONG, time, clock.hands, 1.8, 1.9)
  }

  function picture(canvas) {
    const context = canvas.getContext('2d')
    context.clearRect(0, 0, canvas.width, canvas.height)
    for (const layer of [railCanvas, notesCanvas]) {
      if (layer.width && layer.height) context.drawImage(layer, 0, 0, canvas.width, canvas.height)
    }
  }

  function render() {
    drawNotes()
    if (room.dataset.handoff === 'phone') picture(phone)
    if (room.dataset.handoff === 'transfer') picture(transfer)
    if (clock.bar !== lastBar) {
      bar.textContent = count.textContent = `Bar ${clock.bar} of 16`
      lastBar = clock.bar
    }
    scrub.value = clock.time
    scrub.setAttribute('aria-valuetext', count.textContent)
    progress.style.transform = `scaleX(${(motion.matches ? stillTime : clock.time) / DURATION})`
    if (clock.score !== lastScore) {
      score.textContent = clock.score
      if (!motion.matches && clock.score > lastScore && lastScore >= 0) {
        score.getAnimations().forEach((animation) => animation.cancel())
        score.animate([{ transform: 'scale(1.16)' }, { transform: 'scale(1)' }], 180)
      }
      lastScore = clock.score
    }
    const target = clock.pending?.pitch
    if (announcedWait !== target) {
      if (announcedWait !== null) buttonByNote.get(announcedWait)?.removeAttribute('data-target')
      if (target != null) {
        buttonByNote.get(target)?.setAttribute('data-target', '')
        announce(`Waiting for ${noteName(target)}`)
      }
      announcedWait = target
    }
    const waiting = target == null ? '' : `Waiting for ${noteName(target)}`
    if (status.textContent !== waiting) status.textContent = waiting
    const transport = clock.playing ? 'Pause' : 'Play'
    if (play.textContent !== transport) play.textContent = transport
    for (const hand of ['l', 'r']) walls[hand].style.opacity = room.dataset.handoff === 'phone' || room.dataset.handoff === 'transfer' ? 0 : motion.matches ? .7 : .4 + .6 * energy[hand]
  }

  const refresh = () => { render(); if (clock.playing) animator.wake() }

  function tick(_now, dt) {
    at += dt
    const wasPlaying = clock.playing
    for (const [pitch, until] of releases) if (at >= until) {
      rail.release(pitch)
      releases.delete(pitch)
    }
    for (const hand of ['l', 'r']) energy[hand] *= Math.exp(-dt / 700)
    for (const note of clock.step(dt)) {
      stillTime = note.at
      trigger(note.pitch, note.hand, note.length * 900)
      audioQueue.push({ pitch: note.pitch, at: at + syncMs })
    }
    if (wasPlaying && !clock.playing) tellClock()
    while (audioQueue.length && audioQueue[0].at <= at) playNote(audioQueue.shift().pitch, 0, .15)
    render()
    return (clock.playing && !clock.pending) || at < fxUntil || audioQueue.length > 0 || energy.l + energy.r > .03 || Boolean(handoff)
  }

  function settle() {
    handoff = null
    for (const animation of animations) animation.cancel()
    animations = []
    room.removeAttribute('data-handoff')
    remote.inert = false
    if (motion.matches) {
      clock.play(false)
      stillTime = clock.time
      rail.showChord(true, [0, 12, 19])
    }
    refresh()
  }

  async function handOff() {
    if (handoff) return
    if (motion.matches || document.hidden) { settle(); return }
    const token = handoff = {}
    remote.inert = true
    room.dataset.handoff = 'phone'
    announce('Playing on iPhone.')
    phone.width = phone.clientWidth * 2
    phone.height = phone.clientHeight * 2
    clock.play(true)
    refresh()
    if (!phone.width || !phone.height) { settle(); return }
    const perform = async (element, frames, duration, delay = 0) => {
      const animation = element.animate(frames, { duration, delay, easing: 'cubic-bezier(.32,.72,0,1)', fill: 'both' })
      animations.push(animation)
      try { await animation.finished } catch (_error) {}
      return handoff === token
    }
    if (!await perform(phone, [{ opacity: .75 }, { opacity: 1 }], 1000)) return
    if (!await perform(panel, [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], 300)) return
    // Hold on the selected destination before moving the playing picture.
    if (!await perform(panel, [{ opacity: 1 }, { opacity: 1 }], 450)) return
    const box = phone.getBoundingClientRect(), to = notesCanvas.getBoundingClientRect(), base = room.getBoundingClientRect()
    const from = { left: box.left - base.left, top: box.top - base.top, width: box.width, height: box.height }
    for (const side in from) transfer.style[side] = from[side] + 'px'
    picture(transfer)
    if (!from.width || !from.height) { settle(); return }
    room.dataset.handoff = 'transfer'
    announce('Connecting to Living Room TV.')
    perform(glass, [{ opacity: 1 }, { opacity: 0 }], 210, 260)
    if (!await perform(transfer, [
      { transform: 'none' },
      { transform: `translate(${to.left - base.left - from.left}px,${to.top - base.top - from.top}px) scale(${to.width / from.width},${to.height / from.height})` }
    ], 420)) return
    room.dataset.handoff = 'remote'
    remote.inert = false
    energy.l = energy.r = 1
    if (!await perform(remote, [], 240)) return
    settle()
    animator.wake()
    announce('Showing on Living Room TV.')
  }

  const animator = animateBand(room, tick, (entry) => {
    refreshKeys()
    if (!entry.isIntersecting) {
      if (handoff) settle()
      audioQueue.length = 0
      return
    }
  })
  watch(find('.phone-home'), (entry) => {
    const top = entry.rootBounds?.top ?? 0
    if (entry.boundingClientRect.top >= top) canEnter = true
    if (!entry.isIntersecting || called) return
    called = true
    if (canEnter && !motion.matches && !root.contains(document.activeElement)) handOff()
  })
  function seek(time) {
    clock.seek(time)
    audioQueue.length = 0
    stillTime = clock.time
    clearLight()
    render()
    tellClock()
    if (clock.playing) animator.wake()
  }
  scrub.max = DURATION
  scrub.addEventListener('input', () => seek(Number(scrub.value)))
  play.addEventListener('click', () => {
    clock.play(!clock.playing)
    refresh()
    if (!clock.playing) { audioQueue.length = 0; animator.wake() }
  })
  tv('Restart').addEventListener('click', () => seek(0))
  tv('Back').addEventListener('click', () => seek(clock.time - 5))
  wait.addEventListener('click', () => {
    clock.setWait(!clock.wait)
    wait.setAttribute('aria-pressed', String(clock.wait))
    refresh()
  })
  hands.addEventListener('click', () => {
    const choice = (handChoices.indexOf(clock.hands) + 1) % handChoices.length
    clock.select(handChoices[choice])
    hands.textContent = 'Hands: ' + ['Both', 'Right', 'Left'][choice]
    refresh()
  })
  sync.addEventListener('click', () => {
    syncPanel.hidden = !syncPanel.hidden
    sync.setAttribute('aria-expanded', String(!syncPanel.hidden))
  })
  function changeSync(delta) {
    syncMs = Math.max(0, Math.min(400, syncMs + delta))
    tv('SyncValue').value = `${syncMs} ms`
    sync.textContent = `TV delay ${syncMs} ms`
  }
  tv('SyncLess').addEventListener('click', () => changeSync(-10))
  tv('SyncMore').addEventListener('click', () => changeSync(10))
  syncPanel.addEventListener('keydown', (event) => { if (event.key === 'Escape') { sync.click(); sync.focus() } })
  replay.addEventListener('click', () => {
    called = true
    if (handoff) settle()
    handOff()
  })
  room.addEventListener('focusin', () => { if (handoff) settle() })
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return
    audioQueue.length = 0
    if (handoff) settle()
  })
  motion.addEventListener('change', () => {
    clearLight()
    rail.showChord(false)
    settle()
  })
  compact.addEventListener('change', () => { if (handoff) settle(); resize() })
  new ResizeObserver(resize).observe(railCanvas)
  settle()
}
