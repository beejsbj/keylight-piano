// Sheet music for a MIDI file that was made from written notation (the built-in Mutopia pieces): the { xml, order, starts, tempo }
// that sheet.js draws and follows.
//
// Only for files whose notes sit on the written beats, because a notation program exported them. A MIDI file somebody played, or
// notes transcribed from a recording, has no such grid and must not go through here: the page would look certain and be wrong.
// scripts/test-midi-score.js reads every built-in score back and compares it with the MIDI.
//
// Everything is counted in ticks of 384 to a quarter note. A MIDI file says nothing about pickup bars, or bars longer or shorter
// than the time signature, so those come in from outside: opts { pickup, odd, lead, drift }, see songs-mutopia-bars.js.

const Q = 384
const TOL = 2                 // the exporter cuts triplets and the like down to whole ticks
const LATE = 60               // a grace note can push a time signature a little off its bar line
const MAX_VOICES = 4
const GRACE_MAX = 60          // a grace note is played as a very short note just before its main note
const STEP_PC = [0, 2, 4, 5, 7, 9, 11], STEP_NAME = 'CDEFGAB'
// written lengths: ticks -> [name, dots]
const TYPES = new Map()
for (const [name, len] of [['breve', 3072], ['whole', 1536], ['half', 768], ['quarter', 384], ['eighth', 192], ['16th', 96], ['32nd', 48], ['64th', 24], ['128th', 12]]) {
  TYPES.set(len, [name, 0])
  if (len >= 24) TYPES.set(len * 1.5, [name, 1])
  if (len >= 96) TYPES.set(len * 1.75, [name, 2])
}
// how many in the time of how many, by how the span divides (a plain beat, or a dotted one)
const TUPLETS = [[3, 2], [5, 4], [6, 4], [7, 4], [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8], [15, 8], [17, 16], [18, 16], [19, 16], [20, 16], [21, 16], [22, 16], [23, 16], [24, 16], [25, 16], [28, 16]]
const TUPLETS_DOTTED = [[2, 3], [4, 3], [5, 3], [7, 6], [8, 6], [9, 6], [10, 6], [11, 6], [13, 12], [14, 12], [15, 12]]

// ---------------------------------------------------------------- bars
// meters: [{ tick, beats, beatType }]; pickup: ticks of the first short bar; odd: [[tick, length]] bars of their own length.
export function barLines(meters, end, { pickup = 0, odd = [] } = {}) {
  const list = meters.length && meters[0].tick <= 0 ? meters : [{ tick: 0, beats: 4, beatType: 4 }, ...meters]
  const oddAt = new Map(odd)
  const bars = []
  let t = 0, m = 0
  while (t < end - TOL && bars.length < 20000) {
    while (m + 1 < list.length && list[m + 1].tick <= t + LATE) m++
    const full = Math.round((list[m].beats * 4 * Q) / list[m].beatType)
    let len = oddAt.get(t) || (!bars.length && pickup ? pickup : full)
    const next = list[m + 1]
    if (next && t + len > next.tick + LATE) len = next.tick - t     // a new time signature starts its own bar
    bars.push({ at: t, len, beats: list[m].beats, beatType: list[m].beatType, full })
    t += len
  }
  return bars
}

const tidy = (t, d) => { if (!d) return t; for (const s of [96, 48, 32]) if (near0(t, s, 3)) return Math.round(t / s) * s; return t }
// Some exporters cut every triplet down to whole ticks, so one hand slowly runs ahead of the bar lines.
// list: [[tick, ticks early (minus) or late], ...] for one hand, in the file's own ticks.
function driftAt(list, tick) {
  let d = 0
  for (const [t, x] of list || []) { if (t > tick + TOL) break; d = x }
  return d
}

// ---------------------------------------------------------------- rhythm
const written = (d) => TYPES.has(d)
// may a note of length d start at offset o inside a span without hiding the beat?
function sits(o, d) {
  const [, dots] = TYPES.get(d)
  const base = dots === 1 ? d / 1.5 : dots === 2 ? d / 1.75 : d
  return o % (base / 2) === 0
}
// Split o..o+d into written lengths at the strongest points inside it.
function plainPieces(o, d, out = []) {
  if (d <= 0) return out
  if (written(d) && sits(o, d)) { out.push([o, d]); return out }
  // cut where the largest power of two divides
  let best = 0, bestP = 0
  for (let p = 1536; p >= 12; p /= 2) {
    const c = Math.ceil((o + 1) / p) * p
    if (c < o + d) { best = c; bestP = p; break }
  }
  if (!bestP) return null
  if (!plainPieces(o, best - o, out)) return null
  return plainPieces(best, o + d - best, out)
}
// whole ticks: note k of a tuplet lies at k * grid, or a little early when every length before it was cut down
const tupletAt = (x, k, grid) => { const tol = Math.min(TOL + 0.1, grid / 6); return x <= k * grid + tol && x >= k * Math.floor(grid) - tol && k * grid - x < grid / 3 }
const near = (x, step) => { const r = Math.round(x / step) * step; return Math.abs(x - r) <= TOL ? r : null }

