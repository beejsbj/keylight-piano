// Loop & speed: the sums (practice-tools.js), the panel and loop ends on a small fake page (loop-panel.js), and the player's
// audio queue when a loop end moves. node scripts/test-loop-speed.js
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const root = path.join(__dirname, '..', 'renderer')
const load = (f) => import(pathToFileURL(path.join(root, f)).href)

;(async () => {
  const T = await load('practice-tools.js')
  const { mountLoopPanel } = await load('loop-panel.js')
  const { Player } = await load('player.js')

  // ---- speed: 5% steps from 25% to 150%, whole steps from any speed, recordings never under half speed
  assert.equal(T.stepRate(1, -1), 0.95); assert.equal(T.stepRate(1, 1), 1.05)
  assert.equal(T.stepRate(0.62, 1), 0.65); assert.equal(T.stepRate(0.62, -1), 0.6)
  assert.equal(T.stepRate(0.25, -1), 0.25); assert.equal(T.stepRate(1.5, 1), 1.5)
  assert.equal(T.stepRate(0.5, -1, true), 0.5, 'a recording stops at half speed')
  assert.equal(T.clampRate(0.3, true), 0.5); assert.equal(T.clampRate('x'), 1); assert.equal(T.clampRate(9), 1.5)
  let r = 0.25; const seen = [r]
  while (T.stepRate(r, 1) !== r) seen.push(r = T.stepRate(r, 1))
  assert.equal(seen.length, 26); assert.ok(seen.every((x) => Math.abs(x * 20 - Math.round(x * 20)) < 1e-9), 'no rounding drift')

  // ---- beats
  const song = { duration: 12, tempo: 120, timeSignature: { beats: 4, beatType: 4 }, bars: [0, 2, 4, 6, 8, 10] }
  const g = T.beatGrid(song)
  assert.ok(g.exact); assert.equal(g.beats.length, 24); assert.equal(g.beat, 0.5)
  assert.equal(T.stepTime(g, 2, 1), 2.5); assert.equal(T.stepTime(g, 2, -1), 1.5); assert.equal(T.stepTime(g, 2.2, -1), 2); assert.equal(T.stepTime(g, 3, 1, 'bar'), 4)
  assert.equal(T.stepTime(g, 0, -1), -Infinity); assert.equal(T.stepTime(g, 11.9, 1), Infinity)
  assert.equal(T.snapTime(g, 2.08, 0.1), 2); assert.equal(T.snapTime(g, 2.25, 0.1), 2.25, 'nothing near: it stays')
  assert.equal(T.barNumber(g, 4), 3); assert.equal(T.barNumber(g, 3.99), 3); assert.equal(T.barNumber(g, 3.9), 2)
  const pickup = T.beatGrid({ ...song, bars: [0, 0.5, 2.5, 4.5, 6.5] })
  assert.deepEqual(pickup.beats.slice(0, 3), [0, 0.5, 1], 'a pickup bar has one beat')
  const six = T.beatGrid({ duration: 6, bars: [0, 2, 4], timeSignature: { beats: 6, beatType: 8 } })
  assert.equal(six.beats.length, 6, '6/8 moves in dotted beats')
  const guess = T.beatGrid({ duration: 12, tempo: 60 })
  assert.equal(guess.exact, false); assert.equal(T.stepTime(guess, 3.3, 1), 4.3); assert.equal(T.snapTime(guess, 3.3, 1), 3.3); assert.equal(T.barNumber(guess, 3), 0)

  // ---- loop ends
  const range = { from: 0, end: 12 }
  assert.deepEqual(T.moveEdge({ a: 2, b: 4 }, 'a', 3, range), { a: 3, b: 4 })
  assert.deepEqual(T.moveEdge({ a: 2, b: 4 }, 'a', 9, range), { a: 3.5, b: 4 }, 'the ends never cross')
  assert.deepEqual(T.moveEdge({ a: 2, b: 4 }, 'b', 0, range), { a: 2, b: 2.5 })
  assert.deepEqual(T.moveEdge({ a: 2, b: 4 }, 'b', Infinity, range), { a: 2, b: 12 })
  assert.deepEqual(T.moveEdge({ a: 2, b: 4 }, 'a', -Infinity, { from: 1, end: 12 }), { a: 1, b: 4 }, 'never before the part being played')
  assert.deepEqual(T.moveEdge(null, 'a', 11.9, range), { a: 11.5, b: 12 })
  assert.equal(T.moveEdge(null, 'a', 1, { from: 3, end: 3 }), null)
  assert.deepEqual(T.moveEdge(null, 'b', 0.1, { from: 0, end: 0.3 }), { a: 0, b: 0.3 }, 'a part shorter than the least loop: all of it')
  assert.deepEqual(T.setEdgeHere({ a: 2, b: 4 }, 'a', 6, range), { a: 6, b: 12 }, 'a start past the old end begins a new loop')
  assert.deepEqual(T.setEdgeHere({ a: 6, b: 12 }, 'b', 8, range), { a: 6, b: 8 })
  assert.deepEqual(T.setEdgeHere({ a: 6, b: 8 }, 'b', 3, range), { a: 0, b: 3 })
  assert.equal(T.timeText(59.96), '1:00.0'); assert.equal(T.timeText(12.34), '0:12.3')

  // ---- the player: moving the loop's end while the song runs restarts the audio queue, and nothing else
  {
    let t = 10
    const p = new Player({ getCtx: () => ({ currentTime: t }) })
    p.load({ duration: 30, tempo: 120, notes: Array.from({ length: 30 }, (_, i) => ({ pitch: 60, start: i, dur: 0.5, hand: 'right' })) })
    p.setLoop(0, 8, true)
    const stopped = p.epoch
    p.setLoop(0, 9, true); assert.equal(p.epoch, stopped, 'stopped: nothing is queued')
    p.play(); t += 2
    const at = p.epoch, rev = p.rev, pos = p.currentPosition()
    p.setLoop(1, 9, true); assert.equal(p.epoch, at, 'only the start moved: the queue still ends in the right place')
    p.setLoop(1, 5, true); assert.equal(p.epoch, at + 1); assert.equal(p.rev, rev, 'no jump')
    assert.ok(Math.abs(p.currentPosition() - pos) < 1e-9)
    p.setLoop(null, null, false); assert.equal(p.epoch, at + 2)
    p.setLoop(1, 1.5, true); t += 0.1; p.tick(); assert.ok(Math.abs(p.currentPosition() - 1) < 1e-9, 'past the new end: back to the start')
  }

  // ---- a loop that starts on a note a hair before its bar line: the count-in leads into that note, it is not jumped over (Astra review)
  for (const bars of [[0, 2, 4, 6], undefined]) {
    let t = 10
    const p = new Player({ getCtx: () => ({ currentTime: t }) })
    p.countIn = 4
    p.load({ duration: 8, tempo: 120, timeSignature: { beats: 4, beatType: 4 }, bars, notes: [0, 1, 1.99, 3, 4, 5].map((start) => ({ pitch: 60, start, dur: 0.3, hand: 'right' })) })
    p.setMode('PLAY'); p.setLoop(1.99, 4, true); p.seek(1.99); p.play()
    assert.ok(Math.abs(p.position - 1.99) < 1e-6, 'starts at ' + p.position); assert.ok(p.currentPosition() <= 1.99 + 1e-6)
    assert.equal(p.score.expected.find((e) => e.start === 1.99).state, 'pending', 'the first note can still be played')
    // without a loop it still steps back to the start of the bar
    const q = new Player({ getCtx: () => ({ currentTime: t }) }); q.countIn = 4; q.load(p.song); q.setMode('PLAY'); q.seek(3.2); q.play(); assert.equal(q.position, 2)
  }

  // ---- a note exactly on the loop's end belongs to the next round: Wait mode never asks for it (Astra review)
  {
    let t = 10
    const p = new Player({ getCtx: () => ({ currentTime: t }) })
    const song8 = { duration: 9, tempo: 60, notes: Array.from({ length: 8 }, (_, i) => ({ pitch: 60 + i, start: i, dur: 0.5, hand: 'right' })) }
    p.load(song8); p.setMode('PRACTISE'); p.seek(6); p.play({ countIn: false, quiet: true }); p.tick()
    assert.ok(p.waiting && p.needPitches.has(66))
    p.setLoop(2, 4, true); assert.ok(!p.waiting || p._waitGroup.time < 4, 'a wait past the new end is left'); p.tick()
    assert.ok(p.waiting && p.needPitches.has(62), 'and the loop starts again at its first note')
    p.noteOn(62); t += 1; p.tick(); assert.ok(p.needPitches.has(63)); p.noteOn(63)
    t += 0.997; p.tick(); assert.equal(p.waiting, false, 'a frame just before the end does not wait for the note on it'); assert.equal(p.nextWaitTime(), Infinity)
    t += 0.01; p.tick(); assert.equal(p.loopIteration, 2); p.tick(); assert.ok(p.needPitches.has(62))
    p.load(song8); p.setMode('PRACTISE'); p.setLoop(0, 0.5, true); p.noteOn(60)
    p.load({ ...song8, notes: song8.notes.slice(3) }); p.setMode('PRACTISE'); p.setLoop(0, 2, true)
    assert.deepEqual(p.firstWaitNotes(), []); p.startArmed(); assert.equal(p.waiting, false, 'armed: nothing in the loop to wait for')
  }
  // ---- group times are whole milliseconds: at 90 bpm a note at 1.33333 s is in the loop that starts there, and out of the one that ends there
  {
    const { waitAtOf } = await load('tv-link.js')
    let t = 10; const beat = 2 / 3
    const p = new Player({ getCtx: () => ({ currentTime: t }) })
    p.load({ duration: 8 * beat, tempo: 90, notes: Array.from({ length: 8 }, (_, i) => ({ pitch: 60 + i, start: i * beat, dur: 0.3, hand: 'right' })) }); p.setMode('PRACTISE')
    p.setLoop(2 * beat, 4 * beat, true); p.seek(2 * beat); p.play({ countIn: false, quiet: true }); p.tick(); assert.ok(p.needPitches.has(62), 'the note on A')
    p.noteOn(62); t += beat; p.tick(); p.noteOn(63); assert.equal(waitAtOf(p), null, 'the TV does not expect a stop on B'); t += beat - 0.0002; p.tick(); assert.equal(p.waiting, false, 'the note on B')
    t += 0.001; p.tick(); p.tick(); assert.ok(p.needPitches.has(62))
    assert.deepEqual(T.settleLoop({ a: 1, b: 4.998 }, [{ start: 5.002 }], { from: 0, end: 5 }), { a: 1, b: 5 }, 'never past the section')
  }
  // ---- edges keep every digit: a loop from a beat at 2.6666.. plays that beat, and a loop up to a section's end goes round (Astra review)
  {
    const beat = 60 / 90, notes = Array.from({ length: 12 }, (_, i) => ({ pitch: 60, start: i * beat, dur: 0.3, hand: 'right' }))
    const loop = T.moveEdge({ a: 0, b: 10 * beat }, 'a', 4 * beat, { from: 0, end: 12 * beat }); assert.equal(loop.a, 4 * beat)
    let t = 10; const heard = []
    const { SongScheduler } = await load('scheduler.js')
    const p = new Player({ getCtx: () => ({ currentTime: t }) }); p.load({ duration: 12 * beat, tempo: 90, notes }); p.setMode('WATCH')
    p.setLoop(loop.a, loop.b, true); p.seek(loop.a); p.play({ countIn: false, quiet: true })
    new SongScheduler({ note: (pitch, vel, at) => heard.push(at), cancel() {}, click() {}, bass() {}, hat() {} }).pump(p, { ctx: { currentTime: t } })
    assert.equal(heard.length >= 1 && Math.abs(heard[0] - 10) < 1e-6, true, 'the first note of the loop is heard')
    let done = 0
    const q = new Player({ getCtx: () => ({ currentTime: t }), onFinish: () => done++ }); q.load({ duration: 12 * beat, tempo: 90, notes }); q.setSection(0, 4 * beat)
    const l = T.moveEdge(null, 'a', beat, { from: 0, end: q.end }); q.setLoop(l.a, l.b, true); q.seek(3.9 * beat); q.play({ countIn: false, quiet: true }); t += beat; q.tick()
    assert.equal(done, 0); assert.ok(Math.abs(q.currentPosition() - beat) < 1e-9, 'it loops, the lesson does not end')
    assert.deepEqual(T.settleLoop({ a: 2.667, b: 5.333 }, [{ start: 2.6666 }, { start: 5.3329 }, { start: 5.3331 }], { from: 0, end: 9 }), { a: 2.6666, b: 5.3329 }, 'notes a hair before the edge')
    assert.deepEqual(T.settleLoop({ a: 0, b: 9 }, [{ start: 0.005 }], { from: 0, end: 9 }), { a: 0, b: 9 })
  }
  // ---- queued count-in clicks are dropped with the notes, so an end that moves during the count does not double them (Astra review)
  {
    let t = 10; let clicks = []
    const { SongScheduler } = await load('scheduler.js')
    const out = { note() {}, cancel: () => { clicks = clicks.filter((x) => x <= t) }, click: (_a, at) => clicks.push(at), bass() {}, hat() {} }
    const p = new Player({ getCtx: () => ({ currentTime: t }) }); p.load({ duration: 30, tempo: 120, notes: [{ pitch: 60, start: 0, dur: 1, hand: 'right' }] }); p.setLoop(0, 9, true); p.setCountIn(4)
    const s = new SongScheduler(out); p.play(); t += 0.004
    for (let i = 0; i < 60; i++) { s.pump(p, { ctx: { currentTime: t } }); if (i === 7 || i === 20) p.setLoop(0, 8 - i / 20, true); t += 0.025 }
    { // the end moves on the very moment a beat sounds
      let u = 10; const got = []; let q = []
      const o2 = { note() {}, cancel: () => { q = q.filter((x) => x <= u) }, click: (_a, at) => { q.push(at); got.push(at) }, bass() {}, hat() {} }
      const p2 = new Player({ getCtx: () => ({ currentTime: u }) }); p2.load({ duration: 30, tempo: 120, notes: [{ pitch: 60, start: 0, dur: 1, hand: 'right' }] }); p2.setLoop(0, 9, true); p2.setCountIn(4)
      const s2 = new SongScheduler(o2); p2.play(); s2.pump(p2, { ctx: { currentTime: u } }); u = 10.45; s2.pump(p2, { ctx: { currentTime: u } }); u = 10.5; p2.setLoop(0, 7, true); s2.pump(p2, { ctx: { currentTime: u } })
      assert.equal(q.filter((x) => Math.abs(x - 10.5) < 1e-6).length, 1)
    }
    const count = clicks.filter((x) => x < p._countInUntil - 1e-6)
    assert.equal(count.length, 4, 'four beats, four clicks: ' + clicks); assert.equal(new Set(count.map((x) => x.toFixed(3))).size, 4)
    assert.match(fs.readFileSync(path.join(root, 'scheduler.js'), 'utf8'), /cancel: \(\) => \{ cancelScheduled\(\); cancelQueuedClicks\(\) \}/)
  }

  // ---- the panel, on a fake page
  const page = () => {
    const els = {}
    let made = 0
    const doc = { activeElement: null, createElement: () => make('made' + made++) }      // the bar buttons
    const make = (id) => {
      const on = {}, attrs = {}, cls = new Set()
      return els[id] = {
        id, ownerDocument: doc, hidden: id === 'loopPanel' || id === 'btnLoopPanel', disabled: false, textContent: '', title: '', tabIndex: -1, attrs, cls,
        classList: { toggle: (c, v) => (v ? cls.add(c) : cls.delete(c)), add: (c) => cls.add(c), remove: (c) => cls.delete(c) },
        setAttribute: (k, v) => { attrs[k] = String(v) }, removeAttribute: (k) => { delete attrs[k] }, addEventListener: (k, f) => (on[k] ||= []).push(f), setPointerCapture() {},
        focus() { doc.activeElement = els[id] }, contains: (x) => id === 'loopPanel' && !!x && x !== els.btnLoopPanel,
        getBoundingClientRect: () => ({ left: 100, width: 120 }), dataset: {}, getAttribute: (k) => attrs[k] ?? null, querySelectorAll: () => [],
        replaceChildren(...buttons) {
          // A scroller below the heading. Button offsets already start inside the scroller.
          this.offsetTop = 137; this.clientHeight = 98
          buttons.forEach((b, i) => { b.offsetHeight = 44; b.offsetTop = 3 + Math.floor(i / 4) * 48 })
        },
        fire(type, e = {}) { const ev = { button: 0, pointerId: 1, stopped: 0, prevented: 0, stopPropagation() { ev.stopped++ }, preventDefault() { ev.prevented++ }, ...e }; for (const f of on[type] || []) f(ev); return ev }
      }
    }
    return { $: (id) => els[id] || make(id), els, doc }
  }
  const swap = { player: null }
  const setup = (over = {}) => {
    const { $, els, doc } = page()
    const p = new Player({}); p.load({ ...(over.song || song), notes: [{ pitch: 60, start: 0, dur: 1, hand: 'right' }] })
    const log = { commits: [], rates: [], said: [], block: '' }
    const ui = mountLoopPanel({ $, player: () => swap.player || p, song: () => (over.song || song), hasRecording: () => !!over.rec, why: () => log.block,
      setRate: (x) => { log.rates.push(x); p.setRate(x) }, commit: (l) => { log.commits.push(l); p.setLoop(l ? l.a : null, l ? l.b : null, !!l) }, say: (m) => log.said.push(m) })
    ui.sync()
    return { $, els, doc, p, log, ui }
  }
  {
    const { $, els, doc, p, log, ui } = setup()
    assert.equal($('btnLoopPanel').hidden, false); assert.equal($('btnLoopPanelText').textContent, 'Loop and speed')
    $('btnLoopPanel').fire('click'); assert.ok(ui.isOpen()); assert.equal($('btnLoopPanel').attrs['aria-expanded'], 'true')
    assert.equal($('loopTimeA').textContent, 'Song start'); assert.ok($('loopLessA').disabled && $('loopMoreB').disabled && $('loopClear').disabled)
    p.seek(4.1); $('loopHereA').fire('click'); assert.deepEqual(log.commits.at(-1), { a: 4, b: 12 }, 'Start here snaps to the beat')
    p.seek(8.05); $('loopHereB').fire('click'); assert.deepEqual(log.commits.at(-1), { a: 4, b: 8 })
    assert.equal($('loopTimeB').textContent, '0:08.0'); assert.equal($('loopBarA').textContent, 'bar 3'); assert.equal($('loopBarB').textContent, 'bar 4', 'the end belongs to the bar it closes')
    $('loopMoreA').fire('click'); assert.deepEqual(log.commits.at(-1), { a: 4.5, b: 8 })
    // the ends on the scrubber: arrows move a beat, Shift a bar, and the scrubber under them does not seek
    const k = $('loopMarkerB').fire('keydown', { key: 'ArrowLeft' }); assert.ok(k.stopped && k.prevented); assert.deepEqual(log.commits.at(-1), { a: 4.5, b: 7.5 })
    $('loopMarkerB').fire('keydown', { key: 'ArrowRight', shiftKey: true }); assert.deepEqual(log.commits.at(-1), { a: 4.5, b: 8 })
    assert.equal($('loopMarkerB').fire('keydown', { key: 'Tab' }).stopped, 0, 'other keys are left alone')
    assert.equal($('loopMarkerA').tabIndex, 0); assert.match($('loopMarkerA').attrs['aria-valuetext'], /^0:04\.5, bar 3$/)
    // a drag is one commit, on release; Alt leaves the beat; a cancelled drag changes nothing (120 px = 12 s)
    const n = log.commits.length, A = $('loopMarkerA')
    const down = A.fire('pointerdown', { clientX: 145 }); assert.ok(down.stopped, 'not a scrub')
    A.fire('pointermove', { clientX: 121 }); A.fire('pointermove', { clientX: 122 }); assert.equal(log.commits.length, n); assert.equal(ui.loop().a, 2, 'the marker follows, on the beat')
    A.fire('pointermove', { clientX: 123.3, altKey: true }); assert.ok(Math.abs(ui.loop().a - 2.33) < 1e-6)
    A.fire('pointermove', { clientX: 121 }); A.fire('pointerup'); A.fire('lostpointercapture'); assert.equal(log.commits.length, n + 1); assert.deepEqual(log.commits.at(-1), { a: 2, b: 8 })
    A.fire('pointerdown', { clientX: 120 }); A.fire('pointermove', { clientX: 150 }); A.fire('pointercancel'); assert.equal(log.commits.length, n + 1); assert.equal(ui.loop().a, 2)
    // a drag that outlives its song changes nothing (Astra review)
    { const A2 = $('loopMarkerA'), c = log.commits.length, other = new Player({}); other.load({ duration: 3, tempo: 120, notes: [{ pitch: 60, start: 0, dur: 1, hand: 'right' }] })
      A2.fire('pointerdown', { clientX: 120 }); A2.fire('pointermove', { clientX: 150 }); swap.player = other; A2.fire('pointerup'); assert.equal(log.commits.length, c); assert.equal(other.loop.on, false); assert.equal(A2.cls.has('dragging'), false)
      A2.fire('pointermove', { clientX: 160 }); swap.player = null; ui.sync(); assert.equal(ui.loop().a, 2) }
    // speed
    $('loopSlower').fire('click'); $('loopSlower').fire('click'); assert.deepEqual(log.rates, [0.95, 0.9]); assert.equal($('btnLoopPanelText').textContent, 'Bars 2 to 4 at 90%')
    $('loopClear').fire('click'); assert.equal(log.commits.at(-1), null); assert.equal(p.loop.on, false); assert.equal(A.tabIndex, -1)
    doc.activeElement = els.loopHereA; const esc = $('loopPanel').fire('keydown', { key: 'Escape' }); assert.ok(esc.stopped, 'Escape closes the panel, not the player')
    assert.equal(ui.isOpen(), false); assert.equal(doc.activeElement, els.btnLoopPanel, 'focus goes back to the button')
    // a game starts while it is open: it goes away
    ui.open(); log.block = 'x'; ui.sync(); assert.equal(ui.isOpen(), false); assert.equal($('btnLoopPanel').hidden, true)
    const c = log.commits.length; $('loopHereA').fire('click'); $('loopMoreA').fire('click'); assert.equal(log.commits.length, c, 'blocked: nothing changes')
  }
  {
    const { $, p, log, ui } = setup({ rec: true }); ui.open(); p.setRate(0.55); $('loopSlower').fire('click'); assert.deepEqual(log.rates, [0.5])
    assert.ok($('loopSlower').disabled); assert.match($('loopSlower').title, /50%/)
  }

  // Find bar follows the numbering on the score, including pickups and sections.
  // It only moves focus. A second, intentional choice is what changes the loop.
  {
    const times = Array.from({ length: 60 }, (_, i) => i * 2)
    const { $, p, doc, log, ui } = setup({ song: { duration: 120, sheetFirst: 0, sheetBars: times, sheetBeats: times } })
    p.seek(10); p.setLoop(8, 12, true); ui.open()
    const input = $('loopFindNumber')
    assert.equal($('loopFind').hidden, false); assert.equal(input.placeholder, '0-59')
    for (const bad of ['', '-1', '+1', '1.2', '3e1', '60', '9x']) {
      input.value = bad; $('loopFindGo').fire('click')
      assert.equal(doc.activeElement, input); assert.equal(input.attrs['aria-invalid'], 'true')
      assert.match($('loopFindError').textContent, /0 to 59/)
    }
    input.value = ' 0 '; input.fire('input'); assert.equal(input.attrs['aria-invalid'], undefined)
    assert.equal(input.fire('keydown', { key: 'Enter' }).prevented, 1)
    assert.equal(doc.activeElement.attrs['aria-label'], 'Before bar 1')
    const pickup = doc.activeElement
    input.value = '43'; $('loopFindGo').fire('click')
    assert.equal(doc.activeElement.attrs['aria-label'], 'Bar 43')
    assert.equal(doc.activeElement.tabIndex, 0); assert.equal(pickup.tabIndex, -1)
    assert.equal(log.commits.length, 0); assert.deepEqual(ui.loop(), { a: 8, b: 12 }); assert.equal(p.position, 10)
    $('loopBars').fire('click', { target: { closest: () => doc.activeElement } })
    assert.deepEqual(log.commits, [{ a: 86, b: 88 }])
    const selected = doc.activeElement
    ui.close(); ui.open()
    const grid = $('loopBars')
    assert.ok(selected.offsetTop >= grid.scrollTop && selected.offsetTop + selected.offsetHeight <= grid.scrollTop + grid.clientHeight,
      'reopening must reveal the selected bar even when the scroller is below a heading')
    p.setSection(28, 114); ui.sync()
    assert.equal(input.placeholder, '14-56'); assert.equal(input.value, '')
    input.value = '32'; $('loopFindGo').fire('click')
    assert.equal(doc.activeElement.attrs['aria-label'], 'Bar 32')
    input.value = '4'; $('loopFindGo').fire('click')
    assert.match($('loopFindError').textContent, /14 to 56/)
    ui.close(); ui.open()
    assert.equal(input.value, ''); assert.equal($('loopFindError').textContent, '')
    for (const short of [song, { duration: 360, tempo: 115 }]) {
      const { ui, $ } = setup({ song: short }); ui.open(); assert.equal($('loopFind').hidden, true)
    }
  }

  // holding a stepper stops when the panel closes under the finger (Astra review)
  {
    const { $, log, ui } = setup(); ui.open(); $('loopFaster').fire('pointerdown'); ui.close()
    await new Promise((r) => setTimeout(r, 560)); assert.deepEqual(log.rates, [])
    ui.open(); $('loopFaster').fire('pointerdown'); await new Promise((r) => setTimeout(r, 560)); $('loopFaster').fire('pointerup'); const n = log.rates.length
    assert.ok(n >= 1, 'held, it repeats'); $('loopFaster').fire('click'); assert.equal(log.rates.length, n, 'and the click after a hold adds nothing')
  }

  // ---- markup and wiring
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), app = fs.readFileSync(path.join(root, 'app.js'), 'utf8')
  for (const id of ['loopLessA', 'loopMoreA', 'loopLessB', 'loopMoreB', 'loopSlower', 'loopFaster', 'loopPanelClose', 'btnLoopPanel']) assert.match(html, new RegExp(`<button[^>]*id="${id}"[^>]*aria-label="[^"]+"`), id + ' has a name')
  assert.match(html, /id="loopMarkerA" role="slider"[^>]*aria-label="Loop start"/); assert.match(html, /id="loopMarkerB" role="slider"[^>]*aria-label="Loop end"/)
  assert.match(app, /function loopPanelBlock\(\)[\s\S]{0,500}gameMeta[\s\S]{0,300}guided\.running\(\)/, 'not in games, exams or guided steps')
  assert.match(fs.readFileSync(path.join(root, 'player-hud.js'), 'utf8'), /overlayOpen = [^\n]*(\n[^\n]*)?loopPanel/, 'the bars do not fade while it is open')
  console.log('test-loop-speed: ok')
})().catch((e) => { console.error(e); process.exit(1) })
