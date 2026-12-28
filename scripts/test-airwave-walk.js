// Deterministic tests for "Walk the keys" (renderer/airwave-walk.js).
// PROOF LEVEL: synthetic fingertips on a made-up key row. The only real numbers are three
// offsets a tester reported (C3 +4, C5 +16.5, C7 -2 mm); everything between them is a guess
// about the shape. No sensor or piano is involved, so this proves the rules, not the hardware.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const ready = Promise.all([import('../renderer/airwave-walk.js'), import('../renderer/leap.js'),
  import('../renderer/views.js'), import('../renderer/coaching.js')])

const KEY_MM = 21.4            // one white key on the 49-key row used here
const C3 = 48, C4 = 60, C5 = 72, C6 = 84, C7 = 96
// Repeatable noise, so a failure can be replayed.
function random(seed) {
  let s = seed
  const next = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
  return (sd) => sd * Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next())
}
const bump = (width) => (f) => 4 * (1 - f) - 2 * f + 15.5 * Math.exp(-(((f - 0.5) * 48 * KEY_MM * 7 / 12 / width) ** 2))
const BENDS = {
  tester: (f) => 4 * (1 - f) - 2 * f + 15.5 * Math.sin(Math.PI * f),
  s: (f) => 12 * Math.sin(2 * Math.PI * f),
  local: bump(45),
  straight: () => 0
}

// A piano and a sensor. `bend(f)` is how far the sensor sees a finger from the true key, in mm
// towards the higher notes. `mirror`, `turn` and `lift` place the sensor; `reversed` presses
// the high end first during calibration.
async function piano({ base = C3, count = 49, bend = BENDS.straight, noise = 0, seed = 1, mirror = 1, turn = 0, lift = 1, reversed = false,
  from = null, to = null } = {}) {
  const [walk, leap, { physicalKeys }, coaching] = await ready
  const keys = physicalKeys(base, count), span = keys.at(-1).cx - keys[0].cx, jitter = random(seed)
  const whites = keys.filter((k) => !k.black)
  const f = (pitch) => (keys.find((k) => k.pitch === pitch).cx - keys[0].cx) / span
  const place = (along, y = 0, forward = 0) => {
    const x = mirror * (along - span * KEY_MM / 2)
    return { x: x * Math.cos(turn) - forward * Math.sin(turn), y: 130 + lift * y, z: x * Math.sin(turn) + forward * Math.cos(turn) }
  }
  const exact = (pitch) => ({ ...place(f(pitch) * span * KEY_MM), f: f(pitch) })
  const ends = [exact(from ?? whites[0].pitch), exact(to ?? whites.at(-1).pitch)]
  const calib = leap.makeCalibration(...(reversed ? ends.reverse() : ends), lift)
  const rig = { ...walk, ...leap, keys, whites, calib, exact,
    // Where the sensor sees the finger that presses this key. One wobble per press.
    finger: (pitch, by = 0, y = 0) => place(f(pitch) * span * KEY_MM + bend(f(pitch)) + jitter(noise) + by, y),
    place, plan: walk.walkPlan(calib, keys),
    // The true miss on any key, with no noise, in white-key widths.
    miss: (using, pitch) => {
      const q = leap.projectTip(using, place(f(pitch) * span * KEY_MM + bend(f(pitch))))
      return Math.abs(q.t - f(pitch)) * span
    },
    coached: (using, pitch) => {
      const q = leap.projectTip(using, rig.finger(pitch))
      return coaching.attributeFingering({ pitch, note: { pitch, hand: 'right', finger: 2 }, keys, now: 1000,
        observation: { active: true, calibrated: true, observedAt: 1000, source: 'ultraleap',
          fingertips: [{ side: 'right', finger: 2, t: q.t, off: q.off, y: 0, confidence: 1, observedAt: 1000 }] } }).status
    },
    session: (using = calib) => player(rig, walk.createWalk({ calib: using, keys }))
  }
  return rig
}
// Plays a session at 90 frames a second and remembers every event.
function player(rig, session) {
  const events = []
  const hand = () => ({ active: true, calibrated: true, observedAt: 0, source: 'ultraleap', fingertips: [] })
  const take = (list) => { events.push(...list); return list }
  const p = {
    now: 1000, events, session, took: (type) => events.filter((e) => e.type === type),
    press(pitch, point = rig.finger(pitch), got = { ok: true, point }) {
      p.now += 450                                     // slower than the 0.4 s bounce filter
      return take(session.press(pitch, p.now, got, hand))
    },
    frames(point, { ms = 280, every = 11, got = { ok: true, point } } = {}) {
      const end = p.now + ms
      while (p.now < end) { p.now += every; take(session.frame(p.now, typeof got === 'function' ? got(p.now) : got)); take(session.tick(p.now)) }
    },
    key(pitch, point = rig.finger(pitch)) { p.press(pitch, point); p.frames(point) },
    // Low to high, playing a key again whenever it is asked for.
    walk(point = (k) => rig.finger(k.pitch)) { while (session.phase === 'walk') { const pitch = session.view().next; p.key(pitch, point({ pitch })) } },
    check(point = (k) => rig.finger(k.pitch)) { while (session.phase === 'check') { const pitch = session.view().next; p.press(pitch, point({ pitch })) } },
    get done() { return events.find((e) => e.type === 'done') }
  }
  return p
}
const play = (rig, using) => { const p = rig.session(using); p.walk(); p.check(); return p }
const worst = (list) => Math.max(...list)