// The cheapest way to write the segments that fall in from..from+len. cuts: sorted offsets inside the span where a note
// starts or ends. Returns { cost, pieces: [{ at, dur, type, dots, tup? }] } with real ticks, or null when nothing fits.
function writeSpan(from, len, cuts, dotted, depth) {
  const inside = cuts.filter((c) => c > from + TOL && c < from + len - TOL)
  let best = null
  const take = (r) => { if (r && (!best || r.cost < best.cost - 1e-9)) best = r }
  // plain values
  const snapped = inside.map((c) => near(c - from, 12))
  if (snapped.every((c) => c != null)) {
    const edges = [0, ...new Set(snapped), len]
    const pieces = []
    let ok = true, cost = 0
    for (let i = 0; i + 1 < edges.length && ok; i++) {
      const p = plainPieces(edges[i], edges[i + 1] - edges[i])
      if (!p) { ok = false; break }
      p.forEach(([o, d]) => { const [type, dots] = TYPES.get(d); pieces.push({ at: from + o, dur: d, type, dots }); cost += 1 + (d <= 12 ? 1 : 0) })
    }
    if (ok) take({ cost, pieces })
  }
  if (inside.length && len <= 1536) {
    for (const [n, m] of dotted ? TUPLETS_DOTTED : TUPLETS) {
      if (n > inside.length * 4 + 4) break
      const unit = len / n                      // real ticks of one tuplet note
      const face = len / m                      // its written length
      if (!written(face)) continue
      let done = null
      for (const sub of [1, 2, 4]) {
        const grid = unit / sub
        if (grid < 6) break
        const at = inside.map((c) => { const k = Math.round((c - from) / grid - 0.1); return tupletAt(c - from, k, grid) ? k : null })
        if (at.some((k) => k == null)) continue
        const edges = [0, ...new Set(at), n * sub]
        const pieces = []
        let ok = true, cost = 0
        for (let i = 0; i + 1 < edges.length && ok; i++) {
          // written ticks inside the bracket
          const w = (face / sub)
          let a = edges[i] * w, left = (edges[i + 1] - edges[i]) * w
          while (left > 0) {
            let d = left
            while (d > 0 && !written(d)) d -= w
            if (d <= 0 || !Number.isInteger(d)) { ok = false; break }
            const [type, dots] = TYPES.get(d)
            pieces.push({ o: a, w: d, type, dots }); cost++
            a += d; left -= d
          }
        }
        if (!ok) continue
        const scale = m / n
        // two runs of their own (twelve notes, then nine) are not one group of dotted notes
        if (n > 15 && pieces.filter((p) => p.dots).length > 5) cost++
        done = { cost: cost + 0.7 + (n > 7 ? 0.3 : 0) + n * 0.001, pieces: pieces.map((p, i) => ({
          at: Math.round(from + p.o * scale), dur: 0, type: p.type, dots: p.dots, tup: { n, m, face, id: from + ':' + n, first: i === 0, last: i === pieces.length - 1 } })) }
        done.pieces.forEach((p, i) => { p.dur = (done.pieces[i + 1] ? done.pieces[i + 1].at : from + len) - p.at })
        break
      }
      take(done)
    }
  }
  if (depth > 0 && inside.length) {
    const k = dotted ? 3 : 2, part = len / k
    if (Number.isInteger(part) && part >= 48) {
      let cost = 0.01, pieces = [], ok = true
      for (let i = 0; i < k && ok; i++) {
        const r = writeSpan(from + i * part, part, cuts, false, depth - 1)
        if (!r) ok = false
        else { cost += r.cost; pieces = pieces.concat(r.pieces) }
      }
      if (ok) take({ cost, pieces })
    }
  }
  return best
}

