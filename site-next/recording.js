import { animateBand, motion } from './loop.js'
import { createKeyLight } from './key-light-engine.js'
import { drawFall } from './fall.js'

const demo = document.querySelector('#recordingDemo')
if (demo) mount(demo)

function mount(root) {
  const $ = (selector) => root.querySelector(selector)
  const audio = $('audio'), wave = $('canvas'), scrub = $('input'), play = $('.listen-orb')
  const status = $('#recordingStatus'), scan = $('.recording-scan'), notesCanvas = $('#recordingNotes')
  const detail = $('#recordingDetail')
  const levels = [...root.querySelectorAll('[data-level]')]
  const steps = [...root.querySelectorAll('.recording-stages li')]
  const ctx = wave.getContext('2d')
  const hands = new Map()
  // The rail shows the sounding chord without a release animation.
  const rail = createKeyLight($('#recordingRail'), {
    observe: false, layers: 'split', firstSemi: 36, whites: 28, baseH: 40, calm: () => true
  })
  rail.setHands((key) => hands.get(key.semi))
  const previewAt = 4.6
  let data, notes = [], position = previewAt, stage = -1, valueText, atPreview = true

  function render() {
    if (!data) return
    const time = audio.readyState ? audio.currentTime : position
    let at = motion.matches ? 0 : time
    hands.clear()
    for (const note of notes) {
      if (note.at > time) break
      const end = note.at + note.length
      if (time < end) hands.set(note.pitch, note.hand)
      // In reduced motion, advance only at onsets and releases.
      at = Math.max(at, time < end ? note.at : end)
    }
    const next = time >= 2.2 ? 2 : time >= .95 ? 1 : 0
    if (stage !== next) {
      stage = next
      root.dataset.stage = ['listen', 'scan', 'ready'][stage]
      steps.forEach((step, i) => {
        if (i === stage) step.setAttribute('aria-current', 'step')
        else step.removeAttribute('aria-current')
      })
      if (!status.hasAttribute('data-error')) status.textContent = steps[stage].textContent
    }
    const label = `${time.toFixed(1)} seconds, ${steps[stage].textContent}`
    if (label !== valueText) scrub.setAttribute('aria-valuetext', valueText = label)
    scan.style.transform = `translateX(${Math.min(1, at / data.duration) * 100}%)`
    if (document.activeElement !== scrub || !audio.paused) scrub.value = time

    const w = wave.clientWidth, h = wave.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2)
    const cw = Math.round(w * dpr), ch = Math.round(h * dpr)
    if (wave.width !== cw || wave.height !== ch) [wave.width, wave.height] = [cw, ch]
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const unit = w / data.peaks.length
    const waveHeight = stage === 1 ? h * .60 : h
    for (const [i, peak] of data.peaks.entries()) {
      const height = Math.max(1, peak / 255 * waveHeight * .86)
      ctx.fillStyle = i / data.peaks.length <= at / data.duration ? '#86b6ff' : '#7c7875'
      ctx.fillRect(i * unit, (waveHeight - height) / 2, Math.max(1, unit * .7), height)
    }
    if (stage === 1) for (const note of notes) {
      const x = note.at / data.duration * w, y = h - 4 - Math.max(0, Math.min(1, (note.pitch - 36) / 48)) * h * .32
      ctx.fillStyle = note.at > at ? '#586578' : note.hand === 'l' ? '#86b6ff' : '#ff8a3d'
      ctx.fillRect(x, y, Math.max(3, w * .04), 2)
    }

    rail.showChord(true, rail.keys.filter((key) => hands.has(key.semi)).map((key) => key.i))
    drawFall(notesCanvas, rail, notes, at, 'both', 2.4)
  }

  function seek(seconds) {
    atPreview = false
    position = seconds
    if (audio.readyState) audio.currentTime = seconds
    scrub.value = seconds
    render()
  }

  const TIER_INFO = {
    easy: [0, 'Right-hand melody only'],
    medium: [1, 'Melody plus left-hand bass'],
    full: [2, 'Complete two-hand chords and melody']
  }

  function difficulty(level) {
    const [maxTier, desc] = TIER_INFO[level] || TIER_INFO.full
    notes = data.onsets
      .filter((note) => note.tier <= maxTier)
      .map((note) => ({ ...note, length: note.dur }))
    levels.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.level === level)))
    if (detail) detail.textContent = `${notes.length} notes · ${desc}`
    render()
  }

  const animator = animateBand(root, () => {
    render()
    return !audio.paused
  }, ({ isIntersecting }) => { if (!isIntersecting) audio.pause() })
  document.addEventListener('visibilitychange', () => { if (document.hidden) audio.pause() })

  function showError(message) {
    status.setAttribute('data-error', '')
    status.textContent = message
  }

  play.addEventListener('click', async () => {
    if (!audio.paused) return audio.pause()
    if (audio.ended || atPreview) seek(0)
    try { await audio.play() }
    catch { showError('The example recording could not play. You can still scrub the notes.') }
  })
  audio.addEventListener('play', () => {
    root.setAttribute('data-playing', '')
    play.setAttribute('aria-label', 'Pause example recording')
    status.removeAttribute('data-error')
    status.textContent = steps[stage]?.textContent || ''
    animator.wake()
  })
  for (const type of ['pause', 'ended']) audio.addEventListener(type, () => {
    root.removeAttribute('data-playing')
    play.setAttribute('aria-label', 'Listen to example recording')
    render()
  })
  audio.addEventListener('seeked', render)
  audio.addEventListener('loadedmetadata', () => { audio.currentTime = position })
  scrub.addEventListener('input', () => seek(Number(scrub.value)))
  scrub.addEventListener('keydown', (event) => {
    const direction = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key]
    if (!direction || !data) return
    const at = Number(scrub.value)
    const target = direction === 1 ? notes.find((note) => note.at > at + .004)
      : notes.findLast((note) => note.at < at - .004)
    seek(target?.at ?? (direction === 1 ? data.duration : 0))
    event.preventDefault()
  })
  levels.forEach((button) => button.addEventListener('click', () => difficulty(button.dataset.level)))
  motion.addEventListener('change', render)
  new ResizeObserver(render).observe(notesCanvas)

  fetch('audio/piano-example.json').then((response) => {
    if (!response.ok) throw new Error(response.status)
    return response.json()
  }).then((analysis) => {
    data = analysis
    position = Math.min(previewAt, data.duration * 0.48)
    difficulty('full')
    audio.preload = 'metadata'
    scrub.max = data.duration
    scrub.value = position
    for (const control of [scrub, play, ...levels]) control.disabled = false
  }).catch(() => showError('The example recording could not load.'))
}
