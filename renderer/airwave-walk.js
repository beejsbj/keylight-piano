// "Walk the keys": an optional, experimental correction for a long key row. Pure logic with no
// DOM, timers or storage, so every decision can be replayed in tests.
//
// The player presses each white key once. Keylight fits a gentle curve to most of those
// readings, tests it on alternate keys it left out, then asks for 12 fresh notes it never
// fitted. The same 12 raw readings are scored through the current calibration, the two end
// keys alone and the new curve. Anything short of a clear win keeps the current calibration.
//
// Everything here measures POSITION along the key row. Whether the coach names the right
// finger is a separate question that attributeFingering answers with its own stricter rule.
import { makeCalibration, projectTip, rowValue, ROW_LIMITS } from './leap.js'
import { airwaveMaxOff, attributeFingering } from './coaching.js'

export const WALK = Object.freeze({
  minWhites: 20,          // a shorter span leaves too few keys to fit and check separately
  tries: 3,               // readings per key before it is skipped (walk) or the check gives up
  walks: 2,               // one walk and one repeat, both only for unsteady readings
  near: 0.4,              // "lined up": within this many white-key widths of the played key
  need: 10,               // of the 12 check notes
  settleFrom: 60, settleTo: 260, settleMax: 500, minFrames: 8, frameGap: 4, moveMm: 4, releaseMm: 8,
  depthMm: 50, heightMm: 40, hoverMm: 60, echoMs: 400
})

const median = (list) => {
  const s = [...list].sort((x, y) => x - y), n = s.length
  return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : NaN
}
const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length
const quantile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))]

// ---- which keys to play -----------------------------------------------------------------

// Low to high: the white keys between the two measured ends, and 12 check notes spread
// evenly over them, white and black in turn. The six white check notes are set aside here
// and never reach the fit. Null when the measured span is too short for both jobs.
export function walkPlan(calib, keys) {
  if (!calib?.a || !calib.b || !Array.isArray(keys) || keys.length < 2) return null
  const { a, b } = calib
  const span = keys.at(-1).cx - keys[0].cx, df = b.f - a.f
  if (!(span > 0) || !Number.isFinite(df) || df === 0) return null
  const all = keys.map((k) => {
    const u = ((k.cx - keys[0].cx) / span - a.f) / df
    const v = df > 0 ? u : 1 - u          // always low to high, whichever end was pressed first
    return { pitch: k.pitch, black: !!k.black, cx: k.cx, u, v, quarter: Math.max(0, Math.min(3, Math.floor(v * 4))) }
  }).filter((k) => k.v >= -1e-6 && k.v <= 1 + 1e-6)
  const whites = all.filter((k) => !k.black)
  if (whites.length < WALK.minWhites) return null
  const used = new Set(), slots = []
  for (let i = 0; i < 12; i++) {
    const centre = (i + 0.5) / 12, black = i % 2 === 1
    let best = null
    for (const k of all) {
      if (k.black !== black || used.has(k.pitch) || k.quarter !== Math.floor(i / 3)) continue
      if (!black && (k.v < 0.01 || k.v > 0.99)) continue     // the ends are already measured
      if (!best || Math.abs(k.v - centre) < Math.abs(best.v - centre)) best = k
    }
    if (!best) return null
    used.add(best.pitch)
    slots.push(best)
  }
  // Jump about the row, so the hand arrives from both sides as it does in a song.
  const guards = [0, 6, 3, 9, 1, 7, 4, 10, 2, 8, 5, 11].map((i) => slots[i])
  const len = Math.hypot(b.x - a.x, b.z - a.z)
  const pitchOfWhites = (whites.at(-1).cx - whites[0].cx) / (whites.length - 1)
  return { whites, fit: whites.filter((k) => !used.has(k.pitch)), guards, len,
    keyMm: len / Math.abs(df) * pitchOfWhites / span, perKey: span / pitchOfWhites, first: keys[0].cx, span }
}

// ---- readings -----------------------------------------------------------------------------

// Where a tip is against one key, through the two measured ends only. `s` is its place along
// the row (0 at a, 1 at b), `d` its sideways distance from the key centre in mm.
export function measure(base, key, point) {
  const { a, b } = base
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz)
  const px = point.x - a.x, pz = point.z - a.z
  const s = (px * dx + pz * dz) / (len * len)
  return { s, d: (s - key.u) * len, across: (px * dz - pz * dx) / len, dy: point.y - (a.y + key.u * (b.y - a.y)) }
}