// A whole bar: the cheapest run of spans, each one or more beats long. `fail` marks beats that needed rounding.
function writeBar(bar, cuts) {
  const compound = bar.beatType >= 8 && bar.beats % 3 === 0 && bar.beats >= 3
  const beat = compound ? (3 * 4 * Q) / bar.beatType : (4 * Q) / bar.beatType
  // a pickup counts its beats back from the bar line
  const marks = [0]
  let first = bar.len % beat
  if (first > TOL) marks.push(first)
  for (let t = (first > TOL ? first : 0) + beat; t <= bar.len + TOL; t += beat) marks.push(Math.min(bar.len, t))
  if (marks[marks.length - 1] < bar.len) marks.push(bar.len)
  const n = marks.length - 1
  const at = new Array(n + 1).fill(null)
  at[0] = { cost: 0, prev: -1, pieces: [] }
  for (let j = 1; j <= n; j++) {
    for (let i = Math.max(0, j - 8); i < j; i++) {
      if (!at[i]) continue
      const len = marks[j] - marks[i]
      const beats = j - i
      if (compound ? !(beats === 1 || beats === 2 || beats === 4 || (beats === 3 && n === 3)) : !(beats === 1 || (beats === 2 && (marks[i] % (2 * beat) === 0 || n === 3 || bar.len > bar.full)) || (beats === 3 && n === 3) || (beats === 4 && marks[i] % (4 * beat) === 0))) continue
      if (!compound && beats === 3 && cuts.length > 2) continue
      const dottedSpan = compound ? Math.abs(len / 1.5 - near(len / 1.5, 12)) < 0.01 && beats !== 3 : false
      let r = writeSpan(marks[i], len, cuts, dottedSpan, 4)
      if (!r && beats === 1) r = roundSpan(marks[i], len, cuts)
      if (!r) continue
      const cost = at[i].cost + r.cost + beats * 0.0001
      if (!at[j] || cost < at[j].cost - 1e-9) at[j] = { cost, prev: i, pieces: r.pieces, rounded: r.rounded }
    }
  }
  if (!at[n]) return null
  const out = []
  for (let j = n; j > 0; j = at[j].prev) out.unshift(...at[j].pieces.map((p) => ({ ...p, beat: at[j].prev, rounded: !!at[j].rounded })))
  return out
}
// Nothing on any grid: write it on the nearest 128ths, and say so.
function roundSpan(from, len, cuts) {
  const edges = [0]
  for (const c of cuts) if (c > from + TOL && c < from + len - TOL) { const r = Math.round((c - from) / 12) * 12; if (r > edges[edges.length - 1] && r < len) edges.push(r) }
  edges.push(len)
  const pieces = []
  for (let i = 0; i + 1 < edges.length; i++) {
    const p = plainPieces(edges[i], edges[i + 1] - edges[i])
    if (!p) return null
    p.forEach(([o, d]) => { const [type, dots] = TYPES.get(d); pieces.push({ at: from + o, dur: d, type, dots }) })
  }
  return { cost: pieces.length + 50, pieces, rounded: true }
}

