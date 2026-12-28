// The sheet music written for the built-in MIDI pieces (renderer/midi-score.js): every one of them is read back note by note and
// compared with its MIDI file. node scripts/test-midi-score.js [song id]
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const root = path.join(__dirname, '..', 'renderer')
const load = (f) => import(pathToFileURL(path.join(root, f)).href)
const Q = 384
const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

// A strict reader for the MusicXML midi-score.js writes: notes with ties joined, grace notes, and everything that does not add up.
function read(xml) {
  const out = [], graces = [], wrong = [], bars = []
  let base = 0
  for (const m of xml.matchAll(/<measure[^>]*>([\s\S]*?)<\/measure>/g)) {
    let pos = 0, last = 0, max = 0
    const beams = new Map()
    for (const e of m[1].matchAll(/<note[^>]*>([\s\S]*?)<\/note>|<backup><duration>(\d+)|<forward><duration>(\d+)/g)) {
      if (e[2]) { pos -= Number(e[2]); if (pos) wrong.push(`bar ${bars.length + 1}: a voice does not fill the bar`); continue }
      if (e[3]) { wrong.push(`bar ${bars.length + 1}: a voice was left out`); pos += Number(e[3]); continue }
      const n = e[1], p = /<step>(\w)<\/step>(?:<alter>(-?\d+)<\/alter>)?<octave>(-?\d+)/.exec(n)
      const pitch = p ? (Number(p[3]) + 1) * 12 + STEPS[p[1]] + (Number(p[2]) || 0) : null
      if (p && Math.abs(Number(p[2]) || 0) > 2) wrong.push('an impossible accidental')
      const staff = Number(/<staff>(\d)/.exec(n)[1]), voice = /<voice>(\d)/.exec(n)[1]
      if (n.includes('<grace')) { graces.push({ at: base + pos, bar: bars.length, inBar: pos, pitch, staff }); continue }
      const dur = Number(/<duration>(\d+)/.exec(n)[1]), chord = n.includes('<chord/>'), at = chord ? last : pos
      if (!(dur > 0)) wrong.push(`bar ${bars.length + 1}: a note without length`)
      const beam = /<beam number="1">(\w+)/.exec(n)
      if (!chord && beam) { const open = beams.get(voice); if ((beam[1] === 'begin') === !!open) wrong.push(`bar ${bars.length + 1}: a beam out of order`); beams.set(voice, beam[1] !== 'end') }
      if (pitch != null) out.push({ at: base + at, bar: bars.length, inBar: at, dur, pitch, staff, voice, stop: n.includes('<tie type="stop"'), start: n.includes('<tie type="start"') })
      if (!chord) { last = pos; pos += dur }
      max = Math.max(max, pos)
    }
    if (pos !== max) wrong.push(`bar ${bars.length + 1}: the last voice is short`)
    for (const open of beams.values()) if (open) wrong.push(`bar ${bars.length + 1}: a beam never ends`)
    bars.push(base)
    base += max
  }
  const held = new Map(), notes = [], pieces = out.map((n) => ({ ...n }))
  for (const n of out.sort((a, b) => a.at - b.at)) {
    const key = n.staff + ':' + n.voice + ':' + n.pitch
    if (n.stop) {
      const o = held.get(key)
      if (o && o.at + o.dur === n.at) { o.dur += n.dur; if (!n.start) held.delete(key); continue }
      wrong.push('a tie from nowhere at quarter ' + n.at / Q)
    }
    const o = { ...n }
    notes.push(o)
    if (n.start) held.set(key, o)
  }
  return { notes, pieces, graces, wrong, bars }
}