// ---- which keys -------------------------------------------------------------------------

test('the walk needs 20 white keys between the calibration keys', async () => {
  const short = await piano({ count: 24 })
  assert.equal(short.plan, null)
  assert.equal(short.createWalk({ calib: short.calib, keys: short.keys }), null)
  const nineteen = await piano({ from: C3, to: C3 + 31 }), twenty = await piano({ from: C3, to: C3 + 33 })
  assert.equal(nineteen.whites.filter((k) => k.pitch <= C3 + 31).length, 19)
  assert.equal(nineteen.plan, null)
  assert.equal(twenty.plan.whites.length, 20)
  assert.equal(twenty.plan.guards.length, 12)
  for (const bad of [null, {}, { ...twenty.calib, b: twenty.calib.a }]) assert.equal(twenty.walkPlan(bad, twenty.keys), null)
  assert.equal(twenty.walkPlan(twenty.calib, []), null)
  assert.equal(twenty.walkPlan(twenty.calib, null), null)
})

test('twelve check notes: six white and six black, three per quarter, none of them fitted', async () => {
  for (const [base, count] of [[36, 49], [C3, 49], [48, 37], [36, 61], [28, 76], [21, 88]]) {
    for (const reversed of [false, true]) {
      const { plan } = await piano({ base, count, reversed })
      const guards = plan.guards, name = `${count} keys from ${base}`
      assert.equal(new Set(guards.map((k) => k.pitch)).size, 12, name)
      assert.equal(guards.filter((k) => k.black).length, 6, name)
      for (const q of [0, 1, 2, 3]) {
        const part = guards.filter((k) => k.quarter === q)
        assert.equal(part.length, 3, name)
        assert.ok(part.some((k) => k.black) && part.some((k) => !k.black), name + ': both colours in quarter ' + q)
      }
      assert.ok(plan.fit.every((k) => !k.black && !guards.some((g) => g.pitch === k.pitch)), name)
      assert.equal(plan.fit.length, plan.whites.length - 6, name)
      assert.ok(plan.whites.every((k, i) => !i || k.pitch > plan.whites[i - 1].pitch), name + ': low to high')
    }
  }
})

// ---- a whole walk -------------------------------------------------------------------------

test('replay: C3 +4, C5 +16.5 and C7 -2 mm line up, and so do the keys the fit never saw', async () => {
  const rig = await piano({ bend: BENDS.tester })
  for (const [pitch, mm] of [[C3, 4], [C5, 16.5], [C7, -2]]) assert.ok(Math.abs(rig.miss(rig.calib, pitch) * KEY_MM - Math.abs(mm)) < 0.01)
  const p = play(rig), { verdict, calib } = p.done
  assert.equal(verdict, 'better')
  assert.deepEqual([calib.a, calib.b, calib.lift], [rig.calib.a, rig.calib.b, rig.calib.lift], 'the measured ends never move')
  assert.equal(rig.coached(rig.calib, C5), 'unknown')
  const unseen = rig.keys.filter((k) => !rig.plan.fit.some((w) => w.pitch === k.pitch))
  assert.equal(unseen.length, 26, '20 black keys and 6 white ones')
  assert.ok(worst(unseen.map((k) => rig.miss(calib, k.pitch))) < 0.1, 'all keys left out of the fit')
  for (const k of rig.keys) assert.equal(rig.coached(calib, k.pitch), 'match', 'live finger rule at ' + k.pitch)
  assert.equal(p.session.result.notes, 12)
  assert.equal(p.session.result.proposed, 12)
  assert.ok(p.session.result.current < 12)
})