// ---------------------------------------------------------------- notes on the page
// Very short notes just before a beat's note are its grace notes; the rest are chords with a start and an end.
const near0 = (t, step, tol = 1) => { const r = ((t % step) + step) % step; return Math.min(r, step - r) <= tol }
// Beats count from the bar line, not from the start of the piece: after a pickup of a 32nd the two are never the same again.
function gridOf(bars) {
  const start = (t) => {
    let lo = 0, hi = bars.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (bars[mid].at <= t + TOL) lo = mid + 1; else hi = mid }
    return bars[Math.max(0, lo - 1)].at
  }
  return { in: (t) => t - start(t), up: (t, step) => { const s = start(t); return s + Math.ceil((t - s) / step) * step } }
}
// Five or more notes at even steps are a figure (nine in the time of eight, thirteen in the time of twelve), whatever grid they miss:
// never grace notes. A run can go from one hand to the other: then every note of it belongs to one hand only.
function evenRuns(staves) {
  const hands = new Map()
  staves.forEach((notes, s) => { for (const n of notes) hands.set(n.at, (hands.get(n.at) || 0) | (1 << s)) })
  const starts = [...hands.keys()].sort((a, b) => a - b), out = new Set()
  for (let i = 0; i + 1 < starts.length;) {
    const step = starts[i + 1] - starts[i]
    let j = i, hand = 0
    // the hands are cut down to whole ticks apart from each other, so a step from one to the other can be two ticks out
    while (j < starts.length && hands.get(starts[j]) !== 3 && (j < i + 2 || Math.abs(starts[j] - starts[j - 1] - step) <= (hands.get(starts[j]) === hands.get(starts[j - 1]) ? 1.4 : 2.4))) hand |= hands.get(starts[j++])
    if (j - i >= 5 && hand === 3) for (let k = i; k < j; k++) out.add(starts[k])
    i = Math.max(i + 1, j - 1)
  }
  return out
}
// how long one grace note is played, by its written size
const GRACE_IN_TRIPLET = 128 / 9             // one inside a triplet is played two thirds as long
const GRACE_STEPS = [128 / 3, 64 / 3, 32 / 3, 16 / 3, GRACE_IN_TRIPLET]
// grid: the page's own beats, see gridOf. runs: starts that belong to a run of even notes across both hands, see evenRuns.
function splitGraces(notes, grid, runs) {
  const onGrid = (t, step, tol = 1) => near0(grid.in(t), step, tol)
  const gridded = (t) => onGrid(t, 12) || onGrid(t, 16)
  const clean = (t) => onGrid(t, 48, TOL) || onGrid(t, 32, TOL)
  const starts = [...new Set(notes.map((n) => n.at))].sort((a, b) => a - b)
  const by = new Map(starts.map((s) => [s, []]))
  for (const n of notes) by.get(n.at).push(n)
  // a written 64th on the bar's own grid is a note: no grace is ever played that long (see GRACE_STEPS)
  const written64 = (s) => near0(grid.in(s), 24, 0) && by.get(s).every((n) => n.end - n.at === 24)
  const short = (s) => !written64(s) && by.get(s).every((n) => n.end - n.at <= 50)
  const isGrace = new Map()           // start -> the start of its main note
  // rolled into the next note and still held when it comes
  const heldOver = (j) => j + 1 < starts.length && starts[j + 1] - starts[j] < 20 && !clean(starts[j]) && by.get(starts[j]).every((n) => n.end > starts[j + 1] + 5)
  const first = starts.find((s) => s >= -TOL)
  if (starts[0] < -TOL && first != null) {
    // music before the first beat can only be graces: all short notes up to the first long one that sits on the grid
    const to = starts.find((s) => s >= -TOL && clean(s) && !short(s)) ?? first
    for (const s of starts) { if (s >= to) break; isGrace.set(s, to) }
  }
  // Even runs within this hand, five notes or more: figure. The ones that fill a beat from its start (a quintuplet, say) and those over
  // both hands (see evenRuns) are written notes even where their steps are as long as a grace: real.
  const figure = new Set(runs), real = new Set(runs)
  for (let i = 0; i + 1 < starts.length;) {
    const step = starts[i + 1] - starts[i]
    let j = i + 1
    while (j + 1 < starts.length && Math.abs(starts[j + 1] - starts[j] - step) <= 1.4) j++
    if (j - i >= 4) for (let k = i; k <= j; k++) figure.add(starts[k])
    if (j - i >= 5 && onGrid(starts[i], 96, 4)) for (let k = i; k < j; k++) real.add(starts[k])
    i = j
  }
  for (let j = starts.length - 1; j > 0; j--) {               // from the end: the last grace of a run may itself sit on a fine grid
    const to = starts[j]
    if (!clean(to) || isGrace.has(to)) continue
    // walk back from the main note over equal steps of a grace note's length, each held up to the next
    for (const step of GRACE_STEPS) {
      if (short(to) && Math.abs(starts[j + 1] - to - step) <= 1.4) continue        // the run goes on past this note: a figure, not graces
      let i = j
      while (i > 0 && j - i < 13 && short(starts[i - 1]) && !real.has(starts[i - 1]) && Math.abs(starts[i] - starts[i - 1] - step) <= (i === j && step !== GRACE_IN_TRIPLET ? 4 : 1.4) && !isGrace.has(starts[i - 1])) i--
      // a run that begins on a beat is a fast figure of its own (nine in the time of eight, say)
      if (i === j || j - i > 12 || (j - i > 1 && onGrid(starts[i], 96, 4))) continue
      for (let k = i; k < j; k++) isGrace.set(starts[k], to)
      break
    }
  }
  // graces of other lengths: off every grid, right before a note that is on one
  for (let i = 0; i < starts.length; i++) {
    let j = i
    while (j < starts.length && !isGrace.has(starts[j]) && !figure.has(starts[j]) && short(starts[j]) && j - i < 12 && (!gridded(starts[j]) || heldOver(j))) j++
    const to = starts[j]
    if (j > i && to != null && !isGrace.has(to) && gridded(to) && to - starts[j - 1] <= GRACE_MAX) for (let k = i; k < j; k++) isGrace.set(starts[k], to)
    if (j > i) i = j - 1
  }
  const main = [], graces = []        // graces: { to, notes }
  for (const s of starts) { if (isGrace.has(s)) graces.push({ to: isGrace.get(s), notes: by.get(s) }); else main.push(...by.get(s)) }
  // the last notes of a rolled chord, a hair before the beat they are held over: written on it
  for (const n of main) {
    const on = grid.up(n.at, 96)
    if (on - n.at < 14 && on - n.at > TOL && n.end > on && !figure.has(n.at)) n.at = on
  }
  // graces take their time from the note before them, here or in the other hand, and some notes are let go a little early: a note is
  // written up to the beat it was meant to reach
  const mains = [...new Set(main.map((n) => n.at))]
  for (const n of main) {
    if (clean(n.end)) continue
    let lo = 0, hi = mains.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (mains[mid] < n.end - TOL) lo = mid + 1; else hi = mid }
    const next = mains[lo]
    if (next != null && next <= n.end + TOL) continue           // the next note takes over right there: a real length
    const up = [192, 96, 48].map((step) => grid.up(n.end, step)).find((x) => x - n.end <= (near0(grid.in(x), 96, 0) ? 110 : 48)) ?? n.end
    n.end = next != null && next < up ? next : up
  }
  return { main, graces }
}

// chords into voices: the top line first, a voice is free once its last chord has ended
function toVoices(notes, crowded) {
  const chords = new Map()
  for (const n of notes) {
    const key = n.at + ':' + n.end
    const c = chords.get(key)
    if (c) { if (!c.pitches.includes(n.pitch)) c.pitches.push(n.pitch); c.notes.push(n) } else chords.set(key, { at: n.at, end: n.end, pitches: [n.pitch], notes: [n] })
  }
  const list = [...chords.values()].sort((a, b) => a.at - b.at || Math.max(...b.pitches) - Math.max(...a.pitches))
  const voices = []
  let cut = 0
  for (const c of list) {
    c.pitches.sort((a, b) => a - b)
    let v = voices.find((x) => x.end <= c.at + 3)
    if (!v) {
      if (voices.length < MAX_VOICES) voices.push(v = { end: 0, chords: [] })
      else { v = voices.reduce((a, b) => (a.end < b.end ? a : b)); cut++ }
    }
    const last = v.chords[v.chords.length - 1]
    if (last && last.end > c.at) { if (last.at >= c.at) for (const n of last.notes) crowded.add(n.src); last.end = c.at }
    v.chords.push(c)
    v.end = c.end
  }
  return { voices, cut }
}

