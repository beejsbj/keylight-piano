import { playNote } from './synth.js'

const studio = document.querySelector('#studio')
if (studio) {
  let active = studio.querySelector('.activities [aria-pressed="true"]')
  const status = studio.querySelector('#activityStatus')
  const panel = (button) => document.getElementById(button.getAttribute('aria-controls'))
  for (const button of studio.querySelectorAll('.activities button')) {
    button.addEventListener('click', () => {
      if (button === active) return
      panel(active).hidden = true
      active.setAttribute('aria-pressed', 'false')
      active = button
      const preview = panel(button)
      preview.hidden = false
      button.setAttribute('aria-pressed', 'true')
      status.textContent = preview.querySelector('h5').textContent + '. ' + preview.querySelector('p').textContent
    })
  }
  const chords = [...studio.querySelectorAll('[data-chord]')]
  for (const [index, button] of chords.entries()) {
    button.addEventListener('click', () => {
      chords.forEach((choice) => choice.setAttribute('aria-pressed', String(choice === button)))
      const roll = studio.querySelector('.playground-preview')
      roll.dataset.chord = index
      roll.dataset.take = roll.dataset.take === '1' ? '2' : '1'
      button.dataset.chord.split(' ').forEach((pitch) => playNote(Number(pitch), 0, .3))
    })
  }
}
