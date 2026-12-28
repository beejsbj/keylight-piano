// The sums behind the Loop & speed panel (loop-panel.js): speed steps, loop edges and the beats they move by. No page, no player.

// ---------- speed ----------
export const RATE_MIN = 0.25, RATE_MAX = 1.5, RATE_STEP = 0.05
export const RECORDING_RATE_MIN = 0.5     // browsers fall silent when a recording plays slower than half speed
const round = (v, digits) => Number(v.toFixed(digits))

export const rateFloor = (hasRecording) => (hasRecording ? RECORDING_RATE_MIN : RATE_MIN)
export function clampRate(rate, hasRecording = false) {
  const r = Number(rate)
  if (!Number.isFinite(r) || r <= 0) return 1
  return round(Math.max(rateFloor(hasRecording), Math.min(RATE_MAX, r)), 2)
}
// One step up or down, landing on whole steps: 0.62 goes to 0.65 or 0.6, never to 0.67.
export function stepRate(rate, dir, hasRecording = false) {
  const at = clampRate(rate, hasRecording) / RATE_STEP
  const next = dir > 0 ? Math.floor(at + 1e-6) + 1 : Math.ceil(at - 1e-6) - 1
  return clampRate(next * RATE_STEP, hasRecording)
}
export const rateText = (rate) => Math.round(rate * 100) + '%'

// ---------- beats ----------
// Where bars and beats fall, in song seconds. exact: the song says where its bars are (a score), so edges can snap to them.
// Otherwise only the length of a beat is known, and it is no more than the tempo's guess.
// A note may start a hair before its bar line (bars and notes are rounded apart, and a player leads into a bar). The line then sits on
// that note. It is done here, once, so the results, the bars to tap, the strip and the loop all mean the same notes by "bar 5".
const LEAD_IN = 0.02
export function beatGrid(song) {
  const grid = plainGrid(song)
  if (!grid.exact || !song.notes?.length) return grid
  const starts = Float64Array.from(song.notes, (n) => n.start).sort()
  const settle = (t) => {
    let lo = 0, hi = starts.length
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (starts[mid] <= t - LEAD_IN) lo = mid + 1; else hi = mid }
    return lo < starts.length && starts[lo] < t ? starts[lo] : t
  }
  return { ...grid, bars: grid.bars.map(settle), beats: grid.beats.map(settle) }
}
function plainGrid(song) {
  const starts = [song?.bars, song?.sheetBars].find((list) => Array.isArray(list) && list.length > 1)     // sheetBars: a built-in MIDI piece's
  const ts = song?.timeSignature
  const tempo = song?.tempo > 0 ? song.tempo : 120
  if (!starts) return { exact: false, bars: [], beats: [], beat: 60 / tempo, bar: ((ts?.beats > 0 && ts?.beatType > 0 ? (ts.beats * 4) / ts.beatType : 4) * 60) / tempo }
  // a built-in MIDI piece knows every beat, whatever the time signature does (songs-mutopia.js)
  if (starts === song.sheetBars && Array.isArray(song.sheetBeats) && song.sheetBeats.length > 1) {
    const { sheetBeats: beats, sheetBars: bars } = song
    return { exact: true, bars, beats, first: song.sheetFirst ?? 1, beat: median(beats.slice(1).map((t, i) => t - beats[i])), bar: median(bars.slice(1).map((t, i) => t - bars[i])) }
  }
  const n = ts?.beats > 0 ? (ts.beatType >= 8 && ts.beats % 3 === 0 && ts.beats > 3 ? ts.beats / 3 : ts.beats) : 4
  const full = median(starts.slice(1).map((t, i) => t - starts[i]))
  const bars = [], beats = []
  starts.forEach((t, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : Math.max(t, song.duration || 0)
    if (!(end > t)) return
    bars.push(t)
    // a short bar (a pickup) has fewer beats of the usual length
    const count = Math.max(1, Math.min(n * 2, Math.round((end - t) / (full / n))))
    for (let b = 0; b < count; b++) beats.push(t + ((end - t) * b) / count)
  })
  return { exact: true, bars, beats, beat: full / n, bar: full }
}
function median(list) {
  const s = list.filter((x) => x > 0).sort((a, b) => a - b)
  return s.length ? s[s.length >> 1] : 2
}