// Bars read off the engraved sources (Mutopia's LilyPond files): [bar, staff, full-size notes as pitch@tick in the bar, small notes].
const SOURCE = {
  // a32*8/7( e' a cs e a cs a'2): seven even notes, one after another, over the first beat, from the left hand into the right
  'albeniz-rumores-de-la-caleta': [
    [1, 2, '45@0 52@55 57@110', ''], [1, 1, '61@165 64@219 69@274 73@329 81@384', ''],
    [2, 2, '45@0 52@192', ''], [2, 1, '61@192 64@256 69@320 57@384', '']],
  // a run that ends in \times 8/9 { nine 32nds }, then \times 4/5 { c16 b c d c }: none of them small
  'beethoven-sonata-32-1': [
    [168, 1, '77@0 86@0 89@0 76@384 84@384 88@384 91@800 90@832 91@864 93@896 91@928 87@960 88@992 89@1024 88@1056 83@1088 84@1120 86@1152 84@1195 78@1237 79@1280 80@1323 81@1365 79@1408 76@1451 72@1493', ''],
    [169, 1, '72@0 59@0 65@0 71@77 72@154 74@230 72@307 71@384 60@672 65@672 69@672 69@768 62@768 65@768 67@845 69@922 71@998 69@1075 67@1152 71@1440 77@1440', '']],
  // af32 g64 af bf af g f ef d c bf \times 8/9 { af128 g f ef d f af f d }
  'beethoven-pathetique-1': [
    [4, 1, '66@0 69@0 75@0 62@384 67@384 74@384 67@576 72@576 76@576 68@768 72@768 77@768 80@960 79@1200 80@1224 82@1248 80@1272 79@1296 77@1320 75@1344 74@1368 72@1392 70@1416 68@1440 67@1451 65@1461 63@1472 62@1483 65@1493 68@1504 65@1515 62@1525', '']],
  // \grace { f32 ees d ees } and \grace { a32 g fis g }: these ones are small
  'mozart-fantasia-d-minor': [
    [50, 1, '76@0 77@192 77@672 75@768 77@1440', '77 75 74 75'],
    [51, 1, '79@0 81@288 82@384 56@960 59@1008 62@1056 65@1104 80@1344 83@1392 86@1440 89@1488 69@1632 74@1632 81@1632 52@2400 55@2400 61@2400', '81 79 78 79']],
  // \tuplet 5/4 8 { d32 ees d c d g f d c bes f' d c bes g } a bes b c ees ges: the fifth note of each group is no smaller than the rest
  'rachmaninoff-prelude-op23-2': [
    [54, 1, '62@0 65@0 70@0 74@0 98@192 99@230 98@269 96@307 98@346 103@384 101@422 98@461 96@499 94@538 101@576 98@614 96@653 94@691 91@730 98@768 96@806 94@845 91@883 89@922 91@960 89@998 86@1037 84@1075 82@1114 89@1152 86@1190 84@1229 82@1267 79@1306 81@1344 82@1376 83@1408 84@1440 87@1472 90@1504', '']],
  // \times 4/5 { aes32 bes c d ees } f16
  'beethoven-sonata-25-2': [
    [19, 1, '58@0 63@0 67@0 63@576 65@640 63@704 62@768 63@816 65@864 67@912 68@960 70@998 72@1037 74@1075 75@1114 77@1152 75@1248 74@1344 72@1440 75@1536 72@1632', '']],
  // r16 d32 e \tuplet 5/4 { f g aes bes c }
  'tchaikovsky-dumka': [
    [76, 1, '62@96 64@144 65@192 67@230 68@269 70@307 72@346 74@384 76@416 77@448 79@480 80@512 82@544 84@576 60@864 62@912 63@960 65@998 67@1037 68@1075 70@1114 72@1152 74@1184 75@1216 77@1248 79@1280 80@1312 82@1344', '']],
  // \times 4/7 { c8 bes aes fes des bes8. aes'16 }: the last sixteenth belongs to this bar, not small to the next
  'chopin-fantaisie-impromptu': [
    [60, 1, '68@0 84@384 82@878 80@987 76@1097 73@1207 70@1317 80@1481', '']],
  // \grace { cis32 dis } \times 8/7 { e dis cis b dis cis b }: seven full-size notes (the file has only one of the two small ones apart)
  'schubert-hungarian-melody': [
    [78, 1, '61@192 63@288 64@384 63@439 61@494 59@549 63@603 61@658 59@713', '61'], [79, 1, '59@0 59@192 59@576', '']],
  // an acciaccatura before a triplet note stays small
  'chopin-ballade-4': [
    [212, 1, '56@0 68@64 63@64 61@128 61@192 60@256 66@320 68@320 68@384 66@384 65@448 73@528 61@576 65@640 72@640 61@704 71@704 65@768 70@768 61@832 69@832 68@896 65@896 58@960 64@1024 67@1024 60@1088 72@1088', '63']],
}

