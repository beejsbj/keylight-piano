import { animateBand, motion, watch } from './loop.js'
import { keyboard, registerKeys, WHITE } from './keys.js'
import { playNote } from './synth.js'
import { createKeyLight } from './key-light-engine.js'
import { drawFall } from './fall.js'

const guide = document.querySelector('#handCard')
if (guide) mountGuide(guide)

function mountGuide(root) {
  const $ = (selector) => root.querySelector(selector)
  const canvas = $('#waitRail'), notes = $('#waitNotes'), title = $('#handTitle'), prompt = $('#waitPrompt')
  const picks = [...root.querySelectorAll('[data-note-pick]')]
  const pitches = WHITE.map((step) => 60 + step)
  const labels = ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C']
  const qwerty = 'ASDFGHJK'
  const phrase = [60, 62, 64, 65, 67]
  let now = 0, then = 0, litUntil = 0, index = 0
  const rail = createKeyLight(canvas, {
    observe: false, layers: 'split', firstSemi: 60, baseH: 60, whites: 8,
    clock: () => now, calm: () => motion.matches
  })
  rail.setHands(() => 'r')
  const buttons = keyboard($('#handKeys'), pitches, strike)
  for (const [pitch, button] of buttons) {
    button.dataset.pianoHand = 'r'
    const i = pitches.indexOf(pitch)
    if (i < 0) continue
    button.textContent = ''
    const noteEl = document.createElement('span')
    noteEl.textContent = labels[i]
    const keyEl = document.createElement('kbd')
    keyEl.textContent = qwerty[i]
    keyEl.setAttribute('aria-hidden', 'true')
    button.append(keyEl, noteEl)
  }
  const refreshKeys = registerKeys(root, () => animator.visible, (i) => strike(pitches[i]))

  for (const [i, pick] of picks.entries()) {
    pick.addEventListener('click', () => {
      index = i
      cue()
      draw()
      if (!motion.matches) animator.wake()
    })
  }

  function cue() {
    then = now
    const pitch = phrase[index], pos = pitches.indexOf(pitch)
    const note = labels[pos], key = qwerty[pos]
    picks.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)))
    for (const [p, button] of buttons) button.toggleAttribute('data-target', p === pitch)
    title.textContent = `Waiting for ${note}`
    prompt.textContent = `Tap the glowing ${note} key below, or press ${key} on your keyboard.`
  }

  function strike(pitch) {
    playNote(pitch)
    const key = rail.keys.find((k) => k.semi === pitch)
    if (motion.matches) rail.showChord(true, key ? [key.i] : [])
    else if (key) rail.light(key.i, { decay: 220 })
    litUntil = now + 300
    if (pitch === phrase[index]) {
      index = (index + 1) % phrase.length
      cue()
    }
    draw()
    if (!motion.matches) animator.wake()
  }

  function draw() {
    rail.tick(now)
    const age = now - then
    const pitch = phrase[index]
    const blend = motion.matches ? 1 : Math.min(1, age / 460)
    drawFall(notes, rail, [{ pitch, hand: 'r', at: 1, length: .3 }], .08 + blend * .92, 'both', 1)
    const value = motion.matches || age > 3440 ? .8 : .35 + .65 * (.5 - .5 * Math.cos(Math.max(0, age - 240) / 1600 * 2 * Math.PI))
    buttons.get(phrase[index]).style.setProperty('--breath', value)
  }

  const animator = animateBand(root, (_stamp, ms) => {
    now += ms
    draw()
    return now - then < 3500 || now < litUntil
  }, (entry) => {
    refreshKeys()
    if (entry.isIntersecting && !motion.matches) animator.wake()
  })
  motion.addEventListener('change', () => {
    rail.showChord(false)
    if (motion.matches) animator.stop()
    draw()
  })
  new ResizeObserver(draw).observe(canvas)
  cue()
  draw()
}

const hardware = document.querySelector('#hardwarePreview')
if (hardware) {
  const choices = [...hardware.querySelectorAll('button')]
  choices.forEach((button, index) => button.addEventListener('click', () => {
    choices.forEach((choice) => choice.setAttribute('aria-pressed', String(choice === button)))
    hardware.toggleAttribute('data-snapped', Boolean(index))
  }))
}

const course = document.querySelector('#course')
if (course) {
  const items = [...course.querySelectorAll('.course-path li')]
  const buttons = items.map((item) => item.querySelector('button'))
  const [level, lesson] = course.querySelector('.course-lesson').children
  const barLevel = course.querySelector('#courseBarLevel')
  const barTitle = course.querySelector('#courseBarTitle')
  const sensors = items.map((item) => item.appendChild(document.createElement('i')))
  const phone = matchMedia('(max-width: 640px)')
  let active = -1, picked = false
  course.style.setProperty('--last', items.length - 1)
  function setLevel(next) {
    if (next === active || next < 0 || next >= items.length) return
    buttons[active]?.removeAttribute('aria-current')
    active = next
    buttons[active].setAttribute('aria-current', 'step')
    const item = items[active]
    items.forEach((el, i) => el.toggleAttribute('data-done', i < active))
    level.textContent = `Level ${active + 1}, first lesson`
    lesson.textContent = item.dataset.lesson
    if (barLevel) barLevel.textContent = `Level ${active + 1} of ${items.length}`
    if (barTitle) barTitle.textContent = `${buttons[active].textContent} · ${item.dataset.lesson}`
    course.style.setProperty('--level', active)
  }
  buttons.forEach((button, i) => button.addEventListener('click', () => {
    picked = phone.matches
    setLevel(i)
  }))
  for (const sensor of sensors) {
    watch(sensor, () => {
      if (phone.matches && picked) return
      setLevel(Math.max(0, sensors.findLastIndex((s) => s.getBoundingClientRect().top < innerHeight)))
    })
  }
  setLevel(0)
}

const download = document.querySelector('#download')
if (download) {
  const horizon = download.querySelector('#downloadKeys')
  const choices = [...download.querySelectorAll('[data-horizon]')]
  let hover
  function update() { horizon.dataset.choice = choices.find((link) => link === document.activeElement)?.dataset.horizon ?? hover ?? '' }
  for (const choice of choices) {
    choice.addEventListener('pointerenter', (event) => { if (event.pointerType !== 'touch') { hover = choice.dataset.horizon; update() } })
    choice.addEventListener('pointerleave', () => { hover = null; update() })
    choice.addEventListener('focus', update)
    choice.addEventListener('blur', () => queueMicrotask(update))
  }
}
