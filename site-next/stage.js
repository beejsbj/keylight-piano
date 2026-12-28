import { animateBand, motion } from './loop.js'
import { registerKeys } from './keys.js'
import { tone } from './synth.js'

// The hero stage: a cursor-reactive piano. Light rises from the key under the pointer (cobalt on the
// left half, amber on the right). Hover is silent; click, tap, drag or A to K play the WebAudio synth.
// Free play | Wait mode (Twinkle Twinkle Little Star). One canvas, one rAF loop that sleeps when idle.
const stage = document.getElementById('try')
const canvas = document.getElementById('stageCanvas')
const keysEl = document.getElementById('stageKeys')
const statusEl = document.getElementById('stageStatus')
const modeEl = document.getElementById('stageMode')
const tunesEl = document.getElementById('stageTunes')
const restartEl = document.getElementById('stageRestart')
const footEl = document.querySelector('.stage-foot')
const hero = document.getElementById('top')
const ctx = canvas && canvas.getContext('2d')

if (stage && ctx && keysEl && statusEl && modeEl && restartEl && footEl && hero) {
  const narrow = matchMedia('(max-width: 650px)')

  // Three fun white-key tunes (indices from middle C and lengths in beats), playable by click, tap or A to K.
  const TUNES = {
    twinkle: { name: 'Twinkle Twinkle Little Star', notes: [[0, 1], [0, 1], [4, 1], [4, 1], [5, 1], [5, 1], [4, 2], [3, 1], [3, 1], [2, 1], [2, 1], [1, 1], [1, 1], [0, 2]] },
    ode: { name: 'Ode to Joy', notes: [[2, 1], [2, 1], [3, 1], [4, 1], [4, 1], [3, 1], [2, 1], [1, 1], [0, 1], [0, 1], [1, 1], [2, 1], [2, 1.5], [1, .5], [1, 2]] },
    saints: { name: 'When the Saints', notes: [[0, 1], [2, 1], [3, 1], [4, 2], [0, 1], [2, 1], [3, 1], [4, 2], [0, 1], [2, 1], [3, 1], [4, 2], [2, 2], [0, 2], [2, 2], [1, 2]] }
  }
  const NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C']
  const ALL = ['C', 'D', 'E', 'F', 'G', 'A', 'B']
  const SHARP = ['C sharp', 'D sharp', 'F sharp', 'G sharp', 'A sharp']
  const WHITE_SEMI = [0, 2, 4, 5, 7, 9, 11]
  const BLACK_AFTER = [0, 1, 3, 4, 5]
  const BLACK_SEMI = [1, 3, 6, 8, 10]
  const TYPING = 'asdfghjk'
  let tuneId = 'twinkle', notes = []
  function loadTune(id) {
    tuneId = TUNES[id] ? id : 'twinkle'
    let beats = 0
    notes = TUNES[tuneId].notes.map(([key, length]) => { const note = { key, length, start: beats }; beats += length; return note })
    if (tunesEl) for (const b of tunesEl.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.tune === tuneId))
  }
  loadTune('twinkle')

  // ---------- keys ----------
  let keys = [], whites = [], whiteCount = 0, tuneFirst = 0
  function build() {
    const octaves = narrow.matches ? 1 : 2
    whiteCount = octaves * 7 + 1
    tuneFirst = narrow.matches ? 0 : 7
    const offset = narrow.matches ? 0 : -12 // two octaves start at C3 so the right-hand octave starts on middle C
    releaseAll()
    plumes.length = 0; bars.length = 0
    keys = []; whites = []
    keysEl.textContent = ''
    for (let w = 0; w < whiteCount; w++) {
      const o = Math.floor(w / 7), d = w % 7
      const semi = o * 12 + WHITE_SEMI[d] + offset
      const key = { kind: 'w', w, semi, cx: (w + .5) / whiteCount, wd: 1 / whiteCount, name: ALL[d], oct: 4 + Math.floor((semi + 0) / 12), short: w >= tuneFirst ? NAMES[w - tuneFirst] : null }
      key.label = key.name + key.oct
      key.hand = key.cx < .5 ? 'l' : 'r'
      whites.push(key); keys.push(key)
      if (BLACK_AFTER.includes(d) && w + 1 < whiteCount) {
        const bi = BLACK_AFTER.indexOf(d), bs = o * 12 + BLACK_SEMI[bi] + offset
        const black = { kind: 'b', w, semi: bs, cx: (w + 1) / whiteCount, wd: .62 / whiteCount, name: SHARP[bi], oct: 4 + Math.floor(bs / 12), short: null }
        black.label = black.name + ' ' + black.oct
        black.hand = black.cx < .5 ? 'l' : 'r'
        keys.push(black)
      }
    }
    for (const key of keys) {
      const el = document.createElement('button')
      el.type = 'button'
      el.className = 'key ' + key.kind
      el.dataset.hand = key.hand
      el.tabIndex = key.w === tuneFirst && key.kind === 'w' ? 0 : -1
      el.setAttribute('aria-label', key.label)
      if (key.kind === 'b') { el.style.left = (key.cx - key.wd / 2) * 100 + '%'; el.style.width = key.wd * 100 + '%' }
      const typed = key.kind === 'w' && key.w >= tuneFirst && key.w < tuneFirst + 8 ? TYPING[key.w - tuneFirst] : ''
      if (typed) { const hint = document.createElement('span'); hint.setAttribute('aria-hidden', 'true'); hint.textContent = typed.toUpperCase(); el.append(hint) }
      key.el = el; key.freq = 261.63 * 2 ** (key.semi / 12)
      keysEl.append(el)
    }
    resize(); update('', false); chord()
  }

  // reduced motion keeps a lit chord on the stage
  function chord() { whites.forEach((k, i) => k.el.classList.toggle('chord', motion.matches && [0, 2, 4, 7, 9, 11].includes(i))) }

  // the key under a point (x, y in canvas pixels, canvas bottom = top of the keys)
  function keyAt(x, y) {
    const f = x / width
    if (f < 0 || f > 1) return null
    const drop = y - height // below zero: above the keys
    if (drop > keysEl.clientHeight) return null
    if (drop < keysEl.clientHeight * .62) for (const k of keys) if (k.kind === 'b' && Math.abs(f - k.cx) < k.wd / 2) return k
    return whites[Math.min(whiteCount - 1, Math.floor(f * whiteCount))]
  }

  // ---------- light ----------
  let width = 0, height = 0, dpr = 1
  const plumes = [], bars = [], held = new Set(), lit = new Map()
  const sprites = {}
  function sprite(rgb) {
    const c = document.createElement('canvas'); c.width = 64; c.height = 256
    const g = c.getContext('2d')
    const v = g.createLinearGradient(0, 0, 0, 256)
    v.addColorStop(0, `rgba(${rgb},0)`); v.addColorStop(.5, `rgba(${rgb},.4)`); v.addColorStop(1, `rgba(${rgb},1)`)
    g.fillStyle = v; g.fillRect(0, 0, 64, 256)
    g.globalCompositeOperation = 'destination-in'
    const h = g.createLinearGradient(0, 0, 64, 0)
    h.addColorStop(0, 'rgba(0,0,0,0)'); h.addColorStop(.5, 'rgba(0,0,0,1)'); h.addColorStop(1, 'rgba(0,0,0,0)')
    g.fillStyle = h; g.fillRect(0, 0, 64, 256)
    return c
  }
  sprites.l = sprite('134,182,255'); sprites.r = sprite('255,138,61')
  const SOLID = { l: '#86b6ff', r: '#ff8a3d' }
  const RISE = 140, DECAY = 520

  function plume(key, gain, delay = 0) {
    if (plumes.length > 28) plumes.shift()
    plumes.push({ key, gain, t0: performance.now() + delay })
    glow(key, performance.now() + delay)
    wake()
  }
  function glow(key, at) { key.el.classList.add('glow'); lit.set(key, at + DECAY) }

  const pointers = new Map()
  let mode = 'free', step = 0, position = -1.75
  let cx = 0, cy = 0, sx = 0, sy = 0, inside = false, hovered = null, last = 0

  function drawPlume(key, alpha, rise) {
    const wide = key.wd * width * (key.kind === "b" ? 1.3 : .8)
    const h = Math.min(height * .72, 96 + rise)
    ctx.globalAlpha = Math.min(1, alpha)
    ctx.drawImage(sprites[key.hand], key.cx * width - wide / 2, height - h, wide, h)
  }

  function paint(now) {
    ctx.clearRect(0, 0, width, height)
    if (mode === 'wait' && notes[step]) {
      const lane = Math.max(34, Math.min(56, height / 9))
      for (const note of notes.slice(step)) {
        const lower = height - (note.start - position) * lane
        const bar = note.length * lane - 6
        if (lower < 0 || lower - bar >= height) continue
        const k = whites[tuneFirst + note.key], w = k.wd * width * .5
        ctx.globalAlpha = Math.max(0, Math.min(1, (lower - height * .5) / (height * .22)))
        ctx.fillStyle = SOLID.r
        ctx.beginPath(); ctx.roundRect(k.cx * width - w / 2, lower - bar, w, bar, 6); ctx.fill()
      }
    }
    for (const b of bars) {
      const end = b.end === null ? now : b.end
      const top = height - (now - b.t0) * .18, bottom = b.end === null ? height : height - (now - end) * .18
      if (bottom < 0 || top > height) continue
      const k = b.key, w = k.wd * width * (k.kind === 'b' ? .7 : .5)
      ctx.globalAlpha = Math.max(0, Math.min(1, 1 - (now - end) / 1300)) * .95
      ctx.fillStyle = SOLID[k.hand]
      ctx.beginPath(); ctx.roundRect(k.cx * width - w / 2, top, w, Math.max(6, bottom - top), 6); ctx.fill()
    }
    for (const p of plumes) {
      const t = now - p.t0
      if (t < 0) continue
      drawPlume(p.key, p.gain * Math.exp(-t / DECAY), RISE * t / 1000)
    }
    if (inside && !motion.matches) {
      ctx.globalAlpha = .75; ctx.strokeStyle = '#f2efe8'; ctx.lineWidth = 1.5
      ctx.beginPath(); ctx.arc(sx, Math.min(sy, height - 14), 9, 0, 6.283); ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  // reduced motion: a still frame with a lit chord (and the key under the pointer, instantly)
  function paintStill() {
    ctx.clearRect(0, 0, width, height)
    const chord = [0, 2, 4, 7, 9, 11].map((i) => whites[i]).filter(Boolean)
    for (const k of chord) drawPlume(k, .5, 120)
    for (const k of held) drawPlume(k, .9, 150)
    if (hovered) drawPlume(hovered, .8, 140)
    if (mode === 'wait' && notes[step]) {
      const k = whites[tuneFirst + notes[step].key], w = k.wd * width * .5
      ctx.globalAlpha = 1; ctx.fillStyle = SOLID.r
      ctx.beginPath(); ctx.roundRect(k.cx * width - w / 2, height - 76, w, 70, 6); ctx.fill()
    }
    ctx.globalAlpha = 1
  }

  function tick(now, elapsed) {
    if (motion.matches) { paintStill(); return false }
    const dt = elapsed / 1000
    // pointer: dt-normalised lerp, and every key boundary it crosses raises a plume
    const a = 1 - Math.exp(-dt / .07)
    const px = sx, py = sy
    sx += (cx - sx) * a; sy += (cy - sy) * a
    if (inside) {
      const n = Math.max(1, Math.ceil(Math.abs(sx - px) / Math.max(4, width / whiteCount / 3)))
      for (let i = 1; i <= n; i++) {
        const k = keyAt(px + (sx - px) * i / n, py + (sy - py) * i / n)
        if (k && k !== hovered) { hovered = k; plume(k, k.kind === 'b' ? .75 : .9) }
        else if (!k) hovered = null
      }
    }
    if (mode === 'wait' && notes[step] && position < notes[step].start) position = Math.min(notes[step].start, position + dt * 2.6)
    for (let i = plumes.length - 1; i >= 0; i--) if (now - plumes[i].t0 > 1500) plumes.splice(i, 1)
    for (let i = bars.length - 1; i >= 0; i--) if (bars[i].end !== null && now - bars[i].end > 1300) bars.splice(i, 1)
    for (const [k, until] of lit) if (now > until && !held.has(k)) { k.el.classList.remove('glow'); lit.delete(k) }
    paint(now)
    const moving = Math.abs(cx - sx) > .5 || Math.abs(cy - sy) > .5 || plumes.length || bars.length || (mode === 'wait' && notes[step] && position < notes[step].start)
    return moving || now - last < 600
  }
  function wake() {
    last = performance.now()
    if (motion.matches) { paintStill(); return }
    animator.wake()
  }

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2)
    width = canvas.clientWidth; height = canvas.clientHeight
    canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (motion.matches) paintStill(); else paint(performance.now())
  }

  // ---------- playing ----------
  function press(key) {
    if (held.has(key)) return
    clearTimeout(key.off)
    held.add(key)
    key.pressedAt = performance.now()
    key.el.classList.add('on', 'down')
    tone(key.freq)
    plume(key, 1)
    key.bar = { key, t0: key.pressedAt, end: null }
    bars.push(key.bar)
    if (mode === 'wait') judge(key)
  }
  function release(key) {
    if (!held.has(key)) return
    held.delete(key)
    if (key.bar) { key.bar.end = performance.now(); key.bar = null }
    // a quick tap still shows a full 60ms press
    key.off = setTimeout(() => { key.el.classList.remove('on', 'down'); if (motion.matches) paintStill(); else wake() }, Math.max(0, 60 - (performance.now() - key.pressedAt)))
  }
  // everything lifts: tab switch, a rebuild of the keys, a lost pointer
  function releaseAll() {
    for (const key of [...held]) release(key)
    for (const b of bars) if (b.end === null) b.end = performance.now()
    for (const key of keys) { clearTimeout(key.off); key.bar = null; key.el.classList.remove('on', 'down', 'glow') }
    held.clear(); lit.clear(); pointers.clear(); hovered = null
    if (!keys.length) return
    if (motion.matches) paintStill(); else wake()
  }

  let say = 0
  function announce(text) {
    // the same words twice in a row are not read out again, so clear first and set them again a moment later
    const mine = ++say
    if (statusEl.textContent === text) { statusEl.textContent = ''; setTimeout(() => { if (mine === say) statusEl.textContent = text }, 60) }
    else statusEl.textContent = text
  }
  function update(message, speak = true) {
    const next = mode === 'wait' && notes[step] ? whites[tuneFirst + notes[step].key] : null
    for (const k of keys) {
      k.el.classList.toggle('next', k === next)
      k.el.setAttribute('aria-label', k === next ? k.label + ', play next' : k.label)
    }
    let text
    if (mode === 'free') text = 'Free play. Move across the keys to light them, click or tap to play.'
    else if (!notes[step]) text = `You played ${TUNES[tuneId].name}. Pick another song or restart.`
    else text = `${message}Note ${step + 1} of ${notes.length}. Play ${NAMES[notes[step].key]}${notes[step].key === 7 ? ' high' : ''} (key ${TYPING[notes[step].key].toUpperCase()}).`
    if (speak) announce(text); else statusEl.textContent = text
    restartEl.hidden = mode !== 'wait'
    if (tunesEl) tunesEl.hidden = mode !== 'wait'
    if (motion.matches) { position = notes[step] ? notes[step].start : position; paintStill() } else wake()
  }
  function judge(key) {
    if (!notes[step]) return
    const want = whites[tuneFirst + notes[step].key]
    if (key !== want) {
      const index = key.kind === 'w' && key.w >= tuneFirst ? key.w - tuneFirst : -1
      update(`That was ${index >= 0 ? NAMES[index] + (index === 7 ? ' high' : '') : key.label}. Try again. `)
      return
    }
    step++
    update('')
  }
  function setMode(next) {
    mode = next; step = 0; position = -1.75
    for (const b of modeEl.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode))
    update(mode === 'wait' ? `Wait mode: ${TUNES[tuneId].name}. ` : '')
  }

  // ---------- input ----------
  const rect = () => canvas.getBoundingClientRect()
  hero.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return
    const r = rect()
    cx = e.clientX - r.left; cy = e.clientY - r.top
    if (!inside) { sx = cx; sy = cy; inside = true; hovered = null }
    if (motion.matches) {
      const k = e.target.closest && e.target.closest('.key') ? keys.find((x) => x.el === e.target.closest('.key')) : keyAt(cx, cy)
      if (k !== hovered) { if (hovered) hovered.el.classList.remove('glow'); hovered = k || null; if (hovered) hovered.el.classList.add('glow'); paintStill() }
      return
    }
    wake()
  })
  hero.addEventListener('pointerleave', () => {
    inside = false; hovered = null
    if (motion.matches) { for (const k of keys) if (!held.has(k)) k.el.classList.remove('glow'); paintStill() } else wake()
  })

  const byEl = (el) => keys.find((k) => k.el === el)
  keysEl.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.key')
    if (!el || (e.pointerType === 'mouse' && e.button !== 0)) return
    const key = byEl(el)
    pointers.set(e.pointerId, key)
    try { keysEl.setPointerCapture(e.pointerId) } catch (_e) { /* capture is a nicety */ }
    press(key)
    e.preventDefault()
  })
  keysEl.addEventListener('pointermove', (e) => {
    const current = pointers.get(e.pointerId)
    if (!current) return
    const r = rect()
    const k = keyAt(e.clientX - r.left, e.clientY - r.top)
    if (k && k !== current) { release(current); pointers.set(e.pointerId, k); press(k) }
  })
  const lift = (e) => { const current = pointers.get(e.pointerId); if (current) { release(current); pointers.delete(e.pointerId) } }
  keysEl.addEventListener('pointerup', lift)
  keysEl.addEventListener('pointercancel', lift)
  keysEl.addEventListener('lostpointercapture', lift)
  addEventListener('blur', releaseAll)
  // Enter and Space on a focused key arrive as clicks with no pointer behind them
  keysEl.addEventListener('click', (e) => {
    if (e.detail !== 0) return
    const key = byEl(e.target.closest('.key'))
    if (key) { press(key); release(key) }
  })
  keysEl.addEventListener('keydown', (e) => {
    const moveBy = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
    const index = keys.findIndex((k) => k.el === document.activeElement)
    if (moveBy && index !== -1) {
      const target = keys[Math.max(0, Math.min(keys.length - 1, index + moveBy))]
      for (const k of keys) k.el.tabIndex = -1
      target.el.tabIndex = 0; target.el.focus(); e.preventDefault()
    }
  })

  const refreshKeys = registerKeys(hero, () => animator.visible, (i) => {
    const key = whites[tuneFirst + i]
    if (!key) return
    const alreadyHeld = held.has(key)
    press(key)
    if (!alreadyHeld) return () => release(key)
  })

  modeEl.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && b.dataset.mode !== mode) setMode(b.dataset.mode) })
  if (tunesEl) tunesEl.addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (!b || !b.dataset.tune) return
    loadTune(b.dataset.tune); step = 0; position = -1.75
    if (mode !== 'wait') setMode('wait'); else update(`${TUNES[tuneId].name}. `)
  })
  for (const el of document.querySelectorAll('[data-try-wait]')) el.addEventListener('click', () => { if (mode !== 'wait') setMode('wait'); stage.focus({ preventScroll: true }) })
  restartEl.addEventListener('click', () => { step = 0; position = -1.75; update('Restarted. ') })

  // ---------- lifecycle ----------
  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas); else addEventListener('resize', resize)
  const animator = animateBand(stage, tick, (entry) => {
    hero.classList.toggle('is-away', !entry.isIntersecting)
    refreshKeys()
    if (entry.isIntersecting) wake()
  }, 1)
  document.addEventListener('visibilitychange', () => {
    hero.classList.toggle('is-away', !animator.visible)
    if (document.hidden) releaseAll()
  })
  motion.addEventListener('change', () => { animator.stop()
    for (const k of keys) k.el.classList.remove('glow'); chord(); resize(); wake() })
  narrow.addEventListener('change', () => { step = 0; position = -1.75; build() })

  modeEl.hidden = false
  footEl.hidden = false
  build()
  // the one entrance: a sweep of light along the keys, once (a still chord with reduced motion)
  if (!motion.matches) whites.forEach((k, i) => plume(k, .55, i * 26))
  // the status becomes a live region only now, so nothing is announced just because the page loaded
  setTimeout(() => { statusEl.setAttribute('role', 'status'); statusEl.setAttribute('aria-live', 'polite') }, 800)
}