test('the six white check notes are played during the walk but never reach the curve', async () => {
  const rig = await piano({ bend: BENDS.tester, noise: 1 }), other = await piano({ bend: BENDS.tester, noise: 1 })
  const kept = new Set(rig.plan.guards.map((k) => k.pitch))
  const clean = rig.session(), spoiled = other.session()
  clean.walk()
  // The same walk, but every kept key is played 30 mm away from where it belongs.
  spoiled.walk((k) => other.finger(k.pitch, kept.has(k.pitch) ? 30 : 0))
  assert.equal(clean.session.phase, 'check')
  clean.check((k) => rig.exact(k.pitch)); spoiled.check((k) => rig.exact(k.pitch))
  assert.deepEqual(clean.session.result.walk, spoiled.session.result.walk)
  const again = [rig, other].map((r, i) => { const s = r.session(); s.walk((k) => ({ ...r.exact(k.pitch), x: r.exact(k.pitch).x + BENDS.tester(r.exact(k.pitch).f) + (i && kept.has(k.pitch) ? 30 : 0) })); s.check(); return s.done.calib.w })
  assert.deepEqual(again[0], again[1])
})

test('smooth rows are corrected on 37, 49 and 88 keys, with the sensor in any orientation', async () => {
  for (const [base, count] of [[48, 37], [C3, 49], [21, 88]]) {
    const saved = []
    for (const [mirror, turn, lift, reversed] of [[1, 0, 1, false], [-1, 0, -1, false], [1, 0, -1, true], [-1, 0.6, 1, true], [1, -2.2, -1, false], [-1, Math.PI / 2, 1, false]]) {
      const rig = await piano({ base, count, bend: BENDS.tester, noise: 2, seed: 5, mirror, turn, lift, reversed })
      const { verdict, calib } = play(rig).done, name = `${count} keys, mirror ${mirror}, turn ${turn}, lift ${lift}, high end first ${reversed}`
      assert.equal(verdict, 'better', name)
      const misses = rig.keys.map((k) => rig.miss(calib, k.pitch))
      assert.ok(worst(misses) < 0.35, name + ': worst key ' + worst(misses).toFixed(2))
      saved.push(misses)
    }
    // The same presses seen through a mirrored, turned or upside-down sensor give the same answer.
    for (const m of saved) m.forEach((v, i) => assert.ok(Math.abs(v - saved[0][i]) < 0.02))
  }
})

test('an S-shaped row, high in one half and low in the other, is corrected too', async () => {
  const rig = await piano({ bend: BENDS.s, noise: 1.5, seed: 3 }), { verdict, calib } = play(rig).done
  assert.equal(verdict, 'better')
  assert.ok(worst(rig.keys.map((k) => rig.miss(calib, k.pitch))) < 0.35)
})

test('a straight row is left alone, without asking for the check notes', async () => {
  for (const noise of [0, 1, 2]) for (const seed of [1, 2, 3, 4, 5]) {
    const p = play(await piano({ noise, seed }))
    assert.equal(p.done.verdict, 'straight', `noise ${noise}, seed ${seed}`)
    assert.equal(p.done.calib, null)
    assert.equal(p.took('check').length, 0)
  }
})

test('a bend limited to a few keys never costs its neighbours C4 and C6', async () => {
  let saved = 0
  for (let seed = 1; seed <= 40; seed++) {
    const rig = await piano({ bend: BENDS.local, noise: 2, seed }), { verdict, calib } = play(rig).done
    if (verdict !== 'better') { assert.equal(calib, null); continue }
    saved++
    for (const pitch of [C4, C6]) {
      assert.ok(rig.miss(calib, pitch) <= Math.max(0.25, rig.miss(rig.calib, pitch) + 0.1), `seed ${seed}: ${pitch} moved to ${rig.miss(calib, pitch).toFixed(2)}`)
    }
    assert.ok(rig.miss(calib, C5) < rig.miss(rig.calib, C5))
  }
  assert.ok(saved > 0, 'some of these rows are worth correcting, so the test must have looked at one')
})

test('very noisy readings never leave fewer keys lined up, whatever the row', async () => {
  for (const bend of ['straight', 'tester', 'local']) {
    let harmful = 0
    for (let seed = 1; seed <= 25; seed++) {
      const rig = await piano({ bend: BENDS[bend], noise: 9, seed }), p = play(rig), { verdict, calib } = p.done
      if (verdict !== 'better') { assert.equal(calib, null); continue }
      const lined = (using) => rig.keys.filter((k) => rig.miss(using, k.pitch) <= 0.4).length
      if (lined(calib) < lined(rig.calib)) harmful++
    }
    assert.equal(harmful, 0, bend)
  }
})