// The point one beat (or bar) before or after `t`. A grid that is only a guess moves by its length instead of to a line.
export function stepTime(grid, t, dir, unit = 'beat') {
  const list = unit === 'bar' ? grid.bars : grid.beats
  if (!grid.exact || !list.length) return t + dir * (unit === 'bar' ? grid.bar : grid.beat)
  if (dir > 0) { const next = list.find((x) => x > t + 0.01); return next == null ? Infinity : next }
  for (let i = list.length - 1; i >= 0; i--) if (list[i] < t - 0.01) return list[i]
  return -Infinity
}
// The nearest beat within `reach` seconds, else `t` itself.
export function snapTime(grid, t, reach) {
  if (!grid.exact) return t
  let best = t, d = reach
  for (const list of [grid.bars, grid.beats]) for (const x of list) if (Math.abs(x - t) < d - (list === grid.beats ? reach * 0.25 : 0)) { best = x; d = Math.abs(x - t) }
  return best
}
// Which bar a moment is in, as the sheet music counts them (0: no bars to count, or the pickup before bar 1).
export function barNumber(grid, t) {
  if (!grid.exact) return 0
  let n = 0, hi = grid.bars.length
  while (n < hi) { const mid = (n + hi) >>> 1; if (grid.bars[mid] <= t + 0.02) n = mid + 1; else hi = mid }
  return Math.max(1, n) - 1 + (grid.first ?? 1)
}

// The bars of the part being played: [{ a, b, no }], no 0 for a pickup. Empty when the song does not say where its bars are.
// A bar line this close to either end of the part is the end itself, not a bar of its own.
export const NEAR = 0.06
export function barSpans(grid, range) {
  if (!grid?.exact || !(range.end > range.from)) return []
  const starts = grid.bars.filter((t, i) => t > range.from + NEAR && t < range.end - NEAR && !(i && t <= grid.bars[i - 1]))
  return [range.from, ...starts].map((a, i) => ({ a, b: starts[i] ?? range.end, no: barNumber(grid, i ? a : a + NEAR - 0.02) }))
}

// ---------- loop ----------
export const LOOP_MIN = 0.5               // song seconds: shorter than this is a stutter, not a phrase

// Move one end of a loop to `t`. The other end stays; if they would meet or cross it stops LOOP_MIN away.
// range: { from, end }, the part of the song being played. loop: { a, b } or null for none yet (then the other end is the range's).
export function moveEdge(loop, edge, t, range) {
  const { from, end } = range
  if (!(end - from > 0)) return null
  const least = Math.min(LOOP_MIN, end - from)
  const has = loop && loop.a != null && loop.b != null
  let a = has ? Math.max(from, loop.a) : from, b = has ? Math.min(end, loop.b) : end
  if (!(b > a)) { a = from; b = end }
  if (edge === 'a') a = Math.max(from, Math.min(t, b - least))
  else b = Math.min(end, Math.max(t, a + least))
  if (b - a < least - 1e-9) { if (edge === 'a') a = Math.max(from, b - least); else b = Math.min(end, a + least) }
  return { a, b }                         // exact: a rounded edge would cut off the note that starts on it
}
// A note may start a hair from the beat the loop's end snapped to (bars and notes are rounded apart). The edge goes to that note, so
// the first chord is always in the loop and the one after the last never is. An edge that is on a note already stays. (That may take up to 20 ms off LOOP_MIN.)
export function settleLoop(loop, notes, range) {
  if (!loop) return loop
  const near = (t) => { let best = Infinity; if (notes?.some((n) => Math.abs(n.start - t) < 1e-5)) return t; for (const n of notes || []) if (Math.abs(n.start - t) < 0.01 && n.start < best) best = n.start; return best === Infinity ? t : best }
  const a = loop.a <= range.from ? loop.a : Math.max(range.from, near(loop.a)), b = Math.min(range.end, loop.b >= range.end ? loop.b : near(loop.b))
  return b > a ? { a, b } : loop
}
// "Start here" / "End here": the other end is kept while it still makes sense, else it goes to that side's limit, so
// marking a new phrase never needs the old loop cleared first.
export function setEdgeHere(loop, edge, t, range) {
  const has = loop && loop.a != null && loop.b != null
  const keep = has && (edge === 'a' ? loop.b >= t + LOOP_MIN : loop.a <= t - LOOP_MIN)
  return moveEdge(keep ? loop : null, edge, t, range)
}

export function timeText(t) {
  const tenths = Math.round(Math.max(0, t) * 10)
  return Math.floor(tenths / 600) + ':' + String(Math.floor((tenths % 600) / 10)).padStart(2, '0') + '.' + (tenths % 10)
}