// Collects distinct frames shortly after a press and answers with one steady reading, or with
// the reason there is none. Nothing here looks at how far the finger is from the key.
export function createCapture(at, lift) {
  const good = [], bad = {}
  let last = -Infinity, over = false, misses = 0
  return {
    at,
    get over() { return over },
    get enough() { return good.length >= WALK.minFrames },
    add(t, got) {
      // A stalled window can deliver a burst of old frames at once: count time, not messages.
      if (over || t < at + WALK.settleFrom || t - last < WALK.frameGap) return
      // A slow sensor may need longer than a fast one to deliver enough frames.
      if (t > at + (good.length < WALK.minFrames ? WALK.settleMax : WALK.settleTo)) { over = true; return }
      last = t
      if (!got.ok) { bad[got.reason] = (bad[got.reason] || 0) + 1; misses++; return }
      const p = got.point
      // The finger has left the key. Frames from before that still count.
      if (good.length >= 3 && lift * (p.y - median(good.slice(0, 3).map((q) => q.y))) > WALK.releaseMm) { over = true; return }
      good.push({ x: p.x, y: p.y, z: p.z })
    },
    result() {
      if (good.length < WALK.minFrames || misses * 3 > good.length) {
        const [why] = Object.entries(bad).sort((p, q) => q[1] - p[1])[0] || []
        return { ok: false, reason: misses * 3 > good.length && why ? why : 'short' }
      }
      for (const axis of ['x', 'z']) {
        const s = good.map((p) => p[axis]).sort((p, q) => p - q)
        if (quantile(s, 0.9) - quantile(s, 0.1) > WALK.moveMm) return { ok: false, reason: 'moving' }
      }
      return { ok: true, point: { x: median(good.map((p) => p.x)), y: median(good.map((p) => p.y)), z: median(good.map((p) => p.z)) } }
    }
  }
}

// A white-key reading must come from a finger resting on that key at the usual depth.
// The sideways limit only catches another finger or key; it is far wider than any real curve.
export function walkReading(base, key, point) {
  const m = measure(base, key, point)
  if (!Object.values(m).every(Number.isFinite)) return { ok: false, reason: 'short' }
  if (Math.abs(m.across) > WALK.depthMm) return { ok: false, reason: 'depth' }
  if (Math.abs(m.dy) > WALK.heightMm) return { ok: false, reason: 'height' }
  if (Math.abs(m.d) > ROW_LIMITS.offsetMm) return { ok: false, reason: 'far' }
  return { ok: true, reading: { pitch: key.pitch, u: key.u, quarter: key.quarter, ...m } }
}

// ---- the curve ----------------------------------------------------------------------------

function solve(A, b) {
  const n = b.length, M = A.map((row, i) => [...row, b[i]])
  for (let i = 0; i < n; i++) {
    let p = i
    for (let r = i + 1; r < n; r++) if (Math.abs(M[r][i]) > Math.abs(M[p][i])) p = r
    ;[M[i], M[p]] = [M[p], M[i]]
    for (let r = 0; r < n; r++) {
      if (r === i) continue
      const f = M[r][i] / M[i][i]
      for (let c = i; c <= n; c++) M[r][c] -= f * M[i][c]
    }
  }
  return M.map((row, i) => row[n] / row[i])
}

// Evenly spaced offsets that follow the readings while bending as little as possible. A
// reading far from its neighbours (a slipped finger) loses its say instead of bending the row.
export function fitCurve(points, knots, smooth, tolerance = 4) {
  let weight = points.map(() => 1), out = Array(knots).fill(median(points.map((p) => p.v)))
  // Bending costs the same physical amount however many offsets describe it.
  const stiff = smooth * points.length * ((knots - 1) / 8) ** 3
  for (let round = 0; round < 12; round++) {
    const A = Array.from({ length: knots }, () => Array(knots).fill(0)), b = Array(knots).fill(0)
    points.forEach((p, j) => {
      const s = Math.max(0, Math.min(1, p.s)) * (knots - 1), i = Math.min(knots - 2, Math.floor(s))
      const parts = [[i, 1 - (s - i)], [i + 1, s - i]]
      for (const [r, x] of parts) {
        b[r] += weight[j] * x * p.v
        for (const [q, y] of parts) A[r][q] += weight[j] * x * y
      }
    })
    for (let i = 1; i < knots - 1; i++) {
      const bend = [[i - 1, 1], [i, -2], [i + 1, 1]]
      for (const [r, x] of bend) for (const [q, y] of bend) A[r][q] += stiff * x * y
    }
    for (let i = 0; i < knots; i++) A[i][i] += 1e-6
    out = solve(A, b)
    weight = points.map((p) => {
      const r = Math.abs(p.v - rowValue(out, p.s))
      return r <= tolerance ? 1 : r > 4 * tolerance ? 0 : tolerance / r
    })
  }
  return out
}