// ---------------------------------------------------------------- spelling
const lofPc = (l) => (((l * 7) % 12) + 12) % 12        // line of fifths: C = 0, G = 1, F = -1
function fifthsName(l) {
  const step = 'CGDAEBF'[((l % 7) + 7) % 7]
  return { step, alter: Math.floor((l + 1) / 7) }
}
// next: the closest later pitch a semitone away (+1 up, -1 down, 0 none)
export function spell(pitch, fifths, minor, next = 0) {
  const pc = ((pitch % 12) + 12) % 12
  let l = null
  for (let k = fifths - 1; k <= fifths + 5; k++) if (lofPc(k) === pc) l = k
  if (l == null) {
    let hi = null, lo = null                              // raised or lowered
    for (let k = fifths + 6; k <= fifths + 10; k++) if (lofPc(k) === pc) hi = k
    for (let k = fifths - 2; k >= fifths - 6; k--) if (lofPc(k) === pc) lo = k
    const usual = minor ? fifths + 8 : fifths + 7         // the sharpest note that is common in this key
    const useHi = hi != null && (lo == null || (next > 0 ? hi <= fifths + 10 : next < 0 ? hi <= fifths + 6 : hi <= usual))
    l = useHi ? hi : lo
  }
  let { step, alter } = fifthsName(l)
  if (Math.abs(alter) > 2) { const i = STEP_PC.findIndex((p) => Math.abs(p - pc) <= 1); step = STEP_NAME[i]; alter = pc - STEP_PC[i] }
  const octave = Math.round((pitch - alter - STEP_PC[STEP_NAME.indexOf(step)]) / 12) - 1
  return { step, alter, octave }
}

// ---------------------------------------------------------------- MusicXML
const FLAGS = { eighth: 1, '16th': 2, '32nd': 3, '64th': 4, '128th': 5 }
const pitchXml = (s) => `<pitch><step>${s.step}</step>${s.alter ? `<alter>${s.alter}</alter>` : ''}<octave>${s.octave}</octave></pitch>`

// What parseMidi(buffer, { ticks: true }) read, put on the page's own grid. null when the file has no tick grid (SMPTE).
function readTicks(T, opts) {
  if (!T || !(T.division > 0) || !T.notes.length) return null
  const k = Q / T.division
  const lead = opts.lead || 0                             // the file starts this many ticks before the first beat (opening grace notes)
  const raw = (t) => Math.round(t * k)
  const drifts = opts.drift || {}
  const staves = [[], []]
  let end = 0
  for (const n of T.notes) {
    const left = n.hand === 'left', d = driftAt(drifts[left ? 'left' : 'right'], raw(n.tick))
    const at = tidy(raw(n.tick) - lead - d, d), stop = Math.max(at + 1, tidy(raw(n.tickEnd) - lead - d, d))
    staves[left ? 1 : 0].push({ pitch: n.pitch, at, end: stop, beat: raw(n.tick) / Q, endBeat: raw(n.tickEnd) / Q })
    if (stop > end) end = stop
  }
  const meters = T.meters.map((m) => ({ ...m, tick: raw(m.tick) }))
  const keys = T.keys.map((x) => ({ ...x, tick: raw(x.tick) }))
  return { staves, keys, bars: barLines(meters, end, opts), lead, raw }
}

// A score sheet.js can draw and follow, or null. The bars and tempo are worked out now; the page itself is written the first
// time somebody asks for it, because most songs are played without their sheet music. made: it was not in the file (importer.js never saves it).
export function midiScore(T, opts = {}) {
  const read = readTicks(T, opts)
  if (!read || !read.bars.length) return null
  const { bars, lead, raw } = read
  const tempo = []
  for (const x of T.tempos) {
    const row = { beat: raw(x.tick) / Q, bpm: x.bpm }
    if (tempo.length && row.beat <= tempo[tempo.length - 1].beat) tempo[tempo.length - 1] = { ...row, beat: tempo[tempo.length - 1].beat }; else tempo.push(row)
  }
  if (!tempo.length || tempo[0].beat > 0) tempo.unshift({ beat: 0, bpm: 120 })
  let page = null
  const written = () => (page ??= writePages(read))
  return {
    made: 'midi', order: bars.map((_, i) => i), starts: bars.map((x) => (x.at + lead) / Q), tempo,
    beats: bars.flatMap((b) => beatsOf(b).map((t) => (b.at + t + lead) / Q)), firstBar: firstBar(bars),
    get xml() { return written().xml },
    get heads() { return written().heads }
  }
}
const firstBar = (bars) => (bars[0].len < bars[0].full ? 0 : 1)        // a pickup is bar 0
// where the beats of a bar fall; a short bar counts back from its end
function beatsOf(bar) {
  const beat = (4 * Q * (bar.beatType >= 8 && bar.beats % 3 === 0 && bar.beats > 3 ? 3 : 1)) / bar.beatType
  const out = [0], first = bar.len % beat
  for (let t = first > TOL ? first : beat; t < bar.len - TOL; t += beat) out.push(t)
  return out
}
// The page and how well it went: stats.rounded counts bars that fitted no written rhythm exactly (for the tests).
export function writeScore(T, opts = {}) { const read = readTicks(T, opts); return read && writePages(read) }