;(async () => {
  const { loadSongFile } = await load('songloader.js')
  const { MUTOPIA_SONGS, addMidiScore, applyTempoScale } = await load('songs-mutopia.js')
  const { MUTOPIA_BARS } = await load('songs-mutopia-bars.js')
  const { midiScore, writeScore, barLines, spell } = await load('midi-score.js')
  const { secondsAt } = await load('musicxml.js')
  const { playedTimeline, dueSheetHeads } = await load('sheet.js')
  const { noteGroups } = await load('songloader.js')
  const { barSpans, beatGrid, barNumber, settleLoop, stepTime } = await load('practice-tools.js'), { resultBars } = await load('result-bars.js'), { createScore } = await load('scoring.js'), { missedIn, tapBar } = await load('loop-bars.js')
  const { importedRecord } = await load('importer.js')
  const { Player } = await load('player.js'), { encodeSong } = await load('tv-link.js'), { decodeSong, upcomingNotes } = await load('tv-sync.js'), phone = new Player({ getCtx: () => ({ currentTime: 10 }) })
  const open = (s, opts) => { const b = fs.readFileSync(path.join(root, 'songs', s.file)); return loadSongFile({ name: s.file, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }, opts) }

  // ---- bars
  assert.deepEqual(barLines([{ tick: 0, beats: 3, beatType: 4 }], 2700, { pickup: 384 }).map((b) => [b.at, b.len]), [[0, 384], [384, 1152], [1536, 1152], [2688, 1152]])
  assert.deepEqual(barLines([{ tick: 0, beats: 4, beatType: 4 }, { tick: 1536, beats: 3, beatType: 8 }], 2500, { odd: [[1536, 192]] }).map((b) => [b.at, b.len, b.full]), [[0, 1536, 1536], [1536, 192, 576], [1728, 576, 576], [2304, 576, 576]])
  assert.equal(barLines([], 1600)[1].at, 1536, 'no time signature: 4/4')
  // ---- names of notes: the key decides, then where the note goes next
  const name = (...a) => { const s = spell(...a); return s.step + (s.alter > 0 ? '#'.repeat(s.alter) : 'b'.repeat(-s.alter)) + s.octave }
  assert.equal(name(61, 0, false, 1), 'C#4'); assert.equal(name(61, -5, false), 'Db4'); assert.equal(name(66, 1, false), 'F#4'); assert.equal(name(70, -1, false), 'Bb4')
  assert.equal(name(68, 0, true, 1), 'G#4', 'the leading note of A minor'); assert.equal(name(60, 7, false), 'B#3'); assert.equal(name(59, -7, false), 'Cb4')
  // ---- a small file by hand: a pickup, a triplet, a tie over the bar line, a grace note, two hands
  {
    const n = (pitch, tick, len, hand = 'right') => ({ pitch, tick, tickEnd: tick + len, hand })
    const T = { division: 384, meters: [{ tick: 0, beats: 2, beatType: 4 }], keys: [{ tick: 0, fifths: 1, minor: false }], tempos: [{ tick: 0, bpm: 60 }, { tick: 1152, bpm: 120 }],
      notes: [n(67, 0, 384), n(69, 384, 128), n(71, 512, 128), n(72, 640, 128), n(74, 768, 768), n(76, 1536, 171), n(78, 1707, 21), n(79, 1728, 192), n(43, 384, 768, 'left')] }
    const w = writeScore(T, { pickup: 384 }), r = read(w.xml)
    assert.deepEqual(r.wrong, []); assert.deepEqual(r.bars, [0, 384, 1152, 1920].slice(0, r.bars.length)); assert.equal(w.stats.rounded, 0)
    assert.deepEqual(r.graces, [{ at: 1728, bar: 2, inBar: 576, pitch: 78, staff: 1 }])
    assert.deepEqual(r.notes.filter((x) => x.staff === 1).map((x) => [x.pitch, x.at, x.dur]), [[67, 0, 384], [69, 384, 128], [71, 512, 128], [72, 640, 128], [74, 768, 768], [76, 1536, 192], [79, 1728, 192]])
    assert.match(w.xml, /<measure number="0" implicit="yes">/); assert.match(w.xml, /<actual-notes>3<\/actual-notes>/); assert.match(w.xml, /<fifths>1<\/fifths>/)
    const s = midiScore(T, { pickup: 384 }); assert.equal(s.made, 'midi'); assert.deepEqual(s.starts, [0, 1, 3]); assert.equal(secondsAt(s.tempo, 4), 3.5)
    assert.equal(midiScore({ ...T, notes: [] }), null); assert.equal(midiScore(null), null)
  }

  // ---- seven even notes over one beat, from the left hand into the right, and the same in 64ths after a pickup: figures, not chords or graces
  {
    const n = (pitch, tick, tickEnd, hand = 'right') => ({ pitch, tick, tickEnd, hand })
    const seven = (at) => [45, 52, 57, 61, 64, 69, 73].map((p, i) => n(p, at + i * 54, at + i * 54 + 54, i < 3 ? 'left' : 'right'))
    const page = (notes, drift) => read(writeScore({ division: 384, meters: [{ tick: 0, beats: 3, beatType: 4 }], keys: [], tempos: [{ tick: 0, bpm: 60 }], notes }, { drift }).xml)
    const opening = page([...seven(0), n(81, 378, 1148)], { right: [[378, -6]] })
    const later = page([n(81, 0, 1152), ...seven(1152), n(81, 1530, 2300)], { right: [[1530, -6]] })
    for (const [bar, r] of [opening, later].entries()) {
      assert.deepEqual(r.wrong, []); assert.deepEqual(r.graces, [])
      assert.deepEqual(r.notes.filter((x) => x.bar === bar).sort((a, b) => a.inBar - b.inBar).map((x) => [x.pitch, x.inBar, x.staff]),
        [[45, 0, 2], [52, 55, 2], [57, 110, 2], [61, 165, 1], [64, 219, 1], [69, 274, 1], [73, 329, 1], [81, 384, 1]], 'a figure over two hands, bar ' + (bar + 1))
    }
    // the same at the very speed of grace notes, wherever the run changes hands
    for (const [count, len] of [[9, 384], [9, 192], [5, 192], [13, 576]]) for (let to = 1; to < count; to++) {
      const run = Array.from({ length: count + 1 }, (_, i) => n(60 + i % 2, Math.round(i * len / count), i === count ? 768 : Math.round((i + 1) * len / count), i < to ? 'left' : 'right'))
      const w = writeScore({ division: 384, meters: [{ tick: 0, beats: 2, beatType: 4 }], keys: [], tempos: [{ tick: 0, bpm: 60 }], notes: run }, {}), q = read(w.xml)
      assert.deepEqual([q.graces.length, q.notes.length], [0, count + 1], `${count} notes over ${len} ticks, ${to} of them in the left hand`)
    }
    // a quintuplet of 32nds in one hand, cut to whole ticks: its last step is nearly a grace note's. And four real graces stay graces.
    for (const cut of [Math.floor, Math.round]) {
      const five = Array.from({ length: 5 }, (_, i) => n(60 + i, cut(i * 38.4), cut((i + 1) * 38.4)))
      const q = read(writeScore({ division: 384, meters: [{ tick: 0, beats: 2, beatType: 4 }], keys: [], tempos: [{ tick: 0, bpm: 60 }], notes: [...five, n(72, 192, 384), n(74, 384, 768)] }, {}).xml)
      assert.deepEqual([q.graces.length, q.notes.map((x) => x.inBar)], [0, [0, 38, 77, 115, 154, 192, 384]], 'quintuplet')
    }
    {
      const four = Array.from({ length: 4 }, (_, i) => n(60 + i, 213 + Math.round(i * 128 / 3), 213 + Math.round((i + 1) * 128 / 3)))
      const q = read(writeScore({ division: 384, meters: [{ tick: 0, beats: 2, beatType: 4 }], keys: [], tempos: [{ tick: 0, bpm: 60 }], notes: [n(72, 0, 213), ...four, n(74, 384, 768)] }, {}).xml)
      assert.deepEqual([q.graces.length, q.notes.map((x) => x.inBar)], [4, [0, 384]], 'a turn before the beat')
    }
    // beats are counted from the bar line: 64ths after a pickup of an eighth and a 64th are as real as without one
    for (const pickup of [0, 216]) {
      const run = Array.from({ length: 8 }, (_, i) => n(72 + i, pickup + 192 + i * 24, pickup + 216 + i * 24))
      const q = read(writeScore({ division: 384, meters: [{ tick: 0, beats: 2, beatType: 4 }], keys: [], tempos: [{ tick: 0, bpm: 60 }],
        notes: [...(pickup ? [n(60, 0, 216)] : []), n(71, pickup, pickup + 192), ...run, n(84, pickup + 384, pickup + 768)] }, { pickup }).xml)
      assert.deepEqual(q.graces, [], 'pickup ' + pickup)
      assert.deepEqual(q.notes.filter((x) => x.pitch >= 71).map((x) => x.inBar), [0, 192, 216, 240, 264, 288, 312, 336, 360, 384], 'pickup ' + pickup)
    }
  }

  // ---- every built-in piece
  const only = process.argv[2]
  for (const id of Object.keys(MUTOPIA_BARS)) assert.ok(MUTOPIA_SONGS.some((s) => s.id === id), id + ' is a song')
  let short = 0, long = 0, waits = 0
  const misread = []
  let count = 0, notesTotal = 0, bars = 0, rounded = 0, cut = 0
  const off = []
  for (const s of MUTOPIA_SONGS) {
    if (only && s.id !== only) continue
    const song = await open(s, { ticks: true })
    const T = song.ticks, opts = MUTOPIA_BARS[s.id] || {}, w = writeScore(T, opts), file = T.notes.map((n) => ({ ...n }))
    addMidiScore(song, s.id)
    if (s.tempoScale) applyTempoScale(song, s.tempoScale)
    assert.ok(song.score && !song.ticks, s.id + ' has sheet music')
    assert.equal(song.bars, undefined, s.id + ': guided practice keeps its own bars')
    assert.equal(song.score.xml, w.xml, s.id + ': the page the app draws is the one read here')
    const r = read(song.score.xml)
    assert.deepEqual(r.wrong, [], s.id)
    assert.equal(r.bars.length, song.score.order.length, s.id)
    const lead = opts.lead || 0
    r.bars.forEach((at, i) => assert.ok(Math.abs(at + lead - song.score.starts[i] * Q) < 1e-6, s.id + ' bar ' + (i + 1)))
    // each MIDI note: written at its own moment in its own hand, or a grace note of the note right after it
    const pool = new Map(), gracePool = new Map()
    const put = (map, n) => { const k = n.staff + ':' + n.pitch; if (!map.has(k)) map.set(k, []); map.get(k).push(n) }
    r.notes.forEach((n) => put(pool, n)); r.graces.forEach((n) => put(gracePool, n))
    let missing = 0
    const seen = new Set()
    for (const n of T.notes) {
      const staff = n.hand === 'left' ? 2 : 1, k = staff + ':' + n.pitch
      let d = 0
      for (const [t, x] of (opts.drift && opts.drift[n.hand]) || []) { if (t > n.tick + 2) break; d = x }
      const at = n.tick - lead - d
      const hit = (pool.get(k) || []).find((x) => !x.used && Math.abs(x.at - at) <= 7)
      if (hit) { hit.used = true; hit.sounds = n.tickEnd - n.tick; seen.add(k + ':' + n.tick); continue }
      const grace = (gracePool.get(k) || []).find((x) => !x.used && x.at >= at - 10 && x.at - at < 400)
      if (grace) { grace.used = true; continue }
      if (seen.has(k + ':' + n.tick)) continue               // the same key twice at one moment (two voices meet): one notehead
      missing++
    }
    // nothing left out, whatever its place: every key press of the file (a key pressed by two voices at once is one) has a head
    const presses = new Map(), printed = new Map()
    for (const k of new Set(file.map((n) => (n.hand === 'left' ? 2 : 1) + ':' + n.pitch + ':' + n.tick))) { const p = k.slice(0, k.lastIndexOf(':')); presses.set(p, (presses.get(p) || 0) + 1) }
    for (const n of [...r.notes, ...r.graces]) { const p = n.staff + ':' + n.pitch; printed.set(p, (printed.get(p) || 0) + 1) }
    for (const [p, many] of presses) assert.ok((printed.get(p) || 0) >= many, `${s.id}: ${many - (printed.get(p) || 0)} notes of ${p} are not on the page`)
    // a grace note belongs to a note that starts right where it is printed
    const starts = new Set(r.notes.map((n) => n.staff + ':' + n.at))
    for (const g of r.graces) assert.ok(starts.has(g.staff + ':' + g.at), `${s.id}: a grace note before nothing in bar ${g.bar + 1}`)
    // lengths: a note is not printed much shorter than it sounds, except where a fifth voice had to give way
    short += r.notes.filter((n) => n.sounds && n.dur < n.sounds - 110).length; long += r.notes.filter((n) => n.sounds && n.dur > n.sounds + 112).length
    // the page against the file, without the page's own reading of it: a new time signature starts a bar (a grace note can push it a little),
    // notes of one chord are pressed together, and no full-size note is printed away from its attack
    const lines = song.score.starts.map((b) => b * Q)
    for (const m of T.meters) if (m.tick > 0 && m.tick < lines[lines.length - 1]) {
      const by = Math.min(...lines.map((t) => Math.abs(t - m.tick)))
      if (by > 30) misread.push(`${s.id}: the time signature at tick ${m.tick} is ${by} ticks from a bar line`)
    }
    const chords = new Map()
    for (const h of w.heads) for (const n of h.grace ? [] : h.notes) {
      const raw = n.beat * Q, hand = h.staff ? 'left' : 'right', key = h.bar + ':' + h.at + ':' + h.staff
      let d = 0
      for (const [t, x] of (opts.drift && opts.drift[hand]) || []) { if (t > raw + 2) break; d = x }
      const by = Math.abs(raw - d - lines[h.bar] - h.at)
      if (by > 16) misread.push(`${s.id}: bar ${h.bar + 1}, a note of ${hand} ${Math.round(by)} ticks from its attack`)
      const c = chords.get(key) || [raw, raw]
      chords.set(key, [Math.min(c[0], raw), Math.max(c[1], raw)])
    }
    for (const [key, [a, z]] of chords) if (z - a > 10) misread.push(`${s.id}: one chord in bar ${Number(key.split(':')[0]) + 1} holds notes played ${Math.round(z - a)} ticks apart`)
    if (SOURCE[s.id]) for (const [bar, staff, want, graces] of SOURCE[s.id]) {
      const of = (l) => l.filter((n) => n.bar === bar - 1 && n.staff === staff)
      const got = of(r.notes).map((n) => n.pitch + '@' + n.inBar).join(' '), small = of(r.graces).map((n) => n.pitch).join(' ')
      if (got !== want || small !== graces) misread.push(`${s.id}: bar ${bar}, staff ${staff} reads ${got} (small: ${small || 'none'}), the source has ${want} (small: ${graces || 'none'})`)
    }
    // Wait mode: at every group the player waits for, each of its notes has a head that lights up
    const rows = new Map()
    const row = (n) => { const k = n.bar + ':' + n.inBar; if (!rows.has(k)) rows.set(k, { measure: n.bar, quarters: n.inBar / Q, x: 0, notes: [] }); return rows.get(k).notes }
    for (const n of r.pieces) row(n).push({ pitch: n.pitch, quarters: n.dur / Q, staff: n.staff - 1, grace: false, held: n.stop, head: n })
    for (const n of r.graces) row(n).push({ pitch: n.pitch, quarters: 0.5, staff: n.staff - 1, grace: true, held: false, head: n })
    const timeline = playedTimeline([...rows.values()], song.score)
    for (const g of noteGroups(song.notes)) {
      const lit = new Set([...dueSheetHeads(timeline, g.time, g.notes).keys()].map((h) => h.pitch))
      waits++
      const dark = g.notes.filter((n) => !lit.has(n.pitch))
      if (dark.length) assert.fail(`${s.id}: Wait at ${g.time.toFixed(3)} s has no lit head for ${dark.map((n) => n.pitch)}`)
    }
    // the loop panel's beats: every written bar line and beat, and the page's own bar numbers
    const grid = beatGrid(song), numbers = [...song.score.xml.matchAll(/<measure number="(\d+)"/g)].map((m) => Number(m[1]))
    song.sheetBars.forEach((t, i) => { if (barNumber(grid, t) !== numbers[i]) assert.fail(`${s.id}: bar ${numbers[i]} is called ${barNumber(grid, t)}`) })
    // a bar line sits on the first note that starts up to 20 ms before it, else it stays where it is written; it is still a beat
    const attacks = song.notes.map((n) => n.start).sort((a, b) => a - b), beatSet = new Set(grid.beats)
    song.sheetBars.forEach((t, i) => { if (grid.bars[i] !== (attacks.find((x) => x > t - 0.02 && x < t) ?? t)) assert.fail(`${s.id}: bar line ${i} is at ${grid.bars[i]}, written at ${t}`) })
    assert.ok(grid.bars.length === song.sheetBars.length && grid.bars.every((t) => beatSet.has(t)), s.id + ': every bar line is a beat')
    // the results, the bars to tap and the loop mean the same notes by "bar 5": every note missed in turn (Astra review)
    const part = { from: 0, end: song.duration }, spans = barSpans(grid, part), score = createScore(song.notes)
    for (const e of score.expected) e.state = 'missed'
    const cells = resultBars(score, song, part).cells
    if (cells.length !== spans.length || cells.some((c, i) => c.a !== spans[i].a || c.b !== spans[i].b || c.no !== spans[i].no)) assert.fail(s.id + ': the chart and the loop panel have other bars')
    if (spans.some((x, i) => i && x.no <= spans[i - 1].no)) assert.fail(s.id + ': a bar number twice')
    if (missedIn(spans, cells).some((n, i) => n !== cells[i].n)) assert.fail(s.id + ': a dot on another bar')
    const sorted = song.notes.map((n) => n.start).sort((a, b) => a - b), below = (t) => { let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < t) lo = m + 1; else hi = m } return lo }
    spans.forEach((x, i) => {
      if (x.b - x.a < 0.5) return
      const l = settleLoop(tapBar(spans, null, i), song.notes, part)
      if (below(l.b - 1e-4) - below(l.a - 1e-4) !== cells[i].n) assert.fail(`${s.id}: a loop of bar ${x.no} plays other notes than the chart counts`)
    })
    // what the TV gets through the bridge has the same next notes as the phone, near the end of every bar's loop
    phone.windowKeys = 88; phone.load({ ...song, notes: song.notes }, 21); const tv = decodeSong(JSON.parse(JSON.stringify(encodeSong(phone, { id: s.id, keyCount: 24 })))).notes, names = (l) => l.map((n) => n.pitch + '@' + n.start).sort().join(' ')
    spans.forEach((x) => {
      if (x.b - x.a < 0.5) return
      phone.setLoop(x.a, x.b, true); const pos = x.b - 0.05, want = names(phone.upcomingNotes(pos)), got = names(upcomingNotes(tv, pos, x))
      if (want !== got) assert.fail(`${s.id}: round the loop of bar ${x.no} the phone shows ${want}, the TV ${got}`)
    })
    // Wait at the start of each of those loops asks for the loop's first notes, lights nothing from before it, and still does after a pause
    phone.setMode('PRACTISE')
    for (const how of ['pauseAndPlay', 'pauseAndSnap']) spans.forEach((x) => {
      if (x.b - x.a < 0.5) return
      phone.setAdvancement(how); phone.setLoop(x.a, x.b, true); phone.seek(x.a)
      const first = sorted[below(x.a - 1e-4)]; if (!(first < x.b - 1e-4) || first - x.a > 0.001) return      // the loop starts with a rest
      const asked = () => { phone.play({ countIn: false, quiet: true }); phone.tick(); return [phone.waiting, ...phone.needPitches].join(' ') }
      const want = asked(), lit = [...phone.activeNotes(), ...phone.upcomingNotes()].filter((n) => n.start < x.a - 1e-4)
      phone.pause(); const again = asked(); phone.pause()
      if (!want.startsWith('true ') || again !== want || lit.length) assert.fail(`${s.id}: ${how}, bar ${x.no} asks for ${want}, after a pause ${again}, ${lit.length} lit from before the loop`)
    })
    phone.setMode('PLAY')
    const extra = r.notes.filter((n) => !n.used).length + r.graces.filter((n) => !n.used).length
    if (missing || extra) off.push(`${s.id}: ${missing} of ${T.notes.length} not where the MIDI has them, ${extra} written elsewhere`)
    assert.ok(missing <= Math.max(3, T.notes.length * 0.006), `${s.id}: ${missing} of ${T.notes.length} notes are missing from the page`)
    assert.ok(w.stats.rounded <= Math.max(3, w.stats.bars * 0.02), `${s.id}: ${w.stats.rounded} of ${w.stats.bars} bars had to be rounded`)
    // the page and the music agree in seconds too, after the tempo change
    const last = song.score.starts.length - 1
    assert.ok(Math.abs(secondsAt(song.score.tempo, song.score.starts[last]) - song.sheetBars[last]) < 0.01, s.id + ': bars in seconds')
    assert.ok(song.sheetBars[last] < song.duration + 0.01 && song.sheetBars.every((t, i) => !i || t > song.sheetBars[i - 1]), s.id)
    count++; notesTotal += T.notes.length; bars += w.stats.bars; rounded += w.stats.rounded; cut += w.stats.cutVoices
  }
  assert.deepEqual(misread, [], 'the page reads as the source')
  if (only) { console.log(off.join('\n') || 'exact'); return }
  assert.equal(count, MUTOPIA_SONGS.length)
  assert.ok(off.length <= 16, 'songs with any difference: ' + off.length)
  // the count of notes written, over all pieces
  const lost = off.reduce((n, line) => n + Number(/: (\d+) of/.exec(line)[1]), 0)
  assert.ok(lost <= 19, lost + ' notes in all')

  assert.ok(rounded === 0, rounded + ' bars on no written rhythm')
  // ---- only where it belongs: a MIDI file somebody imports has no score, and a written one is never saved with a copy
  const plain = await open(MUTOPIA_SONGS[0])
  assert.equal(plain.score, undefined); assert.equal(plain.ticks, undefined)
  const song = addMidiScore(await open(MUTOPIA_SONGS[0], { ticks: true }), MUTOPIA_SONGS[0].id)
  assert.equal(importedRecord({ ...song, title: 'x' }).score, null)
  assert.ok(importedRecord({ ...song, title: 'x', score: { xml: '<score-partwise/>', order: [0], starts: [0], tempo: [] } }).score)
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8')
  assert.match(app, /Made from MIDI\. A printed score can differ\./, 'the page says where it comes from')
  console.log(off.map((l) => '  ' + l).join('\n'))
  console.log(`midi-score: ${count} songs, ${notesTotal} notes, ${lost} not in their exact place, ${rounded} of ${bars} bars rounded, ${cut} voices shortened, ${short} notes printed shorter and ${long} longer than they sound, ${waits} waits lit`)
})().catch((e) => { console.error(e); process.exit(1) })