// From a straight trend to the most detail the number of readings can support.
export const SHAPES = Object.freeze([{ knots: 2, smooth: 0 }, { knots: 3, smooth: 0.01 }, { knots: 5, smooth: 0.005 },
  { knots: 7, smooth: 0.005 }, { knots: 9, smooth: 0.003 }])
const shapesFor = (n) => SHAPES.filter((s) => s.knots <= Math.max(3, Math.floor(n / 3)))

const curve = (readings, shape) => fitCurve(readings.map((r) => ({ s: r.s, v: r.d })), shape.knots, shape.smooth)
const loss = (errors) => mean(errors.map((e) => Math.min(1, Math.abs(e))))
const near = (errors) => errors.filter((e) => Math.abs(e) <= WALK.near).length

// Fit alternate keys, measure the ones left out, then swap. Errors in white-key widths.
function leftOut(readings, shape, keyMm) {
  const out = Array(readings.length)
  for (const fold of [0, 1]) {
    const d = curve(readings.filter((_r, i) => i % 2 !== fold), shape)
    readings.forEach((r, i) => { if (i % 2 === fold) out[i] = (r.d - rowValue(d, r.s)) / keyMm })
  }
  return out
}

// ---- decisions ----------------------------------------------------------------------------

// Distance along the row from the played key, in white-key widths, positive towards higher
// keys. The one yardstick for every calibration. Depth and the live finger rule have no part.
export function keyError(calib, key, point, plan) {
  const q = projectTip(calib, point)
  return q ? (q.t - (key.cx - plan.first) / plan.span) * plan.perKey : Infinity
}

const byQuarter = (list, value) => [0, 1, 2, 3].map((q) => list.filter((x) => x.quarter === q).map(value))

// Is there a curve worth checking? Uses only the walked keys, each judged by a fit that never
// saw it. `readings` carry the raw point so the calibration in use is measured the same way.
export function judgeWalk({ readings, plan, base, current }) {
  const list = [...readings].sort((p, q) => p.u - q.u), n = list.length
  const asked = byQuarter(plan.fit, () => 1), got = byQuarter(list, () => 1)
  if (n < 0.8 * plan.fit.length || got.some((g, i) => g.length < Math.max(2, 0.6 * asked[i].length))) return { verdict: 'few' }
  const before = list.map((r) => keyError(current, plan.whites.find((k) => k.pitch === r.pitch), r.point, plan))
  const tried = shapesFor(n).map((shape) => ({ shape, errors: leftOut(list, shape, plan.keyMm) }))
  const best = Math.min(...tried.map((t) => loss(t.errors)))
  // The plainest curve that predicts the left-out keys about as well as the best one.
  const { shape, errors } = tried.find((t) => loss(t.errors) <= best + 0.015)
  const facts = { keys: n, before: near(before), after: near(errors), knots: shape.knots }
  if (facts.after < 0.8 * n) return { verdict: 'uneven', ...facts }
  if (loss(before) - loss(errors) < 0.05 && facts.after - facts.before < 2) return { verdict: 'straight', ...facts }
  const d = curve(list, shape)
  // Height only decides what counts as hovering, so three places along the row are plenty.
  const heights = fitCurve(list.map((r) => ({ s: r.u, v: r.dy })), 3, 0.05, 6)
  const y = d.map((_v, i) => rowValue(heights, i / (d.length - 1)))
  const round = (v) => Math.round(v * 100) / 100
  const calib = makeCalibration(base.a, base.b, base.lift, { c: current.c || null, w: { v: 1, d: d.map(round), y: y.map(round), n } })
  if (!calib) return { verdict: 'uneven', ...facts }
  return { verdict: 'check', calib, walked: list.map((r, i) => ({ u: r.u, current: before[i] })), ...facts }
}