// Every note of the file gets a notehead. A first try may leave some out: notes closer together than the smallest written value, or a
// fifth voice. Those are then written as small notes before the next one, or into the chord they came with, and the page is
// written again.
function writePages(read) {
  const place = new Map(), tries = new Map()             // note -> 'small' or 'chord'
  let page
  for (let i = 0; i < 12; i++) {
    page = writeOnce(read, place)
    if (!page.lost.length) break
    for (const n of page.tight) if (!place.has(n)) place.set(n, 'small')
    for (const n of page.lost) {
      tries.set(n, (tries.get(n) || 0) + 1)                    // a small note is lost again when the note it leads to was
      place.set(n, tries.get(n) > 6 || page.crowded.has(n) ? 'chord' : 'small')
    }
  }
  return page
}
// Notes that were given another place: small ones go before the next full note, chord ones join the note before (or after) them.
function moveNotes(main, graces, place) {
  if (!place.size) return main
  const stay = main.filter((n) => !place.has(n.src))
  const starts = [...new Set(stay.map((n) => n.at))].sort((a, b) => a - b)
  const join = (n) => {
    const at = starts.findLast((s) => s <= n.at + TOL) ?? starts[0]
    const host = stay.find((x) => x.at === at)
    if (host) stay.push({ ...n, at, end: host.end })
  }
  const small = new Map()
  for (const n of main) {
    const how = place.get(n.src)
    if (!how) continue
    const to = starts.find((s) => s > n.at + TOL)
    if (how === 'chord' || to == null || to - n.at > 2 * Q) { join(n); continue }
    if (!small.has(n.src.at)) small.set(n.src.at, { from: n.at, to, notes: [] })
    small.get(n.src.at).notes.push(n)
    for (const m of stay) if (m.at < n.at - TOL && m.end >= n.at - TOL && m.end < to) m.end = to      // the note before lasts up to the next full one
  }
  graces.push(...[...small.values()].map(({ to, notes }) => ({ to, notes })))
  for (let i = graces.length - 1; i >= 0; i--) {
    const g = graces[i]
    if (g.notes.some((n) => place.get(n.src) === 'chord')) { graces.splice(i, 1); g.notes.forEach((n) => join({ ...n, at: g.to })); continue }
    if (!starts.some((s) => Math.abs(s - g.to) <= TOL)) g.to = starts.find((s) => s > g.to) ?? g.to       // its note has become a small one itself
  }
  graces.sort((a, b) => a.to - b.to || a.notes[0].src.at - b.notes[0].src.at)
  return stay
}