test('a finger mix-up over neighbouring keys is not learned as a bend', async () => {
  // One quarter played with a different finger: 20 mm off there and nowhere else.
  const rig = await piano({ noise: 1.5, seed: 9 }), p = rig.session()
  p.walk((k) => rig.finger(k.pitch, k.pitch >= 66 && k.pitch <= 78 ? 20 : 0))
  p.check()
  assert.notEqual(p.done.verdict, 'better')
  assert.equal(p.done.calib, null)
})

test('a sensor that moves between the walk and the check is caught', async () => {
  const rig = await piano({ bend: BENDS.tester, noise: 1.5, seed: 4 }), p = rig.session()
  p.walk()
  p.check((k) => rig.finger(k.pitch, 14))
  assert.equal(p.done.verdict, 'misses')
  assert.equal(p.done.calib, null)
})

test('an existing middle key is compared, kept and never overwritten', async () => {
  const rig = await piano({ bend: BENDS.tester })
  const mid = { ...rig.finger(C5), f: 0.5 }
  const current = rig.makeCalibration(rig.calib.a, rig.calib.b, rig.calib.lift, { c: mid })
  const { verdict, calib } = play(rig, current).done
  // The three-key correction already lines this row up, so the walk has little or nothing to add.
  assert.ok(['straight', 'better', 'unclear'].includes(verdict))
  if (calib) assert.deepEqual(calib.c, current.c)
  const bent = await piano({ bend: BENDS.s }), three = bent.makeCalibration(bent.calib.a, bent.calib.b, 1, { c: { ...bent.finger(C5), f: 0.5 } })
  const done = play(bent, three).done
  assert.equal(done.verdict, 'better')
  assert.deepEqual(done.calib.c, three.c, 'Undo walk can still go back to three keys')
})

// ---- readings ------------------------------------------------------------------------------

test('a reading waits for the finger to settle and needs enough separate frames', async () => {
  const { createCapture } = await piano()
  const at = (points, start = 60, every = 11) => { const c = createCapture(0, 1); points.forEach((p, i) => c.add(start + i * every, p.reason ? { ok: false, ...p } : { ok: true, point: { x: 0, y: 0, z: 0, ...p } })); return c.result() }
  const still = (n, p = {}) => Array(n).fill(p)
  assert.deepEqual(at(still(12)), { ok: true, point: { x: 0, y: 0, z: 0 } })
  assert.equal(at(still(7)).reason, 'short')
  assert.equal(at(still(12), 0, 4).reason, 'short', 'frames before the finger settles do not count')
  assert.equal(at(still(40), 100, 0.5).reason, 'short', 'a burst of late frames is not a held key')
  assert.equal(at([...Array(12)].map((_v, i) => ({ x: i }))).reason, 'moving')
  assert.equal(at([...Array(12)].map((_v, i) => ({ z: i }))).reason, 'moving')
  assert.equal(at([...still(6), ...still(6, { reason: 'ambiguous' })]).reason, 'ambiguous')
  assert.equal(at([...still(9), ...still(2, { reason: 'low-confidence' })]).ok, true, 'two weak frames out of eleven are fine')
  // One wild frame moves neither the reading nor the verdict.
  assert.equal(at([...still(10), { x: 90 }, ...still(4)]).point.x, 0)
})

test('lifting the finger ends the reading, whichever way the sensor counts height', async () => {
  const { createCapture } = await piano()
  for (const lift of [1, -1]) {
    const c = createCapture(0, lift)
    for (let i = 0; i < 9; i++) c.add(60 + i * 11, { ok: true, point: { x: 0, y: 100, z: 0 } })
    c.add(160, { ok: true, point: { x: 30, y: 100 + lift * 20, z: 0 } })
    assert.equal(c.over, true)
    assert.deepEqual(c.result(), { ok: true, point: { x: 0, y: 100, z: 0 } })
  }
})

test('a slow sensor gets longer, and a stopped one is not waited for', async () => {
  const rig = await piano(), slow = rig.session()
  slow.press(C3); slow.frames(rig.finger(C3), { ms: 520, every: 45 })
  assert.deepEqual(slow.events.map((e) => e.type), ['accepted'])
  const stopped = rig.session()
  stopped.press(C3); stopped.frames(rig.finger(C3), { ms: 100 })
  assert.deepEqual(stopped.session.tick(stopped.now + 200), [])
  assert.deepEqual(stopped.session.tick(stopped.now + 700), [{ type: 'again', pitch: C3, reason: 'short', attempt: 1 }])
})

