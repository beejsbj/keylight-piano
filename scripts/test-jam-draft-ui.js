// Jam screen: the unfinished-loop banner and the save-on-hide wiring (renderer/jam/jam-ui.js), against a small fake DOM:
// node scripts/test-jam-draft-ui.js
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n++ }
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); n++ }

// ---- a tiny DOM: enough for the Jam screen to build itself and be clicked
class El {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase(); this.ownerDocument = doc; this.children = []; this.attrs = {}; this.listeners = {}
    this.style = {}; this.hidden = false; this._text = ''; this.value = ''; this.checked = false; this.parent = null
    const set = new Set()
    this.classList = { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c), toggle: (c, on) => { const v = on === undefined ? !set.has(c) : !!on; v ? set.add(c) : set.delete(c); return v } }
    this.focused = 0
  }
  set className(v) { this.attrs.class = v } get className() { return this.attrs.class || '' }
  get id() { return this.attrs.id || '' }
  set textContent(v) { this._text = String(v); this.children = [] }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join('') }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'hidden') this.hidden = true }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null }
  removeAttribute(k) { delete this.attrs[k] }
  appendChild(c) { c.parent = this; this.children.push(c); return c }
  append(...cs) { for (const c of cs) this.appendChild(typeof c === 'string' ? this.ownerDocument.createTextNode(c) : c) }
  replaceChildren(...cs) { this.children = []; this._text = ''; this.append(...cs) }
  remove() {}
  addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn) }
  removeEventListener(ev, fn) { this.listeners[ev] = (this.listeners[ev] || []).filter((f) => f !== fn) }
  dispatch(ev, extra = {}) { for (const fn of [...(this.listeners[ev] || [])]) fn({ type: ev, preventDefault() {}, target: this, ...extra }) }
  click() { this.dispatch('click') }
  focus() { this.focused++; this.ownerDocument.activeElement = this }
  getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 40 } }
  querySelector() { return null } querySelectorAll() { return [] }
  find(pred, out = []) { if (pred(this)) out.push(this); for (const c of this.children) c.find && c.find(pred, out); return out }
}
function makeDocument() {
  const doc = {
    hidden: false, visibilityState: 'visible', listeners: {}, activeElement: null,
    createElement: (t) => new El(t, doc),
    createTextNode: (t) => { const e = new El('#text', doc); e._text = String(t); return e },
    addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn) },
    removeEventListener(ev, fn) { this.listeners[ev] = (this.listeners[ev] || []).filter((f) => f !== fn) },
    dispatch(ev) { for (const fn of [...(this.listeners[ev] || [])]) fn({ type: ev }) },
    documentElement: { classList: { contains: () => false } },
    body: null
  }
  const win = {
    listeners: {},
    addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn) },
    removeEventListener(ev, fn) { this.listeners[ev] = (this.listeners[ev] || []).filter((f) => f !== fn) },
    dispatch(ev) { for (const fn of [...(this.listeners[ev] || [])]) fn({ type: ev }) },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  }
  doc.defaultView = win
  doc.body = new El('body', doc)
  return { doc, win }
}

const button = (root, label) => {
  const hits = root.find((e) => e.tagName === 'BUTTON' && (e.getAttribute('aria-label') === label || e.textContent === label))
  assert.ok(hits.length, `button ${label}`)
  return hits[0]
}