function writeOnce({ staves, keys, bars }, place) {
  const stats = { graces: 0, cutVoices: 0, rounded: 0, bars: bars.length }
  const heads = []                    // each attack on the page: { bar, at (ticks into it), staff, pitch, grace, notes }
  const crowded = new Set(), tight = new Set()

  const grid = gridOf(bars), runs = evenRuns(staves)
  const parts = staves.map((notes) => {
    const all = notes.map((n) => ({ ...n, src: n })).sort((a, b) => a.at - b.at || a.pitch - b.pitch)
    const { main: found, graces } = splitGraces(all, grid, runs)
    const main = moveNotes(found, graces, place)
    stats.graces += graces.length
    const { voices, cut } = toVoices(main, crowded)
    stats.cutVoices += cut
    // which way each pitch moves next, for spelling a note outside the key
    const hint = new Map()
    for (let i = 0; i < all.length; i++) {
      let h = 0
      for (let j = i + 1; j < all.length && j < i + 12 && !h; j++) {
        if (all[j].at <= all[i].at) continue
        const d = all[j].pitch - all[i].pitch
        if (d === 1 || d === -1) h = d
      }
      hint.set(all[i].at + ':' + all[i].pitch, h)
    }
    return { voices, graces, hint }
  })
  const keyAt = (t) => { let c = { fifths: 0, minor: false }; for (const x of keys) if (x.tick <= t + LATE) c = x; return c }

  const xml = []
  let lastKey = null, lastMeter = '', lastClef = [null, null]
  bars.forEach((bar, b) => {
    const to = bar.at + bar.len
    const key = keyAt(bar.at)
    const attrs = []
    if (!b) attrs.push(`<divisions>${Q}</divisions>`)
    if (key.fifths !== lastKey) { attrs.push(`<key><fifths>${key.fifths}</fifths></key>`); lastKey = key.fifths }
    const meter = bar.beats + '/' + bar.beatType
    if (meter !== lastMeter) { attrs.push(`<time><beats>${bar.beats}</beats><beat-type>${bar.beatType}</beat-type></time>`); lastMeter = meter }
    if (!b) attrs.push('<staves>2</staves>')
    parts.forEach((part, s) => {
      const c = clefFor(part, bar.at, to, s, lastClef[s])
      if (c !== lastClef[s]) { attrs.push(`<clef number="${s + 1}"><sign>${c}</sign><line>${c === 'G' ? 2 : 4}</line></clef>`); lastClef[s] = c }
    })
    const body = []
    let written = 0
    const back = () => { if (written) body.push(`<backup><duration>${bar.len}</duration></backup>`); written++ }
    parts.forEach((part, s) => {
      const used = part.voices.map((v, i) => ({ i, list: slice(v.chords, bar.at, to) })).filter((v) => v.list.length)
      if (!used.length) {
        back()
        body.push(`<note><rest measure="yes"/><duration>${bar.len}</duration><voice>${s * 4 + 1}</voice><staff>${s + 1}</staff></note>`)
        return
      }
      // the voices from the top down, as they lie in this bar
      const graceLeft = part.graces.filter((g) => g.to >= bar.at - TOL && g.to < to - TOL)
      for (const v of used) {
        back()
        const attack = (at, pitch, grace, notes) => heads.push({ bar: b, at, staff: s, pitch, grace, notes: notes.map((n) => n.src) })
        const cuts = [...new Set(v.list.flatMap((c) => [c.at - bar.at, c.end - bar.at]))].filter((x) => x > 0 && x < bar.len).sort((a, x) => a - x)
        const pieces = writeBar(bar, cuts)
        if (!pieces) { stats.rounded++; body.push(`<forward><duration>${bar.len}</duration></forward>`); continue }
        if (pieces.some((p) => p.rounded)) {
          stats.rounded++
          // too quick for any written value: small notes, as an editor would print them
          for (const p of pieces) if (p.rounded) for (const c of v.list) if (c.starts && c.at - bar.at >= p.at - TOL && c.at - bar.at < p.at + p.dur) for (const n of c.notes) if (n.src.end - n.src.at < 20) tight.add(n.src)
        }
        // the chord a piece belongs to: in a quick run its neighbours are within the same tolerance, so the one that sounds through most of it
        const covers = (p, c) => Math.min(c.end - bar.at, p.at + p.dur) - Math.max(c.at - bar.at, p.at)
        const row = pieces.map((p) => {
          const near = v.list.filter((c) => c.at - bar.at <= p.at + TOL + 1 + (p.rounded ? 6 : p.tup ? 8 : 0) && c.end - bar.at >= p.at + p.dur - TOL - 1 - (p.rounded || p.tup ? 12 : 0))
          return { ...p, chord: near.find((c) => covers(p, c) >= p.dur / 2) || near[0] || null }
        })
        // In a bar longer than its time signature long rests are written as quarters: OSMD takes some of them for a rest that fills
        // the bar, and draws what follows too early.
        if (bar.len > bar.full) row.splice(0, row.length, ...row.flatMap((p) => {
          const parts = p.chord || p.tup ? 1 : { breve: 8, whole: 4, half: 2 }[p.type] || 1
          return parts === 1 ? [p] : Array.from({ length: parts }, (_, i) => ({ ...p, at: p.at + (i * p.dur) / parts, dur: p.dur / parts, type: 'quarter' }))
        }))
        beams(row, bar, b === 0 && bar.len < bar.full ? bar.full - bar.len : 0)
        row.forEach((p, i) => {
          const c = p.chord, voice = s * 4 + v.i + 1
          if (c && (i === 0 || row[i - 1].chord !== c) && c.starts) {
            for (const g of graceLeft.filter((x) => !x.done && Math.abs(x.to - c.at) <= TOL)) {
              g.done = true
              for (const n of g.notes) attack(p.at, n.pitch, true, [n])
              g.notes.forEach((n, j) => body.push(`<note><grace slash="yes"/>${j ? '<chord/>' : ''}${pitchXml(spell(n.pitch, key.fifths, key.minor, part.hint.get(n.at + ':' + n.pitch)))}<voice>${voice}</voice><type>eighth</type><staff>${s + 1}</staff></note>`))
            }
          }
          const tail = `<duration>${p.dur}</duration><voice>${voice}</voice><type>${p.type}</type>${'<dot/>'.repeat(p.dots)}`
          const tm = p.tup ? `<time-modification><actual-notes>${p.tup.n}</actual-notes><normal-notes>${p.tup.m}</normal-notes></time-modification>` : ''
          const bracket = p.tup ? (p.tup.first ? '<tuplet type="start" bracket="no"/>' : '') + (p.tup.last ? '<tuplet type="stop"/>' : '') : ''
          if (!c) {
            const covered = used.some((o) => o !== v && o.list.some((x) => x.at - bar.at < p.at + p.dur - TOL && x.end - bar.at > p.at + TOL)) || v !== used[0]
            body.push(`<note${covered ? ' print-object="no"' : ''}><rest/>${tail}${tm}<staff>${s + 1}</staff>${bracket ? `<notations>${bracket}</notations>` : ''}</note>`)
            return
          }
          const stop = !(c.starts && (i === 0 || row[i - 1].chord !== c)), start = !(c.ends && (i === row.length - 1 || row[i + 1].chord !== c))
          if (!stop) for (const pitch of c.pitches) attack(p.at, pitch, false, c.notes.filter((n) => n.pitch === pitch))
          c.pitches.forEach((pitch, j) => {
            const ties = (stop ? '<tie type="stop"/>' : '') + (start ? '<tie type="start"/>' : '')
            const nots = (stop ? '<tied type="stop"/>' : '') + (start ? '<tied type="start"/>' : '') + (j ? '' : bracket)
            body.push(`<note>${j ? '<chord/>' : ''}${pitchXml(spell(pitch, key.fifths, key.minor, part.hint.get(c.from + ':' + pitch)))}<duration>${p.dur}</duration>${ties}<voice>${voice}</voice><type>${p.type}</type>${'<dot/>'.repeat(p.dots)}${tm}<staff>${s + 1}</staff>${p.beam ? `<beam number="1">${p.beam}</beam>` : ''}${nots ? `<notations>${nots}</notations>` : ''}</note>`)
          })
        })
      }
    })
    const implicit = bar.len !== bar.full ? ' implicit="yes"' : ''
    xml.push(`<measure number="${b + firstBar(bars)}"${implicit}>${attrs.length ? `<attributes>${attrs.join('')}</attributes>` : ''}${body.join('')}</measure>`)
  })
  const done = new Set(heads.flatMap((x) => x.notes))
  return {
    heads, crowded, tight, lost: staves.flat().filter((n) => !done.has(n)),
    xml: '<?xml version="1.0" encoding="UTF-8"?>\n<score-partwise version="3.1"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1">' + xml.join('\n') + '</part></score-partwise>',
    stats
  }
}

