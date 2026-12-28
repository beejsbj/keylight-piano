export const WHITE = [0, 2, 4, 5, 7, 9, 11, 12]
const TYPING = 'asdfghjk'
const NAMES = ['C', 'C sharp', 'D', 'D sharp', 'E', 'F', 'F sharp', 'G', 'G sharp', 'A', 'A sharp', 'B']
export const noteName = (note) => NAMES[note % 12] + (NAMES[note % 12].length > 1 ? ' ' : '') + (Math.floor(note / 12) - 1)

const bands = []
const held = new Map()
let active

function route() {
  const visible = bands.filter((band) => band.visible())
  const next = visible.find((band) => band.root.contains(document.activeElement)) ||
    visible.find((band) => band.hover)
  if (next === active) return next
  if (active) active.root.classList.remove('keys-active')
  if (next) next.root.classList.add('keys-active')
  active = next
  return active
}

export function registerKeys(root, visible, press) {
  const band = { root, visible, press, hover: false }
  bands.push(band)
  root.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'touch') return
    band.hover = true
    route()
  })
  root.addEventListener('pointerleave', () => { band.hover = false; route() })
  return route
}

document.addEventListener('focusin', route)
document.addEventListener('focusout', () => queueMicrotask(route))
document.addEventListener('visibilitychange', route)
document.addEventListener('keydown', (event) => {
  if (event.key.length !== 1 || event.repeat || event.defaultPrevented || event.isComposing ||
      event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
      event.target.closest?.('input, textarea, select, [contenteditable]') || held.has(event.code)) return
  const index = TYPING.indexOf(event.key.toLowerCase())
  if (index < 0) return
  const band = route()
  if (!band) return
  held.set(event.code, band.press(index))
  event.preventDefault()
})
document.addEventListener('keyup', (event) => {
  held.get(event.code)?.()
  held.delete(event.code)
})
window.addEventListener('blur', () => {
  for (const release of held.values()) release?.()
  held.clear()
})

// Native buttons give canvas keys a click, touch and screen-reader path.
export function keyboard(root, notes, play, onHover) {
  const buttons = new Map()
  const whites = notes.filter((note) => NAMES[note % 12].length === 1)
  for (const note of notes) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.note = note
    button.dataset.pianoHand = note < 60 ? 'l' : 'r'
    button.setAttribute('aria-label', noteName(note))
    button.tabIndex = note === notes[0] ? 0 : -1
    const white = whites.indexOf(note)
    if (white === -1) {
      const at = whites.findIndex((n) => n > note)
      button.className = 'accidental'
      button.style.setProperty('--key-left', `${(at - .31) / whites.length * 100}%`)
      button.style.setProperty('--key-width', `${.62 / whites.length * 100}%`)
    } else if (note % 12 === 0) {
      const label = document.createElement('span')
      label.textContent = 'C'
      label.setAttribute('aria-hidden', 'true')
      button.append(label)
    }
    button.addEventListener('click', () => play(note))
    if (onHover) button.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'touch' || event.buttons) onHover(note)
    })
    buttons.set(note, button)
    root.append(button)
  }
  root.addEventListener('focusin', (event) => {
    for (const button of buttons.values()) button.tabIndex = button === event.target ? 0 : -1
  })
  root.addEventListener('keydown', (event) => {
    const offset = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    const index = notes.indexOf(Number(event.target.dataset.note))
    if (!offset || index < 0) return
    const next = Math.min(notes.length - 1, Math.max(0, index + offset))
    buttons.get(notes[next]).focus()
    event.preventDefault()
  })
  return buttons
}

export function pianoNotes(first, last) {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index)
}