async function main() {
  const J = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'jam', 'jam-ui.js')).href)
  const S = await import(pathToFileURL(path.join(__dirname, '..', 'renderer', 'jam', 'session.js')).href)

  // timers: the 2 s draft timer is captured instead of waiting for it
  const realInterval = globalThis.setInterval
  const intervals = []
  globalThis.setInterval = (fn, ms) => { intervals.push({ fn, ms }); return intervals.length }
  const realClear = globalThis.clearInterval
  globalThis.clearInterval = () => {}

  const audioDeps = () => {
    const track = () => ({
      noteOn: () => ({}), noteOff() {}, hit() {}, setMute() {}, setLevel() {}, setSend() {}, setInstrument: () => true,
      silence() {}, dispose() {}, bend() {}, press() {}, slide() {}
    })
    return { audioContext: () => ({ currentTime: 0, state: 'running' }), initAudio() {}, createTrack: track, jamFx: () => ({ setDelay() {}, setReverb() {} }), click() {}, instrumentList: () => [], cancelClicks() {} }
  }
  const makeStore = (initial = {}) => {
    const st = { data: new Map(Object.entries(initial).map(([k, v]) => [k, JSON.parse(JSON.stringify(v))])), log: [] }
    return Object.assign(st, {
      get: (k, f) => (st.data.has(k) ? JSON.parse(JSON.stringify(st.data.get(k))) : f),
      set: (k, v) => { st.log.push(['set', k]); st.data.set(k, JSON.parse(JSON.stringify(v))) },
      remove: (k) => { st.log.push(['remove', k]); st.data.delete(k) }
    })
  }
  const DRAFT = (track, slot, pitch = 60, bars = 2) => ({ v: 1, track, slot, at: 5, clip: { lengthBeats: 4 * bars, events: [{ t: 0, dur: 1, pitch, vel: 90, lift: 64, g: [] }] } })
  const mount = (initial, setupStore) => {
    const { doc, win } = makeDocument()
    const root = new El('div', doc)
    const store = makeStore(initial)
    setupStore?.(store)
    const handle = J.mountJam(root, { audio: audioDeps(), store, lights: null, exit() {} })
    return { doc, win, root, store, handle }
  }
  const banner = (root) => root.find((e) => e.getAttribute('aria-label') === 'Unfinished loop')[0]

  // Pointer and keyboard gestures on a pad share a single sounding voice.
  {
    const { handle, root, doc, win } = mount({})
    const pad = root.find((e) => e.className === 'jam-pad')[0]
    const touch = (pointerId) => pad.dispatch('pointerdown', { pointerId, button: 0 })
    const down = () => handle.state().heldNotes
    touch(1); touch(2)
    ok(down() === 1, 'a second touch on the same pad does not retrigger it')
    pad.dispatch('lostpointercapture', { pointerId: 1 })
    ok(down() === 1, 'the other touch is still sounding')
    pad.dispatch('keydown', { key: ' ' }); pad.dispatch('pointercancel', { pointerId: 2 })
    ok(down() === 1, 'a typed press owns the last voice after the pointer is cancelled')
    pad.dispatch('blur')
    ok(down() === 0, 'blur releases a typed press')
    touch(3); win.dispatch('blur')
    ok(down() === 0, 'window blur also releases touch')
    touch(3); handle.noteOn(60, 90, 2); handle.noteOn(60, 90, 3)
    ok(down() === 3, 'touch and two hardware channels stay independent after blur')
    handle.noteOff(60, 64, 2)
    ok(down() === 2, 'one key-up does not silence another channel')
    doc.hidden = true; doc.visibilityState = 'hidden'; doc.dispatch('visibilitychange')
    ok(down() === 0, 'backgrounding stops all live notes')
    doc.hidden = false; doc.visibilityState = 'visible'; touch(4)
    ok(down() === 1, 'the same pad can be used after resume')
    handle.releaseNotes(); pad.dispatch('pointerup', { pointerId: 4 })
    ok(down() === 0, 'a late key-up after unplug is harmless')
    handle.destroy()
  }

  // ---- no draft: no banner
  {
    const m = mount({})
    ok(banner(m.root).hidden, 'no banner without a draft')
    m.handle.destroy()
  }

  // ---- a good draft: the banner says what it holds; Keep puts it into its slot (with undo) and removes it
  {
    const m = mount({ 'lumi.jam.draft': DRAFT(3, 1) })
    const b = banner(m.root)
    ok(!b.hidden, 'banner shown')
    ok(b.textContent.includes('An unfinished loop was saved when Keylight closed (Lead, slot 2, 2 bars).'), b.textContent)
    ok(b.getAttribute('role') === 'region' && b.getAttribute('aria-label') === 'Unfinished loop', 'a labelled region')
    ok(!/[—–]/.test(b.textContent), 'no dashes in the copy')
    eq(m.handle.state().session.tracks[3].slots[1], null, 'never put in a slot by itself')
    button(m.root, 'Keep it').click()
    ok(m.handle.state().session.tracks[3].slots[1], 'kept into its slot')
    ok(m.handle.state().session.canUndo, 'with undo')
    ok(b.hidden, 'banner gone')
    ok(m.store.log.some((e) => e[0] === 'remove' && e[1] === 'lumi.jam.draft'), 'the draft is removed (not stored as null)')
    ok(!m.store.data.has('lumi.jam.draft'))
    // the session was saved before the draft was removed
    const iSet = m.store.log.findIndex((e) => e[0] === 'set' && e[1] === 'lumi.jam')
    const iRemove = m.store.log.findIndex((e) => e[0] === 'remove')
    ok(iSet >= 0 && iSet < iRemove, 'session saved first, then the draft removed')
    m.handle.destroy()
  }

  // ---- its slot is taken: the first empty one
  {
    const m = mount({ 'lumi.jam.draft': DRAFT(0, 0) })   // the drum track's slot 0 holds the starter beat
    button(m.root, 'Keep it').click()
    ok(m.handle.state().session.tracks[0].slots[1], 'went to the first empty slot')
    ok(m.handle.state().session.tracks[0].slots[0].events.length > 1, 'the loop that was there is untouched')
    m.handle.destroy()
  }

  // Neither a thrown nor a reported failure may discard a recoverable take.
  for (const failure of ['throw', 'false']) {
    for (const retry of ['close', 'button', 'pagehide']) {
      const m = mount({ 'lumi.jam.draft': DRAFT(2, 0) })
      const real = m.store.set
      m.store.set = (key, value) => {
        if (key !== 'lumi.jam') return real(key, value)
        if (failure === 'throw') throw Error('quota')
        return false
      }
      button(m.root, 'Keep it').click()
      ok(!banner(m.root).hidden, 'keep retry visible')
      ok(m.store.data.has('lumi.jam.draft'), 'a failed write keeps the original')
      button(m.root, 'Retry save').click()
      eq(m.handle.state().session.tracks[2].slots.filter(Boolean).length, 1, 'a retry never inserts a second copy')
      if (retry !== 'close') {
        m.store.set = real
        if (retry === 'button') button(m.root, 'Retry save').click()
        else m.win.dispatch('pagehide')
        ok(banner(m.root).hidden)
        eq(m.store.data.get('lumi.jam').tracks[2].slots.filter(Boolean).length, 1)
      }
      m.handle.destroy()
      eq(m.store.data.has('lumi.jam.draft'), retry === 'close')
    }
  }

  // A queued save must not confirm a Keep that Undo has already reversed.
  for (const track of [0, 2]) {
    const draft = DRAFT(track, 0)
    const m = mount({ 'lumi.jam.draft': draft })
    const real = m.store.set
    m.store.set = () => false
    button(m.root, 'Keep it').click()
    ok(!button(m.root, 'Undo').disabled)
    button(m.root, 'Undo').click()
    m.store.set = real
    m.win.dispatch('pagehide')
    eq(m.store.data.get('lumi.jam.draft'), draft, 'Undo keeps the recovery copy after a failed Keep')
    ok(!m.store.data.get('lumi.jam').keptDraft, 'no marker for a missing destination')
    ok(!banner(m.root).hidden && !button(m.root, 'Discard').hidden)
    button(m.root, 'Keep it').click()
    ok(!m.store.data.has('lumi.jam.draft'))
    eq(m.store.data.get('lumi.jam').tracks[track].slots[track === 0 ? 1 : 0], draft.clip)
    m.handle.destroy()
  }
  // A write that claims success without saving the clip must not discard the only copy.
  {
    const draft = DRAFT(2, 0)
    const m = mount({ 'lumi.jam.draft': draft })
    const real = m.store.set
    m.store.set = () => true
    button(m.root, 'Keep it').click()
    eq(m.store.data.get('lumi.jam.draft'), draft)
    m.store.set = real
    button(m.root, 'Retry save').click()
    ok(banner(m.root).hidden && !m.store.data.has('lumi.jam.draft'))
    eq(m.store.data.get('lumi.jam').tracks[2].slots[0], draft.clip)
    m.handle.destroy()
  }

  // The real store blocks writes to a key after a read error until a fresh
  // read succeeds. A retry of a successful Keep should only need to verify.
  {
    const draft = DRAFT(2, 0)
    const m = mount({ 'lumi.jam.draft': draft })
    const { get, set } = m.store
    let failing = true, blocked = false, writes = 0, reads = 0
    m.store.get = (key, fallback) => {
      if (key === 'lumi.jam') {
        reads++
        blocked = failing
        if (blocked) return fallback
      }
      return get(key, fallback)
    }
    m.store.set = (key, data) => {
      if (key === 'lumi.jam') {
        if (blocked) return false
        writes++
      }
      return set(key, data)
    }
    button(m.root, 'Keep it').click()
    button(m.root, 'Retry save').click()
    ok(m.store.data.has('lumi.jam.draft'))
    failing = false
    button(m.root, 'Retry save').click()
    ok(banner(m.root).hidden, 'fresh read recovers from a transient verification error')
    ok(!m.store.data.has('lumi.jam.draft'))
    eq(writes, 1, 'never overwrite an already verified loop')
    ok(reads >= 3)
    m.handle.destroy()
  }

  // The two localStorage writes can be separated by a crash or a failed remove.
  // Reopening must finish cleanup, including when Keep used a different slot.
  for (const track of [0, 2]) {
    const draft = DRAFT(track, 0)
    const m = mount({ 'lumi.jam.draft': draft })
    m.store.remove = () => false
    button(m.root, 'Keep it').click()
    const count = m.handle.state().session.tracks[track].slots.filter(Boolean).length
    m.handle.destroy()
    const saved = Object.fromEntries(m.store.data)
    ok(saved['lumi.jam'] && saved['lumi.jam.draft'], 'failed cleanup leaves both records')
    let remove
    const blocked = mount(saved, (store) => {
      remove = store.remove
      store.remove = () => { throw Error('cannot remove') }
    })
    button(blocked.root, 'Retry save').click()
    eq(blocked.handle.state().session.tracks[track].slots.filter(Boolean).length, count)
    ok(blocked.store.data.has('lumi.jam.draft'))
    blocked.store.remove = remove
    button(blocked.root, 'Retry save').click()
    ok(!blocked.store.data.has('lumi.jam.draft'))
    ok(banner(blocked.root).hidden)
    blocked.handle.destroy()
    const resumed = mount(saved)
    ok(banner(resumed.root).hidden, 'the saved take is not offered twice after a reload')
    ok(!resumed.store.data.has('lumi.jam.draft'))
    eq(resumed.handle.state().session.tracks[track].slots.filter(Boolean).length, count)
    resumed.handle.destroy()
    for (const other of [DRAFT(track, 0, 62), { ...draft, at: draft.at + 1 }]) {
      const changed = mount({ ...saved, 'lumi.jam.draft': other })
      ok(!banner(changed.root).hidden, 'never clear a different unfinished loop')
      ok(changed.store.data.has('lumi.jam.draft'))
      changed.handle.destroy()
    }
  }

  // ---- Discard removes it and nothing else changes
  {
    const m = mount({ 'lumi.jam.draft': DRAFT(2, 0) })
    button(m.root, 'Discard').click()
    ok(banner(m.root).hidden); ok(!m.store.data.has('lumi.jam.draft'), 'discarded')
    eq(m.handle.state().session.tracks[2].slots[0], null)
    m.handle.destroy()
  }

  // ---- leaving the screen without deciding keeps the draft for next time
  {
    const m = mount({ 'lumi.jam.draft': DRAFT(2, 0) })
    m.handle.destroy()
    ok(m.store.data.has('lumi.jam.draft'), 'still there')
  }

  // ---- a junk draft is never offered, and is cleaned away
  {
    const m = mount({ 'lumi.jam.draft': { v: 1, track: 9, slot: 0, at: 1, clip: { lengthBeats: 4, events: [] } } })
    ok(banner(m.root).hidden, 'junk: no banner')
    ok(!m.store.data.has('lumi.jam.draft'), 'junk removed')
    m.handle.destroy()
  }

  // ---- a full track asks before replacing, and Cancel keeps everything
  {
    const full = JSON.parse(S.createSession().serialise())
    const clip = { lengthBeats: 4, events: [{ t: 0, dur: 1, pitch: 50, vel: 90, lift: 64, g: [] }] }
    full.tracks[1].slots = [clip, clip, clip, clip]
    const m = mount({ 'lumi.jam': full, 'lumi.jam.draft': DRAFT(1, 2, 77) })
    button(m.root, 'Keep it').click()
    ok(!banner(m.root).hidden, 'still asking')
    ok(banner(m.root).textContent.includes('Every slot on Bass has a loop. Replace slot 3?'), banner(m.root).textContent)
    eq(m.handle.state().session.tracks[1].slots[2].events[0].pitch, 50, 'nothing replaced yet')
    button(m.root, 'Cancel').click()
    ok(m.store.data.has('lumi.jam.draft'), 'cancel keeps the draft')
    button(m.root, 'Keep it').click()
    button(m.root, 'Replace slot').click()
    eq(m.handle.state().session.tracks[1].slots[2].events[0].pitch, 77, 'replaced after asking')
    ok(banner(m.root).hidden && !m.store.data.has('lumi.jam.draft'))
    m.handle.destroy()
  }

  // ---- hiding or closing the page saves the session at once (the 500 ms save would be too late)
  {
    for (const how of ['visibilitychange', 'pagehide', 'freeze']) {
      const m = mount({})
      button(m.root, 'Faster by one beat per minute').click()
      ok(!m.store.log.some((e) => e[0] === 'set' && e[1] === 'lumi.jam'), `${how}: not saved yet`)
      if (how === 'visibilitychange') { m.doc.hidden = true; m.doc.visibilityState = 'hidden'; m.doc.dispatch('visibilitychange') }
      else if (how === 'pagehide') m.win.dispatch('pagehide')
      else m.doc.dispatch('freeze')
      ok(m.store.log.some((e) => e[0] === 'set' && e[1] === 'lumi.jam'), `${how}: saved at once`)
      eq(m.store.get('lumi.jam', null).bpm, 101)
      m.handle.destroy()
    }
    // becoming visible again saves nothing extra
    const m = mount({})
    m.doc.dispatch('visibilitychange')
    ok(m.store.log.length === 0, 'visible: nothing written')
    // the listeners are gone after destroy
    m.handle.destroy()
    eq(m.doc.listeners.visibilitychange || [], [], 'visibilitychange listener removed'); eq(m.win.listeners.pagehide || [], [], 'pagehide listener removed')
  }

  // ---- the 2 s draft timer exists and does nothing when no take is being played
  {
    intervals.length = 0
    const m = mount({})
    const t = intervals.find((i) => i.ms === 2000)
    ok(t, 'a 2 s timer')
    t.fn()
    ok(!m.store.data.has('lumi.jam.draft'), 'no take, no draft')
    m.handle.destroy()
  }

  globalThis.setInterval = realInterval
  globalThis.clearInterval = realClear
  console.log(`jam draft ui: ${n} checks pass`)
}

main().catch((e) => { console.error(e); process.exit(1) })