test('only the unclear key is repeated, and it is skipped after three tries', async () => {
  const rig = await piano(), p = rig.session(), [{ pitch: one }, { pitch: two }] = rig.plan.fit
  p.key(one)
  for (const [point, reason] of [[rig.finger(two, 60), 'far'], [rig.place(60, 0, 90), 'depth']]) {
    p.key(two, point)
    assert.equal(p.events.at(-1).type, 'again')
    assert.equal(p.events.at(-1).reason, reason)
    assert.deepEqual(p.session.view().done, [one], 'finished keys stay finished')
  }
  p.key(two, rig.finger(two, 60))
  assert.deepEqual(p.events.at(-1), { type: 'skipped', pitch: two, reason: 'far' })
  p.key(two)
  assert.equal(p.events.at(-1).type, 'accepted', 'a skipped key can still be played')
  assert.deepEqual(p.session.view().skipped, [])
})

test('a hovering finger, two hands and no hand are signal problems, not results', async () => {
  const rig = await piano(), p = rig.session()
  p.key(C3, rig.finger(C3, 0, 60))
  assert.equal(p.events.at(-1).reason, 'height')
  for (const reason of ['ambiguous', 'no-finger']) {
    const s = rig.session()
    s.press(C3); s.frames(null, { ms: 620, got: { ok: false, reason } })
    assert.equal(s.events.at(-1).reason, reason)
  }
})

test('playing on early keeps a steady reading, and a bounced key starts again', async () => {
  const rig = await piano(), p = rig.session(), [{ pitch: one }, { pitch: two }] = rig.plan.fit
  p.press(one); p.frames(rig.finger(one), { ms: 200 })
  p.press(two)
  assert.deepEqual(p.events.map((e) => [e.type, e.pitch]), [['accepted', one]])
  p.frames(rig.finger(two), { ms: 30 })
  p.press(two); p.frames(rig.finger(two))
  assert.deepEqual(p.events.at(-1), { type: 'accepted', pitch: two })
  assert.equal(p.took('again').length, 0)
})

test('black keys and keys outside the calibrated part do not count', async () => {
  const rig = await piano({ from: C3 + 4, to: C7 - 5 }), p = rig.session()
  for (const pitch of [C3, C3 + 1, C7]) assert.deepEqual(p.press(pitch), [{ type: 'wrong', pitch }])
  assert.equal(p.session.view().count, 0)
  assert.deepEqual([p.session.view().first, p.session.view().last], [C3 + 4, C7 - 5])
})

test('skipping a few keys is fine, skipping many ends the walk without a verdict', async () => {
  const rig = await piano({ bend: BENDS.tester, noise: 1 }), some = rig.session()
  for (let i = 0; i < 2; i++) assert.equal(some.session.skip()[0].type, 'skipped')
  some.walk(); some.check()
  assert.equal(some.done.verdict, 'better')
  assert.equal(some.session.result.skipped, 2)
  const all = rig.session()
  while (all.session.phase === 'walk') all.events.push(...all.session.skip())
  assert.equal(all.done.verdict, 'few')
  assert.equal(rig.finalVerdict('few'), false, 'so the walk may be repeated')
  assert.deepEqual(all.session.skip(), [])
})

test('the keys can be walked in any order', async () => {
  const rig = await piano({ bend: BENDS.tester }), up = play(rig), down = rig.session()
  for (const k of [...rig.whites].reverse()) down.key(k.pitch)
  down.check()
  assert.deepEqual(down.done, up.done)
})

// ---- the check -----------------------------------------------------------------------------

test('the check never hints how it is going', async () => {
  const good = await piano({ bend: BENDS.tester }), bad = await piano({ bend: BENDS.tester })
  const a = good.session(), b = bad.session()
  a.walk(); b.walk()
  const start = a.events.length
  for (let i = 0; i < 11; i++) {
    a.press(a.session.view().next)
    b.press(b.session.view().next, bad.finger(b.session.view().next, 25))
    assert.deepEqual(a.session.view(), b.session.view())
    assert.equal(a.session.result, null)
    assert.equal(b.session.result, null)
  }
  assert.deepEqual(a.events.slice(start), b.events.slice(start))
})

test('a wrong check note is asked for again, a bounce is ignored', async () => {
  const rig = await piano({ bend: BENDS.tester }), p = rig.session()
  p.walk()
  const first = p.session.view().next
  p.press(first)
  p.now -= 200
  assert.deepEqual(p.press(first), [], 'the same key again within a moment')
  p.now += 1000
  const wanted = p.session.view().next
  assert.deepEqual(p.press(first), [{ type: 'wrong', pitch: first, wanted }])
  assert.equal(p.session.view().note, 2)
})