// the part of a voice inside one bar: chords clipped to it, knowing whether they start and end there
function slice(chords, from, to) {
  const out = []
  for (const c of chords) {
    if (c.end <= from + TOL || c.at >= to - TOL) continue
    out.push({ at: Math.max(from, c.at), end: Math.min(to, c.end), from: c.at, pitches: c.pitches, notes: c.notes, starts: c.at >= from - TOL, ends: c.end <= to + TOL })
  }
  return out
}
// One beam per beat over the notes with flags; plain eighths run on over two beats of a 4/4 bar and over a whole 2/4 or 3/4 bar.
// A tuplet is never cut. shift: how much of the bar is missing before its first note (a pickup).
function beams(row, bar, shift) {
  const compound = bar.beatType >= 8 && bar.beats % 3 === 0
  const beat = compound ? (6 * Q) / (bar.beatType / 2) : Math.min(Q, (4 * Q) / bar.beatType)
  const wide = compound ? beat : bar.beatType === 4 && bar.beats % 2 && bar.beats < 5 ? bar.full : bar.beatType === 8 ? bar.full : 2 * Q
  const groups = []
  let cur = null, tup = null
  for (const p of row) {
    if (!p.chord || !FLAGS[p.type]) { cur = null; tup = p.tup ? p.tup.id : null; continue }
    const at = p.at + shift, inTuplet = p.tup && tup === p.tup.id
    const eighth = p.type === 'eighth' && !p.dots && !p.tup
    const joins = cur && (inTuplet || (Math.floor((at + 1) / beat) === cur.beat && !p.tup === !cur.tup) ||
      (eighth && cur.eighths && Math.floor((at + 1) / wide) === cur.wide))
    if (joins) { cur.list.push(p); cur.eighths &&= eighth } else groups.push(cur = { beat: Math.floor((at + 1) / beat), wide: Math.floor((at + 1) / wide), list: [p], eighths: eighth, tup: !!p.tup })
    tup = p.tup ? p.tup.id : null
  }
  for (const g of groups) if (g.list.length > 1) g.list.forEach((p, i) => { p.beam = i === 0 ? 'begin' : i === g.list.length - 1 ? 'end' : 'continue' })
}
// treble or bass clef for one staff in one bar; it changes only when the notes clearly live in the other one
function clefFor(part, from, to, s, was) {
  let sum = 0, n = 0
  for (const v of part.voices) for (const c of v.chords) {
    if (c.end <= from || c.at >= to) continue
    for (const p of c.pitches) { sum += p; n++ }
  }
  const usual = s ? 'F' : 'G'
  if (!n) return was || usual
  const avg = sum / n
  const now = was || usual
  if (now === 'G' && avg < 53) return 'F'
  if (now === 'F' && avg > 67) return 'G'
  if (now !== usual && (usual === 'G' ? avg > 57 : avg < 63)) return usual
  return now
}
