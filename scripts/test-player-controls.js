// The controls under the keys: the position strip's bars, the loop sheet's bar taps, and where every control lives.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const root = path.join(__dirname, '..', 'renderer')
const load = (f) => import(pathToFileURL(path.join(root, f)).href)

;(async () => {
  const B = await load('loop-bars.js'), { beatGrid } = await load('practice-tools.js'), { mountLoopPanel } = await load('loop-panel.js'), { Player } = await load('player.js')
  const song = (n, len = 2, more = {}) => ({ duration: n * len, tempo: 120, timeSignature: { beats: 4, beatType: 4 }, bars: Array.from({ length: n }, (_, i) => i * len), ...more })
  const spansOf = (s, from = 0, end = s.duration) => B.barSpans(beatGrid(s), { from, end })

  // ---- bars
  const twelve = spansOf(song(12))
  assert.equal(twelve.length, 12); assert.deepEqual(twelve[6], { a: 12, b: 14, no: 7 }); assert.equal(twelve[11].b, 24)
  assert.deepEqual(spansOf({ duration: 30, tempo: 100 }), [], 'a song that does not say where its bars are has none')
  assert.deepEqual(spansOf(song(12), 8, 14).map((s) => s.no), [5, 6, 7], 'a lesson part keeps the numbers of the song')
  assert.equal(B.spanAt(twelve, 0), 0); assert.equal(B.spanAt(twelve, 11.99), 6, 'a note a hair before the line is in the new bar'); assert.equal(B.spanAt(twelve, 11.9), 5); assert.equal(B.spanAt(twelve, 99), 11); assert.equal(B.spanAt([], 3), -1)
  assert.equal(B.whereText(twelve, 2), 'Bar 3 of 12'); assert.equal(B.whereText([], -1), '')
  const pickup = B.barSpans({ exact: true, bars: [0, 1, 3, 5], beats: [], first: 0 }, { from: 0, end: 7 })
  assert.deepEqual(pickup.map((s) => s.no), [0, 1, 2, 3]); assert.equal(B.whereText(pickup, 0), 'Before bar 1'); assert.equal(B.whereText(pickup, 1), 'Bar 1 of 3')

  // ---- the strip: every bar numbered while a number has 22 px, else fewer cuts; never two numbers closer than that
  assert.equal(B.stripMarks([], 800).step, 0)
  { const m = B.stripMarks(twelve, 600); assert.equal(m.step, 1); assert.equal(m.cuts.length, 11); assert.deepEqual(m.labels.map((l) => l.text), Array.from({ length: 12 }, (_, i) => String(i + 1))); assert.ok(Math.abs(m.labels[0].at - 1 / 24) < 1e-9, 'over the middle of its bar') }
  for (const [n, width] of [[12, 190], [32, 190], [106, 190], [106, 121], [106, 1160], [400, 440], [2000, 121], [2, 100]]) {
    const m = B.stripMarks(spansOf(song(n)), width), at = m.labels.map((l) => l.at * width)
    assert.ok(m.labels.length >= 1, n + ' bars'); assert.equal(m.labels[0].text, '1')
    for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] >= B.BAR_MIN - 0.01, `${n} bars at ${width} px: ${at[i] - at[i - 1]}`)
    assert.ok(m.cuts.every((c) => c > 0 && c < 1)); assert.ok(m.labels.every((l) => l.at < 1))
  }
  assert.equal(B.stripMarks(spansOf(song(2000)), 121).labels.at(-1).to < 2000, true)
  assert.equal(B.stripMarks(pickup, 400).labels[0].text, '1', 'a pickup has no number')

  // ---- taps
  assert.deepEqual(B.tapBar(twelve, null, 6), { a: 12, b: 14 }, 'nothing looped: that bar')
  assert.deepEqual(B.tapBar(twelve, { a: 12, b: 14 }, 7), { a: 12, b: 16 }, 'one bar looped: stretch to the next')
  assert.deepEqual(B.tapBar(twelve, { a: 12, b: 14 }, 3), { a: 6, b: 14 }, 'also backwards')
  assert.deepEqual(B.tapBar(twelve, { a: 12, b: 16 }, 2), { a: 4, b: 6 }, 'several looped: start again')
  assert.deepEqual(B.tapBar(twelve, { a: 12.5, b: 13.5 }, 2), { a: 4, b: 6 }, 'a loop between the lines: start again')
  { const tiny = spansOf(song(8, 0.3)); for (let i = 0; i < 8; i++) { const l = B.tapBar(tiny, null, i); assert.ok(l.b - l.a >= 0.5 - 1e-9 && l.a >= 0 && l.b <= 2.4 + 1e-9, 'a bar shorter than the shortest loop: ' + JSON.stringify(l)) } }

  { // a pickup too short to loop alone still stretches to the next bar tapped (Astra review)
    const g = B.barSpans({ exact: true, bars: [0, 0.268, 2.268, 4.268], beats: [], first: 0 }, { from: 0, end: 6.268 }), first = B.tapBar(g, null, 0)
    assert.deepEqual(first, { a: 0, b: 0.5 }); assert.equal(B.loneBar(g, first), 0); assert.deepEqual(B.tapBar(g, first, 2), { a: 0, b: 4.268 }); assert.equal(B.loneBar(g, { a: 0, b: 1.9 }), -1)
  }
  assert.equal(B.tapBar(twelve, null, 12), null, 'a bar that is not there')
  { // a note a hair before its bar line: the bar starts with it, in every list
    const s = song(4, 2, { notes: [0, 1, 1.985, 3, 4.01, 5.95].map((start) => ({ start, dur: 0.4, pitch: 60 })) }), g = beatGrid(s)
    assert.deepEqual(g.bars, [0, 1.985, 4, 6]); assert.deepEqual(spansOf(s).map((x) => [x.a, x.no]), [[0, 1], [1.985, 2], [4, 3], [6, 4]]); assert.ok(g.beats.includes(1.985))
    assert.deepEqual(B.barSpans({ exact: true, bars: [0, 0.04, 2], beats: [], first: 1 }, { from: 0, end: 4 }).map((x) => x.no), [2, 3], 'a sliver before the first line is not a bar of its own')
  }

  // ---- words
  assert.equal(B.loopName(twelve, { a: 12, b: 16 }), 'bars 7 to 8'); assert.equal(B.loopName(twelve, { a: 12, b: 14 }), 'bar 7'); assert.equal(B.loopName(twelve, { a: 12, b: 16 }, true), '7 to 8')
  assert.equal(B.loopName(twelve, { a: 12.5, b: 16 }), '0:12.5 to 0:16.0', 'ends between the lines are said as times'); assert.equal(B.loopName([], { a: 12, b: 32 }), '0:12 to 0:32')
  assert.deepEqual(B.loopButton(twelve, null, 1), { long: 'Loop and speed', short: 'Loop' }); assert.deepEqual(B.loopButton(twelve, null, 0.75), { long: 'Loop and speed', short: 'Loop' }, 'the speed buttons say 75% already')
  assert.deepEqual(B.loopButton(twelve, null, 0.8), { long: 'Loop and speed, 80%', short: '80%' }); assert.deepEqual(B.loopButton(twelve, { a: 12, b: 16 }, 0.8), { long: 'Bars 7 to 8 at 80%', short: '7 to 8' })
  assert.equal(B.loopButton(twelve, { a: 12, b: 16 }, 1).long, 'Bars 7 to 8'); assert.equal(B.loopGo(twelve, { a: 12, b: 16 }, 0.8), 'Loop bars 7 to 8 at 80%')

  // ---- the dots
  assert.deepEqual(B.missedIn(twelve.slice(0, 4), [{ a: 0, b: 2, lost: 1 }, { a: 2, b: 4, lost: 0 }, { a: 5.99, b: 8, lost: 3 }]), [1, 0, 0, 3])

  // ---- the panel on a fake page
  const page = (roomy) => {
    const els = {}, doc = { activeElement: null, createElement: () => make('bar' + doc.n++), n: 0 }
    const make = (id) => {
      const on = {}, attrs = {}, cls = new Set()
      return els[id] = { id, ownerDocument: doc, hidden: id === 'loopPanel', disabled: false, textContent: '', title: '', tabIndex: 0, attrs, cls, dataset: {}, children: [], offsetParent: {}, offsetTop: 0,
        classList: { toggle: (c, v) => (v ? cls.add(c) : cls.delete(c)), add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
        setAttribute: (k, v) => { attrs[k] = String(v) }, getAttribute: (k) => attrs[k] ?? null, removeAttribute: (k) => { delete attrs[k] }, addEventListener: (k, f) => (on[k] ||= []).push(f), setPointerCapture() {},
        replaceChildren(...c) { this.children = c }, closest() { return this }, focus() { doc.activeElement = this },
        contains: (x) => id === 'loopPanel' && !!x && !['btnLoopPanel', 'loopScrim'].includes(x.id),
        querySelectorAll: (sel) => (id === 'loopUnit' ? units : id === 'loopPanel' ? [...els.loopBars.children, els.loopPanelClose, els.loopGo].filter((b) => !b.disabled) : []),
        getBoundingClientRect: () => ({ left: 0, width: 100 }),
        fire(type, e = {}) { const ev = { target: this, button: 0, pointerId: 1, stopped: 0, prevented: 0, stopPropagation() { ev.stopped++ }, preventDefault() { ev.prevented++ }, ...e }; for (const f of on[type] || []) f(ev); return ev } }
    }
    const units = [make('uBar'), make('uBeat')]; units[0].dataset.unit = 'bar'; units[1].dataset.unit = 'beat'
    const $ = (id) => els[id] || make(id)
    globalThis.matchMedia = () => ({ matches: roomy, addEventListener() {} })
    return { $, els, doc }
  }
  const rig = (s, roomy, lost = null) => {
    const { $, els, doc } = page(roomy), p = new Player({}), log = { go: [], commits: [] }
    p.load({ ...s, notes: [{ pitch: 60, start: 0, dur: 1, hand: 'right' }] })
    const ui = mountLoopPanel({ $, player: () => p, song: () => s, hasRecording: () => false, why: () => '', setRate: (r) => p.setRate(r), say() {}, go: (l) => log.go.push(l), missed: () => lost,
      commit: (l) => { log.commits.push(l); p.setLoop(l ? l.a : null, l ? l.b : null, !!l) } })
    ui.sync()
    return { $, els, doc, p, log, ui, tap: (i) => $('loopBars').fire('click', { target: $('loopBars').children[i] }), names: () => $('loopBars').children.map((b) => b.attrs['aria-label']), on: () => $('loopBars').children.map((b, i) => (b.attrs['aria-pressed'] === 'true' ? i + 1 : 0)).filter(Boolean) }
  }
  {
    const s = song(12), lost = Array.from({ length: 12 }, (_, i) => (i === 6 ? 4 : i === 7 ? 2 : 0)), r = rig(s, false, lost), { $, p, log, doc } = r
    p.seek(9); $('btnLoopPanel').fire('click')
    assert.equal($('loopBars').children.length, 12); assert.equal($('loopPanel').attrs.role, 'dialog'); assert.equal($('loopPanel').attrs['aria-modal'], 'true'); assert.equal($('loopScrim').hidden, false)
    assert.equal(doc.activeElement, $('loopBars').children[4], 'focus starts on the bar the song is in'); assert.equal($('loopBars').children.filter((b) => b.tabIndex === 0).length, 1, 'one Tab stop for all the bars')
    assert.equal($('loopHow').textContent, 'Tap the bars you want to repeat. A dot marks bars you missed.'); assert.equal(r.names()[6], 'Bar 7, 4 missed'); assert.equal(r.names()[0], 'Bar 1'); assert.ok($('loopGo').disabled)
    r.tap(6); assert.deepEqual(r.on(), [7]); assert.equal($('loopHow').textContent, 'Tap another bar to stretch the loop to it.')
    r.tap(7); assert.deepEqual(r.on(), [7, 8]); assert.equal($('loopGo').textContent, 'Loop bars 7 to 8 at 100%'); assert.equal($('btnLoopPanelText').textContent, 'Bars 7 to 8')
    r.tap(2); assert.deepEqual(r.on(), [3], 'a third tap starts again'); r.tap(1); assert.deepEqual(r.on(), [2, 3])
    for (let i = 0; i < 4; i++) $('loopSlower').fire('click'); assert.equal($('loopGo').textContent, 'Loop bars 2 to 3 at 80%')
    // by bar or by beat
    $('uBar').fire('click'); assert.equal($('loopMoreB').attrs['aria-label'], 'Loop end one bar later'); $('loopMoreB').fire('click'); assert.deepEqual(log.commits.at(-1), { a: 2, b: 8 })
    $('uBeat').fire('click'); $('loopMoreA').fire('click'); assert.deepEqual(log.commits.at(-1), { a: 2.5, b: 8 }); assert.ok($('loopBars').children[1].cls.has('part'), 'a bar the loop only starts in is drawn apart'); assert.equal($('loopGo').textContent, 'Loop 0:02.5 to 0:08.0 at 80%')
    // the arrows walk the bars
    const bars = $('loopBars').children, k = $('loopBars').fire('keydown', { target: bars[4], key: 'ArrowRight' }); assert.ok(k.prevented && k.stopped); assert.equal(doc.activeElement, bars[5]); $('loopBars').fire('keydown', { target: bars[5], key: 'End' }); assert.equal(doc.activeElement, bars[11]); assert.equal(bars[11].tabIndex, 0)
    // focus stays inside; the keys of the player behind do nothing
    doc.activeElement = $('loopGo'); assert.ok($('loopPanel').fire('keydown', { key: 'Tab' }).prevented); assert.equal(doc.activeElement, bars[11], 'round to the first stop')
    assert.ok($('loopPanel').fire('keydown', { key: '2' }).stopped); assert.equal($('loopPanel').fire('keydown', { key: ' ' }).prevented, 0, 'Space still presses the button')
    $('loopGo').fire('click'); assert.deepEqual(log.go, [{ a: 2.5, b: 8 }]); assert.equal(r.ui.isOpen(), false); assert.equal($('loopScrim').hidden, true); assert.equal(doc.activeElement, $('btnPlay'), 'Space pauses what it started')
    $('btnLoopPanel').fire('click'); $('loopScrim').fire('click'); assert.equal(r.ui.isOpen(), false, 'a tap beside it closes it'); assert.equal(doc.activeElement, $('btnLoopPanel'), 'and the focus goes back')
  }
  { // a roomy window: in the column, nothing dimmed, and the focus stays where it was
    const r = rig(song(12), true); r.doc.activeElement = r.$('btnLoopPanel'); r.ui.open(); assert.equal(r.$('loopPanel').attrs.role, 'group'); assert.equal(r.$('loopScrim').hidden, true); assert.equal(r.doc.activeElement, r.$('btnLoopPanel'))
    assert.equal(r.$('loopPanel').fire('keydown', { key: '2' }).stopped, 0); assert.equal(r.$('loopHow').textContent, 'Tap the bars you want to repeat.', 'no dots, no word about them')
  }
  { // another song while the panel is open: its own bars and dots, and a button that is gone does nothing (Astra review)
    const { $, els } = page(true), p = new Player({}), commits = []; let s = song(12), lost = Array.from({ length: 12 }, (_, i) => (i === 11 ? 5 : 0))
    const load3 = (x) => { s = x; p.load({ ...x, notes: [{ pitch: 60, start: 0, dur: 1, hand: 'right' }] }) }; load3(s)
    const ui = mountLoopPanel({ $, player: () => p, song: () => s, hasRecording: () => false, why: () => '', setRate() {}, say() {}, missed: () => lost, commit: (l) => { commits.push(l) } })
    ui.open(); const old = $('loopBars').children[11]; assert.equal(old.attrs['aria-label'], 'Bar 12, 5 missed')
    lost = null; load3(song(3)); $('loopBars').fire('click', { target: old }); assert.equal(commits.length, 0)
    ui.sync(); assert.equal(els.loopBars.children.length, 3); assert.ok(els.loopBars.children.every((b) => !b.cls.has('missed'))); $('loopBars').fire('click', { target: els.loopBars.children[2] }); assert.deepEqual(commits, [{ a: 4, b: 6 }])
    load3(song(3, 1)); ui.sync(); $('loopBars').fire('click', { target: els.loopBars.children[2] }); assert.deepEqual(commits.at(-1), { a: 2, b: 3 }, 'also with as many bars as before')
    assert.equal(ui.modal(), false)
  }
  { // round the loop: the next notes are the ones the loop starts with (Astra review)
    const p = new Player({}), { timeUntil } = await load('player.js'), { upcomingNotes } = await load('tv-sync.js'), notes = Array.from({ length: 12 }, (_, i) => ({ pitch: 60 + i, start: i / 2, dur: 0.4, hand: 'right' })), next = (t, l) => upcomingNotes(notes, t, l).map((n) => n.pitch)
    p.load({ duration: 6, tempo: 120, notes }); assert.deepEqual(p.upcomingNotes(1.75).map((n) => n.pitch), [64])
    p.setLoop(0, 2, true); assert.deepEqual(p.upcomingNotes(1.75).map((n) => n.pitch), [60]); assert.deepEqual(p.upcomingNotes(1.2).map((n) => n.pitch), [63]); assert.deepEqual(p.upcomingNotes(3).map((n) => n.pitch), [67], 'past the loop')
    assert.deepEqual(next(1.75, { a: 0, b: 2 }), [60]); assert.deepEqual(next(1.75, null), [64]); assert.deepEqual(next(1.2, { a: 0, b: 2 }), [63], 'and on the TV')
    assert.equal(timeUntil(notes[0], { position: 1.75, loop: { a: 0, b: 2, on: true } }), 0.25); assert.equal(timeUntil(notes[5], { position: 1.75, loop: { a: 0, b: 2, on: false } }), 0.75); assert.equal(timeUntil(notes[0], { position: 1.75 }), 0)
    p.setLoop(3.6, 3.9, true); assert.deepEqual(p.upcomingNotes(3.7), [], 'a loop with no note in it')
  }
  { // the end of a loop in Wait: a late frame over it still asks for the last notes, and only for those the loop holds (Astra recheck)
    const { waitAtOf } = await load('tv-link.js'), TV = await load('tv-sync.js'), n = (pitch, start, dur = 0.2) => ({ pitch, start, dur, hand: 'right' })
    const at = (notes, a, b) => { const c = { t: 10 }, p = new Player({ getCtx: () => ({ currentTime: c.t }) }); p.load({ duration: 6, tempo: 120, notes }); p.setMode('PRACTISE'); p.setLoop(a, b, true); p.seek(a); p.play({ countIn: false, quiet: true }); p.tick(); return { c, p } }
    const late = at([n(60, 0), n(62, 1), n(64, 1.97), n(65, 2.5)], 0, 2)
    late.p.noteOn(60); late.c.t += 1; late.p.tick(); late.p.noteOn(62); late.c.t += 0.95; late.p.tick(); assert.equal(late.p.waiting, false)
    late.c.t += 0.055; late.p.tick(); assert.deepEqual([late.p.waiting, ...late.p.needPitches], [true, 64], 'the note at 1.97'); assert.equal(late.p.loopIteration, 0)
    late.p.noteOn(64); late.c.t += 0.04; late.p.tick(); assert.equal(late.p.loopIteration, 1); late.p.tick(); assert.deepEqual([...late.p.needPitches], [60], 'then round')
    const far = at([n(60, 0), n(62, 1), n(64, 1.97)], 0, 2); far.p.noteOn(60); far.c.t += 3; far.p.tick(); assert.deepEqual([...far.p.needPitches], [62], 'a long stall stops at the first note it passed'); assert.equal(far.p.loopIteration, 0)
    // a chord whose notes start a hair apart is in the loop or out of it as a whole, on whichever side the edge fell
    const cut = [n(60, 0), n(64, 1.9996), n(67, 2), n(69, 3)], c = at(cut, 0, 2); assert.equal(c.p.loop.b, 1.9996)
    assert.deepEqual(TV.upcomingNotes(cut, 1.5, c.p.loop).map((x) => x.pitch), [60]); assert.deepEqual(c.p.upcomingNotes(1.5).map((x) => x.pitch), [60])
    c.p.noteOn(60); assert.equal(waitAtOf(c.p), null); c.c.t += 2; c.p.tick(); assert.equal(c.p.loopIteration, 1)
    for (const how of ['pauseAndSnap', 'pauseAndPlay']) {   // Loop at the second note, round once, pause, Loop off, play: the chord is still asked for (Astra, fifth look)
      const x = at(cut, 2, 4); x.p.setAdvancement(how); assert.equal(x.p.loop.a, 1.9996); x.p.seek(2); const go = () => { x.p.play({ countIn: false, quiet: true }); x.p.tick(); return [...x.p.needPitches].sort() }
      assert.deepEqual(go(), [64, 67]); const asked = x.p.snapshot().waitNotes; assert.equal(x.p.snapshot().waitNotes, asked, 'one wait, one list'); assert.equal(waitAtOf(x.p), 1.9996)
      x.p.noteOn(64); x.p.noteOn(67); x.c.t += 1.1; x.p.tick(); x.p.noteOn(69); x.c.t += 1.1; x.p.tick(); x.p.tick(); assert.deepEqual([x.p.loopIteration, ...x.p.needPitches], [1, 64, 67])
      x.p.pause(); x.p.setLoop(null, null, false); assert.deepEqual(go(), [64, 67], how + ': Loop off while paused')
      x.p.noteOn(64); x.p.pause(); x.p.setLoop(2, 4, true); assert.deepEqual(go(), [67], 'half the chord played, then Loop on')
    }
    // both ends set with one hand on, then the other hand joins: no jump in between, as with the Hands control
    const two = [{ ...n(48, 0.9996), hand: 'left' }, n(62, 1), n(63, 1.5), { ...n(50, 1.9996), hand: 'left' }, n(72, 2), n(74, 3)]
    for (const how of ['pauseAndSnap', 'pauseAndPlay']) {
      const h = at(two, 0, 5); h.p.pause(); h.p.setHandFilter('right'); h.p.setAdvancement(how); h.p.setLoop(1, 2, true); assert.deepEqual([h.p.loop.a, h.p.loop.b], [0.9996, 1.9996])
      h.p.seek(1); h.p.play({ countIn: false, quiet: true }); h.p.tick(); assert.deepEqual([...h.p.needPitches], [62]); h.p.setHandFilter('both'); h.p.play({ countIn: false, quiet: true }); h.p.tick(); assert.deepEqual([...h.p.needPitches].sort(), [48, 62], how + ': the hand that joins while Wait stands on a chord')
      h.p.noteOn(48); h.p.noteOn(62); h.c.t += 0.6; h.p.tick(); h.p.noteOn(63)
      assert.deepEqual(h.p.upcomingNotes(1.8).map((x) => x.pitch), [48, 62], 'the next round, not half of the chord on B'); assert.deepEqual(TV.upcomingNotes(two, 1.8, h.p.loop).map((x) => x.pitch), [48, 62])
      h.c.t += 0.6; h.p.tick(); h.p.tick(); assert.deepEqual([h.p.loopIteration, ...[...h.p.needPitches].sort()], [1, 48, 62], how + ': both hands on A')
    }
    const tick = (k) => k / 15360, dense = [n(48, tick(122869)), n(50, tick(122872)), n(52, tick(122873)), n(72, tick(122880)), n(74, 9)], d = at(dense, 0, 5); d.p.load({ duration: 12, tempo: 120, notes: dense }); d.p.setLoop(0.5, tick(122880), true)
    assert.ok(!dense.some((x) => x.start < d.p.loop.b - 1e-4 && dense.some((y) => y.start >= d.p.loop.b - 1e-4 && Math.round(x.start * 1000) === Math.round(y.start * 1000))), 'chords a millisecond apart: none is split')
    const mid = at([n(60, 1), { ...n(48, 1.0002), hand: 'left' }, n(62, 1.0004), n(64, 2)], 0, 3); mid.p.setHandFilter('right'); mid.p.setMode('PLAY'); mid.p.seek(0.5); mid.p.play({ countIn: false }); mid.c.t += 0.5002; mid.p.pause(); assert.equal(mid.p.position, 1, 'a pause inside a chord stands on its first note')
    const tiny = at(cut, 0, 4); tiny.p.setLoop(1.9997, 2, true); assert.deepEqual([tiny.p.loop.a, tiny.p.loop.b], [1.9997, 2], 'never turned round')
    tiny.p.setSection(2, 3); assert.deepEqual([tiny.p.sectionStart, tiny.p.position, tiny.p.end], [1.9996, 1.9996, 3]); assert.deepEqual(tiny.p.playableNotes().map((x) => x.pitch).slice(-2), [64, 67], 'a section holds the whole chord it starts on')
    const free = at(cut, 0, 4); free.p.setLoop(null, null, false); free.p.seek(2); assert.equal(free.p.position, 1.9996, 'a jump too'); free.p.seek(2.5); assert.equal(free.p.position, 2.5)
    // stopping just before the note, then pause and resume: still the loop's first note, not the one that starts in the hair between
    const hair = [n(49, 0.98), n(52, 1), n(55, 1.5)]
    for (const how of ['pauseAndPlay', 'pauseAndSnap']) {
      const x = at(hair, 1, 2); x.p.setAdvancement(how); x.p.seek(1); x.p.play({ countIn: false, quiet: true }); x.p.tick(); assert.deepEqual([x.p.waiting, ...x.p.needPitches], [true, 52])
      assert.ok(![...x.p.activeNotes(), ...x.p.upcomingNotes()].some((y) => y.pitch === 49), how + ': no light for the note before the loop'); assert.ok(!TV.upcomingNotes(hair, x.p.position, { a: 1, b: 2 }).some((y) => y.pitch === 49))
      x.p.pause(); assert.equal(x.p.position, 1); x.p.play({ countIn: false, quiet: true }); x.p.tick(); assert.deepEqual([x.p.waiting, ...x.p.needPitches], [true, 52], how + ': the same note after a pause')
      x.p.noteOn(52); x.c.t += 0.5; x.p.tick(); assert.deepEqual([...x.p.needPitches], [55])
    }
    // out of order in the file: the earliest comes next, one chord at a time
    const un = [1.5, 1.25, 2, 0.75, 1].map((t, i) => n(60 + i, t)), u = new Player({}); u.load({ duration: 6, tempo: 120, notes: un }); u.speedNotes = un; assert.deepEqual(u.upcomingNotes(0.8).map((x) => x.pitch), [64])
    u.setLoop(1, 2, true); assert.deepEqual(u.upcomingNotes(1.75).map((x) => x.pitch), [64])
    // a note begun before the loop does not light up when it goes round
    const held = [n(61, 0.75, 0.6), n(62, 1, 0.3), n(63, 1.5, 0.3)], h = new Player({}); h.load({ duration: 6, tempo: 120, notes: held }); assert.deepEqual(h.activeNotes(1.1).map((x) => x.pitch), [61, 62])
    h.setLoop(1, 2, true); assert.deepEqual(h.activeNotes(1.1).map((x) => x.pitch), [62]); assert.deepEqual(h.activeNotes(0.9).map((x) => x.pitch), [61], 'before the loop it sounds')
    const w = at(held, 1, 2); w.p.setAdvancement('pauseAndPlay'); w.p.seek(1); w.p.play({ countIn: false, quiet: true }); w.p.tick(); assert.ok(w.p.position < 1); assert.deepEqual([w.p.waiting, ...w.p.needPitches], [true, 62]); assert.ok(!w.p.activeNotes().some((x) => x.pitch === 61), 'nor while Wait stands before its first note')
    assert.deepEqual(TV.activeNotes(held, w.p.position, { a: 1, b: 2 }), []); assert.deepEqual(TV.activeNotes(held, 1.1, { a: 1, b: 2 }).map((x) => x.pitch), [62]); assert.deepEqual(TV.activeNotes(held, 1.1).map((x) => x.pitch), [61, 62])
    assert.match(fs.readFileSync(path.join(root, 'tv.js'), 'utf8'), /activeNotes: activeNotes\(song\.notes, pos, st\.loop\)/)
  }
  { // very long songs: a bar's number is looked up, not counted from bar 1
    let reads = 0; const many = Array.from({ length: 25000 }, (_, i) => i * 2), T = await load('practice-tools.js')
    const counted = new Proxy(many, { get(o, k) { if (typeof k === 'string' && k >= '0' && k <= '9~') reads++; return Reflect.get(o, k) } })
    const spans = T.barSpans({ exact: true, bars: counted, beats: many }, { from: 0, end: 50000 })
    assert.equal(spans.length, 25000); assert.ok(spans.every((x, i) => x.no === i + 1 && x.a === i * 2)); assert.ok(reads < 25000 * 40, reads + ' looks at the bar lines')
  }
  { // no bar lines: nothing to tap, and the ends move by beats
    const r = rig({ duration: 30, tempo: 120 }, false); r.ui.open(); assert.equal(r.$('loopPick').hidden, true); assert.equal(r.$('loopUnit').hidden, true); assert.equal(r.$('loopGo').textContent, 'Set a start first'); assert.equal(r.doc.activeElement, r.$('loopHereA'))
    r.p.seek(12); r.$('loopHereA').fire('click'); assert.equal(r.$('loopGo').textContent, 'Loop 0:12 to 0:30 at 100%')
  }

  // ---- no control is lost, and each is where the design puts it
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8'), app = fs.readFileSync(path.join(root, 'app.js'), 'utf8'), css = fs.readFileSync(path.join(root, 'player.css'), 'utf8')
  const between = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)))
  const top = between('id="topbar"', '<main'), more = between('id="hudActions"', 'id="openSettings"'), song1 = between('pb-row pb-song', 'pb-row pb-tools'), tools = between('pb-row pb-tools', 'id="coachFeedback"')
  const order = (part, ids) => { let at = -1; for (const id of ids) { const i = part.indexOf(`id="${id}"`); assert.ok(i > at, id + ' is there, in order'); at = i } }
  order(song1, ['btnPlay', 'progress', 'barLabel', 'timeLabel']); order(tools, ['speedTrack', 'btnHands', 'btnLoopPanel'])
  assert.deepEqual([...tools.matchAll(/data-speed="([^"]+)"/g)].map((m) => m[1]), ['wait', '0.5', '0.75', '1'], 'Wait first'); assert.match(tools, />Wait<span class="pb-long"> for me<\/span></)
  for (const id of ['btnOctDown', 'btnOctUp', 'btnWatch', 'btnLabels', 'btnView', 'btnMetro', 'btnLoop', 'btnRetryRecent', 'btnInst', 'btnCamera', 'btnSheet', 'btnLyrics', 'editSong', 'btnParts', 'btnEditLyrics', 'btnRestart']) assert.ok(more.includes(`id="${id}"`), id + ' is in More')
  for (const id of ['back', 'hudMore']) assert.ok(top.includes(`id="${id}"`), id + ' is in the top bar')
  for (const id of ['speedTrack', 'btnHands', 'btnLoopPanel', 'btnLoop', 'editSong', 'progress', 'loopMarkerA', 'loopMarkerB', 'tvHands', 'tvLoop', 'tvWait']) assert.equal(html.split(`id="${id}"`).length - 1, 1, id + ' exists once')
  assert.match(more, /id="lblLoop">Loop from here</); assert.ok(!/btnLoopMore|btnEditNotes/.test(html + app))
  assert.match(css, /@media \(max-height: 520px\) \{\n  body\[data-screen="play"\] \.player-bottom > :not\(\.hud-line\)[^\n]*\n  body\[data-screen="play"\]\.hud-idle \.player-bottom > :not\(\.hud-line\) \{ opacity: 0/, 'only a short screen hides the rows while you play')
  assert.match(fs.readFileSync(path.join(root, 'tv-remote.css'), 'utf8'), /:is\(#btnHands, #btnLoopPanel, #barLabel, \.hud-ticks\) \{ display: none; \}/, 'the TV remote has its own Hands and Loop')
  // a new song, or the results, close the panel; the sheet keeps every key of the player behind it
  assert.match(app, /^function resetSession\([^\n]*\n  loopPanel\?\.close\(false\)/m); assert.match(app, /^function openResults\([^\n]*\n  resultsPrimary = primary\n  loopPanel\?\.close\(false\)/m)
  assert.match(app, /viewMenuOpen\(\) \|\| loopPanel\?\.modal\(\)\) return\n  const k = /, 'Z and X'); assert.match(app, /if \(loopPanel\?\.modal\(\)\) return[^\n]*\n    if \(screen !== 'play'\) return\n    if \(onRetryKey/)
  // Escape and Android's Back close an open panel before they leave the song, wherever the focus is
  assert.match(app, /if \(screen === 'play' && loopPanel\?\.isOpen\(\)\) return loopPanel\.close\(\)[^\n]*\n      if \(screen === 'play' \|\| screen === 'exercise'/)
  assert.match(app, /loopPanel\?\.isOpen\(\)\) \{ loopPanel\.close\(\); return true \}\n  return nav\.back\(\)/)
  console.log('test-player-controls: ok')
})().catch((e) => { console.error(e); process.exit(1) })