test('a check note is retried for its signal only, and three bad signals end the check', async () => {
  const rig = await piano({ bend: BENDS.tester }), p = rig.session()
  p.walk()
  const pitch = p.session.view().next
  assert.ok(rig.whites.some((k) => k.pitch === pitch), 'a white note, already played once in the walk')
  for (const [reason, attempt] of [['stale', 1], ['ambiguous', 2]]) {
    assert.deepEqual(p.press(pitch, null, { ok: false, reason }), [{ type: 'again', pitch, reason, attempt }])
  }
  p.press(pitch, null, { ok: false, reason: 'no-finger' })
  assert.equal(p.done.verdict, 'tracking')
  assert.equal(p.done.calib, null)
  assert.equal(rig.finalVerdict('tracking'), false)
  // A clear reading in the wrong place is a result. It counts at once.
  const q = rig.session()
  q.walk()
  assert.equal(q.press(q.session.view().next, rig.finger(q.session.view().next, 40))[0].type, 'counted')
})

// Twelve presses with errors chosen by hand, in white-key widths. `current` and `proposed` are
// plain two-key calibrations, moved per note through the point itself.
async function judged(errors, { walked = 0 } = {}) {
  const rig = await piano(), { plan } = rig
  const order = [...plan.guards].sort((a, b) => a.pitch - b.pitch)
  // A curve that is zero at the ends and 0.5 key in between makes the two calibrations differ.
  const shift = 0.5 * KEY_MM, proposed = rig.makeCalibration(rig.calib.a, rig.calib.b, 1, { w: { v: 1, d: [shift, shift], y: [0, 0], n: 20 } })
  assert.ok(proposed)
  const presses = order.map((key, i) => ({ key, point: rig.finger(key.pitch, (0.5 + errors[i]) * KEY_MM) }))
  return rig.judgeCheck({ presses, plan, base: rig.calib, current: rig.calib, proposed,
    walked: plan.whites.map((k) => ({ u: k.u, current: walked })) })
}
test('ten of twelve must line up, with a clear gain and no quarter left worse', async () => {
  // `errors` are what the walk leaves. The calibration in use is 0.5 key higher on each note.
  const all = (v) => Array(12).fill(v), set = (list, changes) => list.map((v, i) => changes[i] ?? v)
  const good = await judged(all(0))
  assert.deepEqual([good.verdict, good.current, good.proposed], ['better', 0, 12])
  assert.equal((await judged(set(all(0), { 0: 0.9, 6: 0.9 }))).verdict, 'better', 'two stray notes are allowed')
  assert.equal((await judged(set(all(0), { 0: 0.9, 4: 0.9, 8: 0.9 }))).verdict, 'misses')
  // Every note a little low: the walk helps slightly on paper, not enough to act on.
  assert.equal((await judged(all(-0.24))).verdict, 'unclear')
  // One quarter clearly better before than after.
  assert.equal((await judged(set(all(0), { 0: -0.39, 1: -0.39, 2: -0.39 }), { walked: 1 })).verdict, 'worse')
  // A note that lined up before, on keys that were reliable, no longer does.
  assert.equal((await judged(set(all(0), { 4: -0.45 }))).verdict, 'lost')
  assert.equal((await judged(set(all(0), { 4: -0.45 }), { walked: 1 })).verdict, 'better', 'one lucky hit among misses is not a match to protect')
})

test('exactly 0.4 of a key still lines up, and fewer than twelve notes decide nothing', async () => {
  const rig = await piano(), { plan } = rig
  const presses = plan.guards.map((key) => ({ key, point: rig.finger(key.pitch, 0.399 * KEY_MM) }))
  const facts = { presses, plan, base: rig.calib, current: rig.calib, proposed: rig.calib, walked: [{ u: 0.5, current: 0 }] }
  assert.equal(rig.judgeCheck(facts).proposed, 12)
  assert.equal(rig.judgeCheck({ ...facts, presses: presses.map((p) => ({ ...p, point: rig.finger(p.key.pitch, 0.41 * KEY_MM) })) }).proposed, 0)
  assert.equal(rig.judgeCheck({ ...facts, presses: presses.slice(1) }).verdict, 'few')
  assert.equal(rig.judgeCheck(facts).verdict, 'unclear', 'an identical calibration is never an improvement')
})