// Twelve fresh notes, each raw reading scored three ways. A tie or any doubt keeps `current`.
// `walked` says how well the current calibration did on the walked keys: one lucky note next to
// keys it kept missing is not a match worth protecting.
export function judgeCheck({ presses, plan, base, current, proposed, walked }) {
  const list = presses.map(({ key, point }) => ({ key, quarter: key.quarter, current: keyError(current, key, point, plan),
    ends: keyError(base, key, point, plan), proposed: keyError(proposed, key, point, plan) }))
  const hits = (name) => near(list.map((x) => Math.abs(x[name])))
  const quarters = (name) => byQuarter(list, (x) => Math.abs(x[name])).map(near)
  const facts = { notes: list.length, current: hits('current'), ends: hits('ends'), proposed: hits('proposed'),
    quartersBefore: quarters('current'), quartersAfter: quarters('proposed') }
  const reliable = (key) => median([...walked].sort((p, q) => Math.abs(p.u - key.u) - Math.abs(q.u - key.u))
    .slice(0, 5).map((x) => Math.abs(x.current))) <= 0.3
  const typical = (part, name) => median(part.map((x) => Math.abs(x[name])))
  const offset = (part, name) => Math.abs(mean(part.map((x) => x[name])))
  const verdict = () => {
    if (list.length !== plan.guards.length) return 'few'
    if (facts.proposed < WALK.need) return 'misses'
    // A note that sat well inside its key now falls outside, by more than a finger wobbles.
    if (list.some((x) => Math.abs(x.current) <= 0.3 && Math.abs(x.proposed) > WALK.near &&
        Math.abs(x.proposed) - Math.abs(x.current) > 0.2 && reliable(x.key))) return 'lost'
    // Three notes per quarter: one wobble can move either figure alone, a real shift moves both.
    // Misses to both sides can cancel out in the average, so three worse notes count as well.
    if (byQuarter(list, (x) => x).some((part) => typical(part, 'proposed') - typical(part, 'current') > 0.1 &&
        (offset(part, 'proposed') - offset(part, 'current') > 0.1 ||
          part.every((x) => Math.abs(x.proposed) - Math.abs(x.current) > 0.1)))) return 'worse'
    if (facts.proposed < Math.max(facts.current, facts.ends)) return 'unclear'
    // Clearly better than what is in use, and never worse than simply using the two end keys.
    const cost = (name) => loss(list.map((x) => x[name]))
    return cost('current') - cost('proposed') >= 0.05 && cost('proposed') <= cost('ends') ? 'better' : 'unclear'
  }
  return { verdict: verdict(), ...facts }
}

// ---- one session --------------------------------------------------------------------------

// Verdicts that say something about the calibration. Asking again would be shopping for a
// better answer, so only unsteady readings earn a second walk.
const SETTLED = new Set(['better', 'straight', 'misses', 'lost', 'worse', 'unclear'])
export const finalVerdict = (verdict) => SETTLED.has(verdict)

// Walks the player through both parts. Feed it presses, frames and the passing of time; it
// answers with a list of events. It never changes or saves a calibration itself.
export function createWalk({ calib, keys }) {
  const base = calib && makeCalibration(calib.a, calib.b, calib.lift)
  const plan = base && walkPlan(base, keys)
  if (!plan) return null
  const kept = new Set(plan.guards.map((k) => k.pitch))
  const done = new Map(), tries = new Map(), skipped = new Set(), reasons = {}, presses = []
  let phase = 'walk', capture = null, target = null, judged = null, result = null, marks = 0
  let lastPitch = null, lastAt = -Infinity, live = { before: 0, after: 0, offRow: 0 }

  const waiting = () => plan.whites.filter((k) => !done.has(k.pitch) && !skipped.has(k.pitch))
  const finish = (stage, facts) => {
    const { calib: _c, walked: _w, ...counts } = facts
    phase = 'done'
    capture = null
    const repeats = Object.values(reasons).reduce((sum, n) => sum + n, 0)
    result = { stage, ...counts, measured: [...done.values()].filter(Boolean).length, skipped: skipped.size, repeats, reasons: { ...reasons },
      ...(stage === 'check' ? { walk: { keys: judged.keys, before: judged.before, after: judged.after }, live } : {}) }
    return { type: 'done', verdict: facts.verdict, calib: facts.verdict === 'better' ? judged.calib : null }
  }
  const advance = () => {
    if (waiting().length) {
      const mark = Math.floor(4 * (plan.whites.length - waiting().length) / plan.whites.length)
      if (mark <= marks) return []
      marks = mark
      return [{ type: 'milestone' }]
    }
    judged = judgeWalk({ readings: [...done.values()].filter(Boolean), plan, base, current: calib })
    if (judged.verdict !== 'check') return [finish('walk', judged)]
    phase = 'check'
    return [{ type: 'check' }]
  }
  const refuse = (key, reason) => {
    reasons[reason] = (reasons[reason] || 0) + 1
    const n = (tries.get(key.pitch) || 0) + 1
    tries.set(key.pitch, n)
    if (n < WALK.tries) return [{ type: 'again', pitch: key.pitch, reason, attempt: n }]
    if (phase === 'check') return [finish('check', { verdict: 'tracking' })]
    skipped.add(key.pitch)
    return [{ type: 'skipped', pitch: key.pitch, reason }, ...advance()]
  }
  const settle = () => {
    const key = target, got = capture.result()
    capture = target = null
    const read = got.ok ? walkReading(base, key, got.point) : got
    if (!read.ok) return refuse(key, read.reason)
    done.set(key.pitch, { ...read.reading, point: got.point })
    skipped.delete(key.pitch)
    return [{ type: 'accepted', pitch: key.pitch }, ...advance()]
  }

  const walkPress = (pitch, at) => {
    const key = plan.whites.find((k) => k.pitch === pitch)
    // Moving on to the next key ends the reading of this one. Brushing a black or finished key
    // does so only when there is already enough to read. A repeat of the same key (a bounce,
    // or a deliberate second press) starts it afresh.
    const events = capture && target.pitch !== pitch && ((key && !done.has(pitch)) || capture.enough) ? settle() : []
    lastPitch = pitch
    lastAt = at
    if (phase !== 'walk') return events
    if (!key) return [...events, { type: 'wrong', pitch }]
    if (done.has(pitch)) return events             // the first good reading stands
    if (kept.has(pitch)) {
      // Kept for the check. It is played for a steady rhythm but deliberately not measured.
      done.set(pitch, null)
      skipped.delete(pitch)
      return [...events, { type: 'accepted', pitch }, ...advance()]
    }
    target = key
    capture = createCapture(at, base.lift)
    return events
  }
  const checkPress = (pitch, at, got, observe) => {
    const key = plan.guards[presses.length]
    // A bounce of the key just played is not another note, another mistake or another try.
    if (pitch === lastPitch && at - lastAt < WALK.echoMs) return []
    lastPitch = pitch
    lastAt = at
    if (pitch !== key.pitch) return [{ type: 'wrong', pitch, wanted: key.pitch }]
    // Only the sensor's own signal quality is judged here, before any error is worked out.
    if (!got.ok) return refuse(key, got.reason)
    const m = measure(base, key, got.point)
    if (base.lift * m.dy > WALK.hoverMm) return refuse(key, 'height')
    presses.push({ key, point: got.point })
    // For the report only: would the live finger rule have agreed on this note?
    const agrees = (using) => attributeFingering({ pitch, note: { pitch, hand: 'right', finger: 2 }, keys,
      observation: observe(using), now: at }).status === 'match'
    live = { before: live.before + agrees(calib), after: live.after + agrees(judged.calib),
      offRow: live.offRow + (Math.abs(projectTip(base, got.point).off) > airwaveMaxOff(keys.length)) }
    if (presses.length < plan.guards.length) return [{ type: 'counted', pitch }]
    return [finish('check', judgeCheck({ presses, plan, base, current: calib, proposed: judged.calib, walked: judged.walked }))]
  }

  return {
    get phase() { return phase },
    get result() { return result },
    get busy() { return !!capture },
    // `got` is the finger at the moment of the press, `observe(calib)` the whole hand through it.
    press(pitch, at, got, observe) {
      return phase === 'walk' ? walkPress(pitch, at) : phase === 'check' ? checkPress(pitch, at, got, observe) : []
    },
    frame(at, got) {
      if (!capture) return []
      capture.add(at, got)
      return capture.over ? settle() : []
    },
    // Frames can stop in the middle of a reading.
    tick(now) { return capture && now > capture.at + WALK.settleMax + 100 ? settle() : [] },
    skip() {
      const [key] = phase === 'walk' ? waiting() : []
      if (!key) return []
      // Another key may still be being read. Finish it now, or it would land in the check.
      const events = capture && target !== key ? settle() : []
      capture = target = null
      skipped.add(key.pitch)
      return [...events, { type: 'skipped', pitch: key.pitch, reason: null }, ...advance()]
    },
    view() {
      const left = waiting()
      return { phase, first: plan.whites[0].pitch, last: plan.whites.at(-1).pitch, total: plan.whites.length,
        count: plan.whites.length - left.length, left: left.map((k) => k.pitch), done: [...done.keys()], skipped: [...skipped],
        next: phase === 'check' ? plan.guards[presses.length].pitch : left[0]?.pitch ?? null,
        note: presses.length + 1, notes: plan.guards.length }
    }
  }
}