test('verdicts about the calibration are final, signal problems are not', async () => {
  const { finalVerdict, WALK } = await piano()
  for (const v of ['better', 'straight', 'misses', 'lost', 'worse', 'unclear']) assert.equal(finalVerdict(v), true, v)
  for (const v of ['few', 'uneven', 'tracking']) assert.equal(finalVerdict(v), false, v)
  assert.deepEqual([WALK.minWhites, WALK.need, WALK.near, WALK.tries, WALK.walks], [20, 10, 0.4, 3, 2])
})

// ---- the saved curve ------------------------------------------------------------------------

test('the curve is no finer than the number of readings supports', async () => {
  const { SHAPES } = await piano()
  assert.equal(SHAPES.at(-1).knots, 9)
  for (const to of [C3 + 33, C7]) {
    const rig = await piano({ bend: BENDS.tester, to }), { plan } = rig
    const readings = plan.fit.map((k) => { const point = rig.finger(k.pitch); return { ...rig.walkReading(rig.calib, k, point).reading, point } })
    const got = rig.judgeWalk({ readings, plan, base: rig.calib, current: rig.calib })
    assert.ok(got.knots <= Math.max(3, Math.floor(readings.length / 3)), `${got.knots} offsets from ${readings.length} readings`)
    if (got.calib) assert.equal(got.calib.w.n, readings.length)
  }
})

test('a saved curve keeps every key in order and holds its end values outside the walk', async () => {
  const rig = await piano({ bend: BENDS.s, from: C3 + 4, to: C7 - 5 }), { verdict, calib } = play(rig).done
  assert.equal(verdict, 'better')
  const along = rig.keys.map((k) => rig.projectTip(calib, rig.exact(k.pitch)).t)
  assert.ok(along.every((t, i) => !i || t > along[i - 1]), 'keys never swap places')
  const beyond = (pitch) => (rig.projectTip(calib, rig.exact(pitch)).t - rig.projectTip(rig.calib, rig.exact(pitch)).t)
  assert.ok(Math.abs(beyond(C3) - beyond(C3 + 2)) < 1e-9)
  assert.ok(Math.abs(beyond(C7) - beyond(C7 - 1)) < 1e-9)
})

test('damaged or foreign corrections are refused, never repaired', async () => {
  const rig = await piano(), { a, b } = rig.calib, ok = { v: 1, d: [0, 10, 0], y: [0, 1, 0], n: 23 }
  assert.deepEqual(rig.rowCorrection(ok, a, b), ok)
  assert.equal(rig.rowCorrection({ ...ok, n: 'x' }, a, b).n, 0)
  for (const w of [null, 5, 'x', [], {}, { ...ok, v: 2 }, { ...ok, d: null }, { ...ok, y: [0, 0] }, { ...ok, d: [0], y: [0] },
    { ...ok, d: Array(10).fill(0), y: Array(10).fill(0) }, { ...ok, d: [0, NaN, 0] }, { ...ok, d: [0, '4', 'a'] }, { ...ok, d: [0, Infinity, 0] },
    { ...ok, d: [0, '4', 0] }, { v: 1, d: ['10', '5'], y: [0, 0], n: 20 }, { ...ok, d: [0, null, 0] }, { ...ok, y: [0, false, true] }, { ...ok, d: [[], 0, 0] },
    { ...ok, d: [36, 36, 36] }, { ...ok, y: [0, 41, 0] }, { ...ok, d: [0, null, undefined] },
    { v: 1, d: [-30, 30, -30, 30, -30, 30, -30, 30, -30], y: Array(9).fill(0) }]) {
    assert.equal(rig.rowCorrection(w, a, b), null, JSON.stringify(w))
    if (w) assert.equal(rig.makeCalibration(a, b, 1, { w }), null)
  }
})

test('nothing in a result names a key or a position', async () => {
  const rig = await piano({ bend: BENDS.tester, noise: 2 }), p = play(rig), r = p.session.result
  const allowed = new Set(['stage', 'verdict', 'keys', 'before', 'after', 'knots', 'notes', 'current', 'ends', 'proposed', 'quartersBefore', 'quartersAfter',
    'measured', 'skipped', 'repeats', 'reasons', 'walk', 'live', 'offRow'])
  const visit = (value) => {
    if (typeof value === 'number') return assert.ok(Number.isSafeInteger(value) && value <= 60, 'only small counts: ' + value)
    if (typeof value === 'string') return assert.ok(['check', 'walk', 'better'].includes(value))
    if (Array.isArray(value)) return value.forEach(visit)
    for (const [k, v] of Object.entries(value)) { assert.ok(allowed.has(k), k); visit(v) }
  }
  visit(r)
})

// ---- found in review ------------------------------------------------------------------------

test('skipping the last key while another one is being read finishes that reading first', async () => {
  for (const good of [true, false]) {
    const rig = await piano({ bend: BENDS.tester }), p = rig.session(), first = rig.plan.fit[0].pitch
    for (let i = 0; i < 3; i++) p.key(first, rig.finger(first, 60))
    assert.deepEqual(p.session.view().skipped, [first])
    while (p.session.view().left.length > 1) p.key(p.session.view().next)
    p.press(first)
    p.frames(rig.finger(first, good ? 0 : 60), { ms: 200 })
    assert.equal(p.session.busy, true)
    p.events.push(...p.session.skip())
    assert.equal(p.session.phase, 'check')
    assert.equal(p.session.busy, false)
    p.frames(rig.finger(first), { ms: 300 })
    assert.equal(p.took('check').length, 1)
    assert.equal(p.done, undefined)
    assert.equal(p.session.view().note, 1)
    p.check()
    assert.equal(p.done.verdict, 'better')
  }
})

test('playing a finished key again changes neither its reading nor the counts', async () => {
  const rig = await piano({ bend: BENDS.tester }), once = play(rig), p = rig.session()
  for (const k of rig.whites) {
    p.key(k.pitch)
    if (k === rig.whites.at(-1)) break
    p.key(k.pitch, rig.finger(k.pitch, 20))
    p.key(k.pitch, rig.finger(k.pitch, 60))
  }
  p.check()
  assert.deepEqual(p.done, once.done)
  assert.deepEqual(p.session.result, once.session.result)
})

test('brushing a black key or a finished key does not cut a reading short', async () => {
  const rig = await piano(), p = rig.session(), [{ pitch: one }, { pitch: two }] = rig.plan.fit
  p.key(one)
  p.press(two); p.frames(rig.finger(two), { ms: 80 })
  for (const stray of [rig.keys.find((k) => k.black).pitch, one]) p.events.push(...p.session.press(stray, p.now, { ok: true, point: rig.finger(two) }, () => null))
  p.frames(rig.finger(two), { ms: 220 })
  assert.equal(p.took('again').length, 0)
  assert.deepEqual(p.session.view().done, [one, two])
})

test('a quarter where every note got worse is refused, even when the misses cancel out', async () => {
  const rig = await piano(), { plan } = rig, w = { v: 1, d: [-11, 8, -11, 12, 12, 12, 12, 12, 12], y: Array(9).fill(0), n: 23 }
  const proposed = rig.makeCalibration(rig.calib.a, rig.calib.b, 1, { w })
  const presses = plan.guards.map((key) => ({ key, point: rig.finger(key.pitch, key.quarter ? 12 : 0) }))
  const got = rig.judgeCheck({ presses, plan, base: rig.calib, current: rig.calib, proposed, walked: [{ u: 0.5, current: 1 }] })
  assert.ok(got.proposed >= 10)
  assert.equal(got.verdict, 'worse')
})

test('a curve that loses to the two end keys alone is not saved', async () => {
  const rig = await piano(), { plan } = rig, { a, b } = rig.calib
  const current = rig.makeCalibration(a, b, 1, { c: { ...rig.finger(C5, 15), f: 0.5 } })
  const proposed = rig.makeCalibration(a, b, 1, { w: { v: 1, d: [5, 5], y: [0, 0], n: 23 } })
  const presses = plan.guards.map((key) => ({ key, point: rig.finger(key.pitch) }))
  const got = rig.judgeCheck({ presses, plan, base: rig.calib, current, proposed, walked: [{ u: 0.5, current: 1 }] })
  assert.ok(got.proposed === 12 && got.ends === 12 && got.current < 12)
  assert.equal(got.verdict, 'unclear')
})

test('a bounce of the last walked key is not taken for the first check note', async () => {
  const rig = await piano({ bend: BENDS.tester }), p = rig.session(), first = rig.plan.guards.find((k) => !k.black)
  assert.equal(first, rig.plan.guards[0])
  for (const k of rig.whites) if (k.pitch !== first.pitch) p.key(k.pitch)
  p.press(first.pitch)
  assert.equal(p.session.phase, 'check')
  p.now -= 430
  assert.deepEqual(p.press(first.pitch), [])
  assert.equal(p.session.view().note, 1)
  p.press(first.pitch)
  assert.equal(p.session.view().note, 2)
  // Nor does a bounce use up one of the three tries of a note the sensor could not read.
  const next = p.session.view().next, bad = { ok: false, reason: 'stale' }
  p.press(next, null, bad)
  p.now -= 430
  assert.deepEqual(p.press(next, null, bad), [])
})
