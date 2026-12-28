// Protocol-fixture tests for the experimental Airwave (Ultraleap-compatible) source.
// PROOF LEVEL: the frames below follow the documented LeapJS v6 JSON layout. They were
// NOT recorded from an Airwave or any tracking service; no hardware is involved.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const ready = Promise.all([import('../renderer/leap.js'), import('../renderer/coaching.js'),
  import('../renderer/airwave-source.js'), import('../renderer/storage-validation.js')])

const tip = (handId, type, x, y, z) => ({ id: handId * 10 + type, handId, type, tipPosition: [x, y, z], tool: false, timeVisible: 1 })
const frame = (hands, pointables) => JSON.stringify({ id: 1, timestamp: 123456, currentFrameRate: 90, hands, pointables })
const right = { id: 1, type: 'right', confidence: 0.95 }

class FakeSocket {
  static all = []
  constructor(url) { this.url = url; this.sent = []; FakeSocket.all.push(this) }
  send(data) { this.sent.push(data) }
  close() { this.closed = true }
  open() { this.onopen?.() }
  say(data) { this.onmessage?.({ data }) }
  drop() { this.onclose?.() }
}
function harness(extra = {}) {
  FakeSocket.all = []
  const clock = { t: 1000 }
  const timers = []
  return { clock, timers, FakeSocket, make: async () => {
    const [{ createLeapTracker }] = await ready
    const states = []
    const tracker = createLeapTracker({ WebSocketImpl: FakeSocket, now: () => clock.t, onState: (s) => states.push(s),
      setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length }, clearTimer: (id) => { if (timers[id - 1]) timers[id - 1].cancelled = true }, ...extra })
    return { tracker, states }
  } }
}
const calib = { a: { x: -100, y: 20, z: 0, f: 0 }, b: { x: 100, y: 20, z: 0, f: 1 }, lift: 1 }

test('parser keeps typed hands, drops tools, unknown hands and bad vectors, zeroes untyped confidence', async () => {
  const [{ parseLeapFrame }] = await ready
  const out = parseLeapFrame(JSON.parse(frame(
    [right, { id: 2, type: 'left', confidence: 0.9 }, { id: 3, confidence: 0.99 }],
    [tip(1, 1, 5, 20, 3), { ...tip(1, 0, 0, 0, 0), tool: true }, tip(9, 2, 0, 0, 0), { ...tip(1, 4, 0, 0, 0), tipPosition: [0, NaN, 0] },
      tip(2, 0, 1, 2, 3), tip(3, 2, 4, 5, 6), { ...tip(1, 7, 0, 0, 0) }])), 77)
  assert.deepEqual(out.map((t) => [t.side, t.finger, t.confidence]), [['right', 2, 0.95], ['left', 1, 0.9], ['right', 3, 0]])
  assert.equal(out[0].observedAt, 77)
  assert.equal(parseLeapFrame({ version: 6 }, 1), null)
})

test('two-point calibration projects along a rotated key row and reports offset in row lengths', async () => {
  const [{ projectTip, makeCalibration }] = await ready
  assert.deepEqual(projectTip(calib, { x: 0, z: 0 }), { t: 0.5, off: 0 })
  // key row running along z instead of x
  const c = makeCalibration({ x: 0, y: 5, z: -100, f: 0.1 }, { x: 0, y: 5, z: 100, f: 0.9 }, 1)
  const q = projectTip(c, { x: 20, z: 0 })
  assert.ok(Math.abs(q.t - 0.5) < 1e-9)
  assert.ok(Math.abs(Math.abs(q.off) - 20 / 250) < 1e-9)
  assert.equal(makeCalibration({ x: 0, y: 0, z: 0, f: 0.5 }, { x: 100, y: 0, z: 0, f: 0.6 }, 1), null)
  assert.equal(makeCalibration({ x: 0, y: 0, z: 0, f: 0 }, { x: 10, y: 0, z: 0, f: 1 }, 1), null)
  assert.equal(makeCalibration({ x: 0, y: 0, z: 0, f: 0 }, { x: 100, y: 0, z: NaN, f: 1 }, 1), null)
  // no measured lift direction: never defaulted to a table-top sign
  assert.equal(makeCalibration({ x: 0, y: 0, z: 0, f: 0 }, { x: 100, y: 0, z: 0, f: 1 }), null)
  assert.equal(makeCalibration({ x: 0, y: 0, z: 0, f: 0 }, { x: 100, y: 0, z: 0, f: 1 }, 0), null)
})

test('wire lifecycle: connect, background request, stream, stale data, disconnect reset, retry, stop', async () => {
  const h = harness()
  const { tracker, states } = await h.make()
  tracker.calib = calib
  tracker.start()
  const socket = FakeSocket.all[0]
  assert.equal(socket.url, 'ws://127.0.0.1:6437/v6.json')
  assert.equal(tracker.state, 'connecting')
  socket.open()
  assert.equal(tracker.state, 'connected')
  assert.deepEqual(JSON.parse(socket.sent[0]), { background: true })
  socket.say('not json'); socket.say('{"version":6}')
  assert.equal(tracker.state, 'connected')
  h.clock.t = 1100
  socket.say(frame([right], [tip(1, 1, 0, 20, 0)]))
  assert.equal(tracker.state, 'streaming')
  const obs = tracker.getObservation()
  assert.deepEqual(obs, { active: true, calibrated: true, observedAt: 1100, source: 'ultraleap',
    fingertips: [{ t: 0.5, off: 0, side: 'right', finger: 2, confidence: 0.95, observedAt: 1100 }] })
  assert.equal(tracker.fresh(), true)
  h.clock.t = 1090
  assert.equal(tracker.fresh(), false)
  assert.equal(tracker.describe().framesPerSecond, 0)
  const [, , { readiness }] = await ready
  assert.equal(readiness(tracker.describe()).code, 'quiet')
  h.clock.t = 1700
  assert.equal(tracker.fresh(), false)
  socket.drop()
  assert.equal(tracker.state, 'unreachable')
  assert.deepEqual(tracker.getObservation().fingertips, [])
  assert.equal(tracker.getObservation().observedAt, null)
  assert.equal(h.timers.at(-1).ms, 2000)
  h.timers.at(-1).fn()
  assert.equal(FakeSocket.all.length, 2)
  FakeSocket.all[1].drop()
  const pending = h.timers.at(-1)
  tracker.stop()
  assert.equal(tracker.state, 'off')
  assert.equal(pending.cancelled, true)
  assert.equal(FakeSocket.all[1].closed, true)
  assert.deepEqual(states.slice(0, 4), ['connecting', 'connected', 'streaming', 'unreachable'])
  assert.equal(states.at(-1), 'off')
})

test('missing WebSocket or a throwing constructor is reported as unreachable', async () => {
  const [{ createLeapTracker }] = await ready
  const a = createLeapTracker({ WebSocketImpl: null, setTimer: () => 1, clearTimer: () => {} })
  a.start(); assert.equal(a.state, 'unreachable')
  const b = createLeapTracker({ WebSocketImpl: class { constructor() { throw new Error('blocked') } }, setTimer: () => 1, clearTimer: () => {} })
  b.start(); assert.equal(b.state, 'unreachable')
})

test('hovering tips are not offered as candidates; stale frames and low confidence stay unknown in coaching', async () => {
  const [, { attributeFingering }] = await ready
  const h = harness()
  const { tracker } = await h.make()
  tracker.calib = calib
  tracker.start(); const socket = FakeSocket.all[0]; socket.open()
  const keys = [{ pitch: 60, cx: 0, w: 20, black: false }, { pitch: 61, cx: 20, w: 20, black: true }, { pitch: 62, cx: 40, w: 20, black: false }]
  // key 61 sits at t = 0.5: right index low over it, left thumb hovering 120 mm higher over the same place
  h.clock.t = 1100
  socket.say(frame([right, { id: 2, type: 'left', confidence: 0.9 }], [tip(1, 1, 0, 20, 0), tip(2, 0, 0, 140, 0)]))
  const event = (observation, now) => ({ pitch: 61, note: { pitch: 61, hand: 'right', finger: 2 }, keys, observation, now })
  const good = attributeFingering(event(tracker.getObservation(), 1150))
  assert.equal(good.status, 'match')
  assert.match(attributeFingering(event({ ...tracker.getObservation(), fingertips: [] }, 1150)).statusText, /^Airwave sensor|No fingertip/)
  const stale = attributeFingering(event(tracker.getObservation(), 1400))
  assert.equal(stale.status, 'unknown'); assert.equal(stale.reason, 'stale')
  assert.match(stale.statusText, /^Airwave sensor observation/)
  assert.equal(stale.affectsScore, false)
  h.clock.t = 1110
  socket.say(frame([{ ...right, confidence: 0.4 }], [tip(1, 1, 0, 20, 0)]))
  assert.equal(attributeFingering(event(tracker.getObservation(), 1150)).reason, 'low-confidence')
  // camera observations keep their original wording
  const cam = attributeFingering({ ...event({ active: true, calibrated: true, observedAt: 0, fingertips: [] }, 900) })
  assert.match(cam.statusText, /^Camera observation/)
})

test('a tilted keyboard uses the local key height for both directions of lift', async () => {
  const [{ createLeapTracker, makeCalibration }] = await ready
  for (const sign of [1, -1]) {
    let send
    const tracker = createLeapTracker({ now: () => 10, transport: { kind: 'native-helper',
      open(h) { send = h.onMessage; return { close() {} } } } })
    tracker.calib = makeCalibration({ x: 300, y: 200, z: 0, f: 0 }, { x: -300, y: 200 + sign * 80, z: 0, f: 1 }, sign)
    tracker.start()
    try {
      send({ t: 'frame', hands: [{ side: 'right', conf: 1, tips: [
        [300, 200 + sign * 70, 0], [-300, 200 + sign * 105, 0], null, null, null
      ] }] })
      assert.deepEqual(tracker.fingertipsOverKeys().map(t => t.finger), [2], 'the raised thumb is excluded and index remains visible')
    } finally { tracker.stop() }
  }
})

test('a key check estimates drift towards higher notes even with mirrored X and rejects unreliable tips', async () => {
  const [{ makeCalibration }, , { keyDriftMm }] = await ready
  const keys = [{ pitch: 60, cx: 2 }, { pitch: 61, cx: 3 }, { pitch: 62, cx: 5 }]
  const index = { t: 1 / 3 + 0.02, off: 0.01, side: 'right', finger: 2, confidence: 1 }
  for (const sign of [-1, 1]) {
    const row = makeCalibration({ x: 100, y: 5, z: 0, f: 0.25 }, { x: 100 + 180 * sign, y: 5, z: 240, f: 0.75 }, sign)
    assert.equal(keyDriftMm(row, [index], keys, 61), 12)
    assert.equal(keyDriftMm(row, [{ ...index, t: 1 / 3 - 0.02 }], keys, 61), -12)
    assert.equal(keyDriftMm(row, [index], keys, 66), null)
    for (const fingers of [[], [index, index], ...[{ confidence: 0.2 }, { finger: 4 }, { side: 'left' }, { off: -2 }, { t: NaN }].map(p => [{ ...index, ...p }])]) {
      assert.equal(keyDriftMm(row, fingers, keys, 61), null)
    }
  }
})

test('calibration samples the named finger only: fresh, confident and on the named hand', async () => {
  const h = harness()
  const { tracker } = await h.make()
  tracker.start(); const socket = FakeSocket.all[0]; socket.open()
  assert.deepEqual(tracker.sampleFinger('right', 2, { at: 1000 }), { ok: false, reason: 'not-streaming' })
  h.clock.t = 1100
  socket.say(frame([right, { id: 2, type: 'left', confidence: 0.95 }], [tip(1, 1, 10, 20, 5), tip(1, 2, 30, 25, 5), tip(2, 1, 99, 1, 99)]))
  assert.deepEqual(tracker.sampleFinger('right', 2, { at: 1150 }), { ok: true, point: { x: 10, y: 20, z: 5 } })
  assert.deepEqual(tracker.sampleFinger('left', 2, { at: 1150 }).point, { x: 99, y: 1, z: 99 })
  assert.equal(tracker.sampleFinger('right', 5, { at: 1150 }).reason, 'no-finger')
  assert.equal(tracker.sampleFinger('right', 2, { at: 1400 }).reason, 'stale')
  socket.say(frame([{ ...right, confidence: 0.5 }], [tip(1, 1, 10, 20, 5)]))
  assert.equal(tracker.sampleFinger('right', 2, { at: 1150 }).reason, 'low-confidence')
})

test('lift direction is measured from the same finger and ambiguous lifts are rejected', async () => {
  const [{ liftDirection }] = await ready
  assert.equal(liftDirection(20, 90), 1)       // sensor below the hand (table top): lifting raises Y
  assert.equal(liftDirection(300, 220), -1)    // sensor above the hand (overhead): lifting lowers Y
  assert.equal(liftDirection(20, 40), null)    // under 25 mm: cannot tell which way is up
  assert.equal(liftDirection(20, NaN), null)
})

for (const [name, lift, pressY, hoverY] of [['table-top sensor (lift raises Y)', 1, 20, 120], ['overhead sensor (lift lowers Y)', -1, 300, 200]]) {
  test(`hover filtering follows the measured lift direction: ${name}`, async () => {
    const [, { attributeFingering }] = await ready
    const h = harness()
    const { tracker } = await h.make()
    tracker.calib = { a: { x: -100, y: pressY, z: 0, f: 0 }, b: { x: 100, y: pressY, z: 0, f: 1 }, lift }
    tracker.start(); const socket = FakeSocket.all[0]; socket.open()
    const keys = [{ pitch: 60, cx: 0, w: 20, black: false }, { pitch: 61, cx: 20, w: 20, black: true }, { pitch: 62, cx: 40, w: 20, black: false }]
    const ask = (when) => attributeFingering({ pitch: 61, note: { pitch: 61, hand: 'right', finger: 2 }, keys, observation: tracker.getObservation(), now: when })
    h.clock.t = 1100
    // right index at the pressing height and left thumb hovering over the same key
    socket.say(frame([right, { id: 2, type: 'left', confidence: 0.9 }], [tip(1, 1, 0, pressY, 0), tip(2, 0, 0, hoverY, 0)]))
    assert.equal(tracker.getObservation().fingertips.length, 1)
    assert.equal(ask(1150).status, 'match')
    // the same two tips with the heights swapped: now the LEFT thumb is the one at the keys
    h.clock.t = 1200
    socket.say(frame([right, { id: 2, type: 'left', confidence: 0.9 }], [tip(1, 1, 0, hoverY, 0), tip(2, 0, 0, pressY, 0)]))
    const swapped = tracker.getObservation().fingertips
    assert.deepEqual(swapped.map((t) => [t.side, t.finger]), [['left', 1]])
    assert.equal(ask(1250).status, 'mismatch')
  })
}

test('an experimental source coaches any key count; the camera keeps its 24-key limit', async () => {
  const { mountCameraCoach } = await import('../renderer/camera-coach.js')
  const elements = { coachEnabled: { checked: false }, coachFeedback: { hidden: true, textContent: '', dataset: {} } }
  const original = global.document
  global.document = { getElementById: (id) => elements[id] }
  try {
    const settings = { fingerCoaching: true }
    const keys = Array.from({ length: 49 }, (_, i) => ({ pitch: 36 + i, cx: i * 10, w: 10, black: false }))
    const tip = (t) => ({ side: 'right', finger: 2, t, off: 0, confidence: 0.95, observedAt: 1000 })
    const observation = (source) => ({ active: true, calibrated: true, observedAt: 1000, source, fingertips: [tip(0.5)] })
    const run = (tracker, count) => {
      const coach = mountCameraCoach({ settings, save() {}, getTracker: () => tracker, getKeys: () => keys, getKeyCount: () => count })
      const realNow = performance.now
      performance.now = () => 1100
      try { coach.notePlayed(60, { pitch: 60, hand: 'right', finger: 2 }) } finally { performance.now = realNow }
      return elements.coachFeedback.textContent
    }
    const camera = run({ getObservation: () => observation(undefined) }, 49)
    assert.match(camera, /^Camera coaching currently covers one 24-key keyboard\.$/)
    for (const count of [49, 48]) {
      const native = run({ getObservation: () => observation('ultraleap') }, count)
      assert.doesNotMatch(native, /24-key/)
      assert.match(native, /^Suggested finger 2: observed 2, right hand\.$/)
    }
  } finally { if (original === undefined) delete global.document; else global.document = original }
})

test('tester report and diagnostics carry counts and flags only', async () => {
  const [, , { airwaveReport, readiness }] = await ready
  const h = harness()
  const { tracker } = await h.make()
  tracker.calib = calib
  tracker.start(); const socket = FakeSocket.all[0]; socket.open()
  socket.say(JSON.stringify({ version: 6 }))
  socket.say(JSON.stringify({ event: { type: 'deviceEvent', state: { id: 'SERIAL-ABC123', attached: true, streaming: true, type: 'peripheral' } } }))
  for (let i = 0; i < 5; i++) { h.clock.t += 11; socket.say(frame([right], [tip(1, 1, 123.456, 20, 9.87)])) }
  const d = tracker.describe()
  assert.equal(d.frames, 5); assert.equal(d.framesWithHands, 5); assert.equal(d.serverVersion, 6)
  assert.deepEqual(d.devices, [{ attached: true, streaming: true, kind: 'peripheral' }])
  const report = airwaveReport({ version: '0.3.0-test', platform: 'Windows', selected: true, leap: d, airwaveMidi: false, calibrationAccepted: 2, calibrationRejected: 1 })
  for (const secret of ['SERIAL-ABC123', '123.456', '9.87', '/Users', 'C:\\']) assert.equal(report.includes(secret) || JSON.stringify(d).includes(secret), false, secret)
  assert.match(report, /UNVERIFIED/)
  assert.match(report, /does not show that no other interface exists/)
  assert.match(report, /Frames received: 5/)
  assert.match(report, /Protocol version reported: 6/)
  assert.match(report, /Device events: peripheral, attached, streaming/)
  assert.match(report, /Receiving fingertips/)
  // a failed runtime search is listed in the report: system locations and names only
  const missing = { ...d, route: 'native-helper', state: 'runtime-missing', native: { runtime: 'missing', device: null, abiMatch: null, helperExitCode: 3, errors: 0, devicesAttached: 0,
    search: { tried: ['/Applications/Ultraleap Hand Tracking.app/Contents/LeapSDK/lib', '(system library search)'], seen: ['app:Ultraleap Hand Tracking.app', 'lib:/Library/Application Support/Ultraleap/LeapSDK/lib/libLeapC.5.dylib'] } } }
  const mr = airwaveReport({ version: '0.3.0-test', platform: 'Mac', selected: true, leap: missing, airwaveMidi: true })
  assert.match(mr, /Ultraleap runtime search: tried \/Applications\/Ultraleap Hand Tracking\.app\/Contents\/LeapSDK\/lib; \(system library search\)/)
  assert.match(mr, /Ultraleap runtime search, seen: app:Ultraleap Hand Tracking\.app; lib:\/Library\/Application Support\/Ultraleap\/LeapSDK\/lib\/libLeapC\.5\.dylib/)
  assert.match(mr, /file paths from your home folder/)
  assert.equal(mr.includes('/Users'), false)
  // readiness explains each situation
  assert.match(readiness({ state: 'runtime-missing' }, 'Windows').action, /LeapC\.dll/)
  assert.match(readiness({ state: 'runtime-missing' }, 'Mac').action, /Gemini V5/)
  assert.match(readiness({ state: 'no-helper' }, 'Windows').action, /Windows/)
  assert.match(readiness({ state: 'unreachable', route: 'websocket' }).action, /6437/)
  assert.equal(readiness({ state: 'service-down' }).code, 'service-down')
  assert.equal(readiness({ state: 'connected', native: { device: null } }).code, 'no-device')
  assert.equal(readiness({ state: 'connected', native: { device: { class: 'SIR170' } } }).code, 'no-hands')
  assert.equal(readiness({ state: 'streaming', lastFrameAgeMs: 5000, framesWithHands: 3 }).code, 'quiet')
  assert.equal(readiness({ state: 'streaming', lastFrameAgeMs: 10, framesWithHands: 0 }).code, 'no-hands')
})

test('stored settings for the source and its calibration validate', async () => {
  const [, , , { validStoredValue }] = await ready
  assert.equal(validStoredValue('lumi.settings', { fingerSource: 'airwave', airCalib: calib }), true)
  assert.equal(validStoredValue('lumi.settings', { fingerSource: 'other' }), false)
  assert.equal(validStoredValue('lumi.settings', { airCalib: { a: { x: 1 }, b: calib.b } }), false)
  assert.equal(validStoredValue('lumi.settings', { airCalib: { ...calib, lift: 0 } }), false)
  assert.equal(validStoredValue('lumi.settings', { airCalib: { ...calib, n: 49 } }), true)
  for (const c of [null, { x: 0, y: 22, z: 0, f: 0.5 }]) {
    assert.equal(validStoredValue('lumi.settings', { airCalib: { ...calib, n: 49, c } }), true)
  }
  for (const c of [{ x: 12 }, [], { x: 'x', y: 1, z: 1, f: 0.5 }]) {
    assert.equal(validStoredValue('lumi.settings', { airCalib: { ...calib, n: 49, c } }), false)
  }
  assert.equal(validStoredValue('lumi.settings', { airCalib: { ...calib, n: '49' } }), false)
  assert.equal(validStoredValue('lumi.settings', { airCalib: { ...calib, n: 49, keyboardId: 'piano-A' } }), true)
  assert.equal(validStoredValue('lumi.settings', { airCalib: { ...calib, n: 49, keyboardId: [] } }), false)
})

test('Airwave rate describes the current stream, without counting frames or downtime from a previous connection', async () => {
  const h = harness()
  const { tracker } = await h.make()
  try {
    tracker.start()
    const stream = (s, fps) => {
      s.open()
      const start = h.clock.t
      for (let i = 0; i <= fps; i++) {
        h.clock.t = start + i * 1000 / fps
        s.say(frame([], []))
      }
    }
    stream(FakeSocket.all[0], 90)
    assert.equal(tracker.describe().framesPerSecond, 90)
    FakeSocket.all[0].drop()
    h.clock.t += 32000
    h.timers.at(-1).fn()
    const next = FakeSocket.all[1]
    stream(next, 60)
    assert.equal(tracker.describe().framesPerSecond, 60)
    assert.equal(tracker.describe().frames, 152, 'retain the session frame total')
    h.clock.t += 3000
    assert.equal(tracker.describe().framesPerSecond, 0)
    next.say(frame([], []))
    assert.equal(tracker.describe().framesPerSecond, 0, 'wait for a new rate sample after a gap')
  } finally { tracker.stop() }
})

test('legacy tracker ignores null messages and drops old fingertips on a device detach', async () => {
  const { tracker } = await harness().make()
  tracker.calib = calib
  try {
    tracker.start()
    const s = FakeSocket.all[0]
    s.open()
    s.say('null')
    s.say(frame([right], [tip(1, 1, 0, 20, 0)]))
    assert.equal(tracker.fingertipsOverKeys().length, 1)
    s.say(JSON.stringify({ event: { type: 'deviceEvent', state: { attached: false, streaming: false } } }))
    assert.equal(tracker.state, 'connected')
    assert.equal(tracker.sampleFinger('right', 2).ok, false)
    assert.deepEqual(tracker.fingertipsOverKeys(), [])
  } finally { tracker.stop() }
})

test('an immediate helper exit cannot leave a dead handle blocking the next attempt', async () => {
  let opened = 0, closed = 0
  const retry = harness({ transport: { kind: 'native-helper', open(h) {
    if (++opened === 1) h.onMessage({ t: 'exit', code: 1 })
    else h.onMessage({ t: 'service', state: 'connected' })
    return { close() { closed++ } }
  } } })
  const { tracker } = await retry.make()
  try {
    tracker.start()
    assert.equal(tracker.state, 'unreachable')
    retry.timers.at(-1).fn()
    assert.equal(opened, 2)
    assert.equal(closed, 1)
    assert.equal(tracker.state, 'connected')
  } finally { tracker.stop() }
  assert.equal(closed, 2)
})

test('native connection timeout recovers, empty hands, detach and restarts clear current data', async () => {
  const [{ createLeapTracker }, , { readiness }] = await ready
  let next, closed = 0, clock = 0
  const timers = new Map()
  const tracker = createLeapTracker({ now: () => clock, setTimer(fn, ms) { timers.set(fn, ms); return fn },
    clearTimer(fn) { timers.delete(fn) }, transport: { kind: 'native-helper', open(h) { next = h.onMessage; h.onOpen(); return { close() { closed++ } } } } })
  const advance = () => {
    const [fn, ms] = [...timers][0] || []
    assert.ok(ms >= 1000 && ms <= 10000, 'expected a bounded retry timer')
    timers.delete(fn); clock += ms; fn()
  }
  tracker.start()
  const first = next
  next({ t: 'runtime', state: 'loaded', from: 'roli-airwave' })
  next({ t: 'services', roli: false, ultraleap: true })
  next({ t: 'error', stage: 'poll', code: 123 })
  advance()
  assert.equal(tracker.state, 'service-down')
  assert.match(readiness(tracker.describe(), 'Mac').action, /libtrack_server/)
  assert.equal(closed, 1)
  advance()
  first({ t: 'service', state: 'connected' })
  assert.equal(tracker.state, 'connecting')
  next({ t: 'runtime', state: 'loaded', from: 'roli-airwave' })
  next({ t: 'service', state: 'connected' })
  assert.equal(timers.size, 0)
  next({ t: 'device', state: 'attached', class: 'SIR170' })
  next({ t: 'frame', hands: [{ side: 'right', conf: 1, tips: [null, [0, 0, 5], null, null, null] }] })
  assert.equal(tracker.describe().currentFingers, 1)
  next({ t: 'frame', hands: [] })
  assert.equal(readiness(tracker.describe()).code, 'no-hands')
  assert.equal(tracker.describe().framesWithHands, 1)
  next({ t: 'device', state: 'lost' })
  assert.equal(tracker.state, 'connected')
  assert.equal(tracker.describe().lastFrameAgeMs, null)
  assert.equal(tracker.describe().native.deviceFailed, false)
  next({ t: 'device', state: 'failed' })
  assert.equal(tracker.describe().native.deviceFailed, true)
  assert.match(readiness(tracker.describe()).title, /failed to start/)
  next({ t: 'device', state: 'attached', class: 'SIR170' })
  assert.equal(tracker.describe().native.deviceFailed, false)
  next({ t: 'exit', code: 1 })
  advance()
  next({ t: 'service', state: 'connected' })
  const after = tracker.describe()
  assert.equal(after.native.device, null)
  assert.equal(after.native.runtime, null)
  assert.equal(after.native.services, null)
  assert.equal(after.native.helperExitCode, null)
  assert.equal(readiness(after).code, 'no-device')
  tracker.stop()
  assert.equal(timers.size, 0)
})

test('slow diagnostics finish across automatic helper retries and cancel on a manual reconnect', async (t) => {
  const [, , { mountAirwaveSource }] = await ready
  const old = { window: global.window, document: global.document, keylightNative: global.keylightNative }
  const controls = {}, reports = [], pending = new Map(), notices = []
  let deliver, finish
  t.mock.method(globalThis, 'setTimeout', (fn, delay) => { pending.set(fn, delay); return fn })
  t.mock.method(globalThis, 'clearTimeout', (fn) => pending.delete(fn))
  t.mock.method(URL, 'createObjectURL', (blob) => { reports.push(blob); return 'blob:report' })
  global.window = { addEventListener() {} }
  global.document = {
    getElementById: (id) => (controls[id] ||= { parentElement: {}, dataset: {}, textContent: '' }),
    createElement: () => ({ click() {}, remove() {} }), body: { append() {} }
  }
  global.keylightNative = { airwave: {
    onMessage(fn) { deliver = fn; return () => {} }, async start() { return { ok: true } }, async stop() {},
    diagnostics() { return new Promise((resolve) => { finish = resolve }) }
  } }
  let source
  try {
    source = mountAirwaveSource({ platform: 'Mac', version: 'test', settings: {}, getKeys: () => null,
      airwaveMidi: () => false, save() {}, notice: (message) => notices.push(message) })
    controls.airToggle.onclick()
    deliver({ t: 'runtime', state: 'loaded', from: 'roli-airwave' })
    deliver({ t: 'exit', code: 5 })
    const report = controls.airReport.onclick()
    const [retry] = [...pending].find(([, ms]) => ms === 2000)
    retry()
    deliver({ t: 'runtime', state: 'loaded', from: 'service-app' })
    deliver({ t: 'service', state: 'connected' })
    finish({ os: 'mac', processes: ['libtrack_server'] })
    await report
    assert.equal(reports.length, 1)
    const body = await reports[0].text()
    assert.match(body, /Helper exit code: 5/)
    assert.match(body, /libtrack_server/)
    assert.doesNotMatch(controls.airHelp.textContent, /libtrack_server/, 'do not attach stale guidance to the new attempt')
    const stale = controls.airReport.onclick()
    controls.airToggle.onclick()
    controls.airToggle.onclick()
    finish({ os: 'mac', processes: [] })
    await stale
    assert.equal(reports.length, 1)
    assert.equal(controls.airReport.disabled, false)
    assert.match(notices.at(-1), /Tracking changed/)
  } finally {
    source?.stop()
    for (const [k, v] of Object.entries(old)) if (v === undefined) delete global[k]; else global[k] = v
  }
})

test('a burst of poll errors restarts a connected helper once, and good frames reset the burst', async () => {
  const [{ createLeapTracker }] = await ready
  const timers = new Map()
  let next, opens = 0, closes = 0, clock = 0
  const tracker = createLeapTracker({ now: () => clock,
    setTimer(fn, ms) { timers.set(fn, ms); return fn }, clearTimer(fn) { timers.delete(fn) },
    transport: { kind: 'native-helper', open(h) {
      opens++; next = h.onMessage; h.onOpen()
      return { close() { closes++ } }
    } } })
  const fail = () => { clock += 200; next({ t: 'error', stage: 'poll', code: 123 }) }
  const frame = { t: 'frame', hands: [{ side: 'right', conf: 1, tips: [null, [1, 2, 3], null, null, null] }] }
  tracker.start()
  try {
    next({ t: 'service', state: 'connected' })
    for (let i = 0; i < 4; i++) fail()
    next(frame)
    for (let i = 0; i < 4; i++) fail()
    assert.equal(tracker.state, 'streaming')
    assert.equal(tracker.describe().currentFingers, 1)
    for (let i = 0; i < 80; i++) fail()
    assert.equal(tracker.state, 'service-down')
    assert.equal(tracker.describe().currentFingers, 0)
    assert.equal(closes, 1)
    assert.equal(timers.size, 1)
    const [[retry, ms]] = timers
    assert.ok(ms >= 1000 && ms <= 10000)
    timers.delete(retry); retry()
    assert.equal(opens, 2)
    next({ t: 'service', state: 'connected' })
    fail()
    next(frame)
    assert.equal(tracker.state, 'streaming')
    assert.equal(timers.size, 0)
  } finally { tracker.stop() }
})

async function calibrationRig(t, { base = 36, save = () => true, inSettings = () => true, diagnostics } = {}) {
  const [, , { mountAirwaveSource }] = await ready
  const { physicalKeys, noteName } = await import('../renderer/views.js')
  const old = { window: global.window, document: global.document, keylightNative: global.keylightNative }
  const controls = {}, settings = {}, ticks = new Map()
  const keys = physicalKeys(base, 49)
  const notices = []
  let deliver, source, port = { id: 'piano-A', name: 'Piano' }
  t.after(() => {
    source?.stop()
    for (const [k, v] of Object.entries(old)) if (v === undefined) delete global[k]; else global[k] = v
  })
  t.mock.method(globalThis, 'setInterval', (fn, ms) => { ticks.set(ms, fn); return ms })
  t.mock.method(globalThis, 'clearInterval', (id) => ticks.delete(id))
  global.window = { addEventListener() {} }
  global.document = { getElementById: (id) => (controls[id] ||= { parentElement: {}, dataset: {}, textContent: '' }) }
  global.keylightNative = { airwave: {
    onMessage(fn) { deliver = fn; return () => {} }, async start() { return { ok: true } }, async stop() {},
    ...(diagnostics ? { diagnostics } : {})
  } }
  const mount = () => {
    source?.stop()
    source = mountAirwaveSource({ platform: 'Mac', version: 'test', settings,
      getKeys: () => port ? keys : null, keyboard: () => port, airwaveMidi: () => false, save, noteName, inSettings, notice: m => notices.push(m) })
    controls.airToggle.onclick()
  }
  const send = (x, y, z = 0) => deliver({ t: 'frame', hands: [{ side: 'right', conf: 1, tips: [null, [x, y, z], null, null, null] }] })
  mount()
  send(300, 160)
  controls.airCalibrate.onclick()
  source.onNoteOn(base)
  send(-300, 100)
  source.onNoteOn(base + 48)
  assert.match(controls.airHelp.textContent, /Calibration 3/)
  return {
    lift(x, y, z) { for (let i = 0; i < 4; i++) { send(x, y, z); ticks.get(150)?.() } },
    change(id) { port = id ? { id, name: 'Piano' } : null; ticks.get(1000)() },
    check(x = 0, pitch = base + 24, y = 130, z = 0) { send(x, y, z); return source.onNoteOn(pitch) },
    raise(x, y = 85, z = 0) { send(x, y, z); ticks.get(60)?.() },
    emit: m => deliver(m), report: () => source.report(), press: (p, at) => source.onNoteOn(p, at), notices,
    controls, settings, mount, tracker: () => source.tracker, keys, noteName, tick: (ms) => ticks.get(ms)?.()
  }
}

test('a 49-key ROLI Piano can correct two repeatable C5 misses and undo without moving its ends', async t => {
  const r = await calibrationRig(t, { base: 48 })
  r.lift(-300, 45, 0)
  const base = structuredClone(r.settings.airCalib)
  const ui = r.controls
  assert.equal(ui.airMiddle.hidden, false)
  r.check(296, 48, 160)
  assert.match(ui.airKeyCheck.textContent, /matched C3.*4 mm towards higher/)
  r.check(-16)
  assert.match(ui.airKeyCheck.textContent, /^Missed[.] You played C5[.] About 16 mm towards higher keys[.]$/)
  r.check(-17)
  assert.match(ui.airKeyCheck.textContent, /^Missed.*17 mm towards higher/)
  r.check(-298, 96, 100)
  assert.match(ui.airKeyCheck.textContent, /matched C7.*2 mm towards lower/)
  assert.match(r.report(), /Matched by keyboard third: low 1\/1, middle 0\/2, high 1\/1/)
  ui.airMiddle.onclick()
  assert.match(ui.airHelp.textContent, /C5/)
  r.check(-16)
  r.check(-17) // no intervening lift
  assert.match(ui.airHelp.textContent, /Lift/)
  r.raise(-16, 158) // wrong direction
  r.raise(-16, 88, 85) // sliding forwards
  assert.match(ui.airHelp.textContent, /Lift/)
  r.raise(-16)
  assert.match(ui.airHelp.textContent, /C5 again/)
  r.check(-17)
  assert.deepEqual(r.settings.airCalib, { ...base, c: { x: -16.5, y: 130, z: 0, f: 0.5 } })
  assert.match(ui.airCalState.textContent, /3 keys/)
  assert.equal(ui.airMiddle.textContent, 'Redo middle key')
  assert.match(r.report(), /0 matched out of 0/)
  assert.match(r.report(), /Calibration points: 3/)
  r.check(-16.5)
  assert.match(ui.airKeyCheck.textContent, /^Right index matched C5.*Near centre/)
  r.check(300, 48, 160)
  r.check(-300, 96, 100)
  assert.match(r.report(), /3 matched out of 3/)
  assert.doesNotMatch(r.report(), /C[357]|16[.]5|piano-A|mm towards|Near centre|\bx:|\by:|\bz:/)
  r.mount()
  r.check(-16.5)
  assert.match(ui.airKeyCheck.textContent, /matched C5/)
  ui.airReset.onclick()
  assert.match(r.report(), /0 matched out of 0/)
  assert.equal(ui.airKeyCheck.parentElement.hidden, true)
  assert.equal(ui.airCheckRow.hidden, false)
  assert.equal(ui.airWaiting.hidden, false)
  assert.equal(ui.airCountsRow.hidden, false)
  assert.equal(ui.airTotals.textContent, '0 matched, 0 missed, 0 unclear')
  ui.airTwoKeys.onclick()
  assert.deepEqual(r.settings.airCalib, base)
  r.check(-16)
  assert.match(ui.airKeyCheck.textContent, /^Missed/)
})

test('middle key rejects a wrong key, unstable pair, invalid depth and interrupted measurement without a save', async t => {
  const r = await calibrationRig(t)
  r.lift(-300, 45, 0)
  const ui = r.controls, prev = structuredClone(r.settings.airCalib)
  ui.airMiddle.onclick()
  for (const [x, pitch, y, z] of [[-7, 61], [0, 48], [45, 60], [0, 60, 190], [0, 60, 130, 61]]) {
    r.check(x, pitch, y, z)
    assert.match(ui.airHelp.textContent, /Press the centre of C4/)
  }
  r.check(-16); r.raise(-16); r.check(5)
  assert.match(ui.airHelp.textContent, /Press the centre of C4/)
  assert.match(r.notices.at(-1), /two readings differed/)
  assert.deepEqual(r.settings.airCalib, prev)
  r.check(-16)
  ui.airCalibrate.onclick()
  r.raise(-16)
  assert.deepEqual(r.settings.airCalib, prev)
  r.check(-16)
  ui.airMiddle.onclick()
  r.check(-16)
  r.change('piano-B')
  assert.equal(r.tracker().calib, null)
  assert.equal(ui.airMiddle.hidden, true)
  assert.deepEqual(r.settings.airCalib, prev)
  r.change('piano-A')
  r.settings.airCalib.c = { ...prev.a, f: 0.5 }
  r.mount()
  assert.ok(r.tracker().calib && !r.tracker().calib.c, 'bad saved centre degrades to the original two anchors')
  assert.match(r.report(), /Calibration points: 2/)
})

test('redo uses raw endpoints and a failed save keeps the live calibration', async t => {
  const r = await calibrationRig(t, { save: () => false })
  r.lift(-300, 45, 0)
  for (const x of [-23, 18]) {
    r.controls.airMiddle.onclick()
    r.check(x); r.raise(x); r.check(x)
    assert.equal(r.tracker().calib.c.x, x)
    assert.match(r.notices.at(-1), /could not be saved/)
    r.check(x)
    assert.match(r.controls.airKeyCheck.textContent, /matched/)
  }
})

test('key checks separate missing depth, ambiguous evidence, stale input and a wrong finger from alignment', async t => {
  const r = await calibrationRig(t)
  r.lift(-300, 45, 0)
  r.check(0, 60, 130, 100)
  assert.match(r.controls.airKeyCheck.textContent, /^Unclear.*forward or back/)
  r.press(60, performance.now() + 300)
  assert.match(r.controls.airKeyCheck.textContent, /^Unclear.*too old/)
  const one = [0, 130, 0]
  r.emit({ t: 'frame', hands: [{ side: 'right', conf: 1, tips: [null, one, one, null, null] }] })
  r.press(60)
  assert.match(r.controls.airKeyCheck.textContent, /^Unclear.*Near centre/)
  r.emit({ t: 'frame', hands: [{ side: 'right', conf: 1, tips: [null, null, one, null, null] }] })
  r.press(60)
  assert.match(r.controls.airKeyCheck.textContent, /^Missed.*finger 3/)
  assert.match(r.report(), /0 matched, 1 missed, 3 unclear/)
  assert.match(r.report(), /mismatch 1, missing-finger 0, off-row 1, ambiguous 1, stale 1/)
})

test('disconnecting before pressing the first key cancels calibration, including the first prompt', async t => {
  const r = await calibrationRig(t), ui = r.controls
  r.lift(-300, 45, 0)
  ui.airCalibrate.onclick()
  assert.match(ui.airHelp.textContent, /Calibration 1 of 3/)
  r.change(null)
  assert.doesNotMatch(ui.airHelp.textContent, /Calibration 1 of 3/)
  assert.equal(ui.airCalibrate.disabled, true)
  assert.equal(ui.airCheckRow.hidden, true)
  assert.equal(ui.airCountsRow.hidden, true)
  r.change('piano-A')
  assert.equal(ui.airCheckRow.hidden, false)
  assert.equal(ui.airWaiting.hidden, false)
  assert.equal(ui.airCalibrate.textContent, 'Calibrate keys')
})

test('one-click recovery refreshes service probes and only restarts our helper, preserving calibration and previous checks', async t => {
  const r = await calibrationRig(t), ui = r.controls
  r.lift(-300, 45, 0)
  r.check()
  const base = structuredClone(r.tracker().calib)
  r.emit({ t: 'runtime', state: 'loaded', from: 'roli-airwave' })
  r.emit({ t: 'services', roli: false, ultraleap: true })
  r.emit({ t: 'device', state: 'lost' })
  assert.equal(ui.airRecovery.hidden, false)
  assert.equal(ui.airMacSteps.hidden, false)
  assert.match(ui.airHelp.textContent, /libtrack_server.*com.roli.airwave.service/)
  const before = ui.airHelp.textContent
  r.emit({ t: 'service', state: 'down' })
  ui.airRetry.onclick()
  assert.equal(ui.airRecovery.hidden, false)
  assert.equal(ui.airRetry.ariaDisabled, 'true')
  assert.equal(ui.airHelp.textContent, before)
  assert.equal(r.tracker().describe().native.services, null)
  assert.equal(r.tracker().reconnect(), false, 'no second launch while connecting')
  r.emit({ t: 'runtime', state: 'loaded', from: 'roli-airwave' })
  r.emit({ t: 'services', roli: true, ultraleap: false })
  r.emit({ t: 'service', state: 'connected' })
  assert.equal(ui.airRetry.ariaDisabled, 'false')
  assert.doesNotMatch(ui.airHelp.textContent, /libtrack_server/)
  r.check()
  assert.equal(ui.airRecovery.hidden, true)
  assert.deepEqual(r.tracker().calib, base)
  assert.match(r.report(), /2 matched out of 2/)
  ui.airToggle.onclick()
  assert.equal(r.tracker().reconnect(), false, 'stays off until explicitly connected')
  assert.equal(ui.airMiddle.disabled, true)
})

test('middle correction follows the measured interval, is monotone, and preserves depth, ends and both axis orders', async () => {
  const [{ makeCalibration, projectTip }, , { middleKey }] = await ready
  const { physicalKeys } = await import('../renderer/views.js')
  for (const [base, count] of [[48, 24], [48, 49], [21, 88]]) {
    const keys = physicalKeys(base, count)
    const width = keys.at(-1).cx - keys[0].cx
    for (const sign of [-1, 1]) for (const order of [true, false]) for (const lift of [-1, 1]) {
      const location = (f, drift = 0, depth = 0) => {
        const along = (f - 0.5) * width * 21 + drift
        return { x: sign * (0.96 * along - 0.28 * depth), z: 0.28 * along + 0.96 * depth, y: 210 + f * 15, f }
      }
      const [a, b] = order ? [location(0), location(0.75)] : [location(0.75), location(0)]
      const pair = makeCalibration(a, b, lift)
      const mid = middleKey(pair, keys)
      assert.ok(Math.abs(mid.f - 0.375) <= 0.5 / width + 1e-8)
      assert.equal(keys.find(k => k.pitch === mid.pitch).black, false)
      const c = location(mid.f, 16.5, 5)
      const three = makeCalibration(a, b, lift, { c })
      assert.ok(three)
      assert.deepEqual(pair, makeCalibration(a, b, lift, { c: null }))
      assert.ok(Math.abs(projectTip(three, c).t - mid.f) < 1e-12)
      let prev = -Infinity
      for (let i = -10; i <= 105; i++) {
        const point = location(i / 100, 0, 6)
        const p = projectTip(pair, point), q = projectTip(three, point)
        assert.ok(q.t > prev)
        assert.equal(q.off, p.off)
        if (i <= 0 || i >= 75) assert.ok(Math.abs(p.t - q.t) < 1e-10)
        prev = q.t
      }
      for (const bad of [a, b, { ...c, f: Infinity }, { ...c, y: c.y + 70 }, location(c.f, -55), location(c.f, 0, 75)]) {
        assert.equal(makeCalibration(a, b, lift, { c: bad }), null)
      }
    }
  }
})

test('third resting height follows the keyboard surface for either lift direction', async () => {
  const [{ makeCalibration, createLeapTracker }] = await ready
  for (const lift of [-1, 1]) {
    let send
    const tracker = createLeapTracker({ now: () => 1, transport: { kind: 'native-helper',
      open(h) { send = h.onMessage; return { close() {} } } } })
    tracker.start()
    try {
      const c = { f: 0.5, x: 12, z: 0, y: 20 + lift * 25 }
      tracker.calib = makeCalibration(calib.a, calib.b, lift, { c })
      for (const [x, y] of [[12, c.y], [-44, 20 + lift * 12.5], [56, 20 + lift * 12.5], [100, 20]]) {
        for (const distance of [58, 62]) {
          send({ t: 'frame', hands: [{ side: 'right', conf: 1, tips: [null, [x, y + lift * distance, 0], null, null, null] }] })
          assert.equal(tracker.getObservation().fingertips.length, distance < 60 ? 1 : 0)
        }
      }
    } finally { tracker.stop() }
  }
})

test('moving along a sloped keyboard or reaching forward is not a lift', async (t) => {
  const r = await calibrationRig(t)
  r.lift(300, 160, 0)
  assert.equal(r.tracker().calib, null)
  r.lift(-300, 160, 175)
  assert.equal(r.tracker().calib, null)
  r.lift(-286, 45, -9)
  assert.equal(r.tracker().calib.lift, -1)
})

test('calibration follows the same MIDI port across unplug and restart, never a same-name replacement', async (t) => {
  const r = await calibrationRig(t)
  r.lift(-300, 45, 0)
  assert.equal(r.check(), true)
  assert.match(r.controls.airKeyCheck.textContent, /Right index matched/)
  r.change(null)
  r.change('piano-A')
  r.mount()
  assert.equal(r.check(), true)
  r.change(null)
  r.change('piano-B')
  assert.equal(r.check(), false)
  assert.equal(r.tracker().calib, null)
  assert.equal(r.controls.airCalState.textContent, 'Not set')
  assert.equal(r.controls.airKeyCheck.textContent, '')
  r.mount()
  assert.equal(r.check(), false)
  r.change('piano-A')
  assert.equal(r.check(), true)
  assert.equal(r.settings.airCalib.keyboardId, 'piano-A')
  delete r.settings.airCalib.keyboardId
  r.mount()
  assert.equal(r.check(), false, 'do not assume an old anonymous calibration fits a known piano')
})

test('a live key check is cleared when the keyboard or sensor goes away', async (t) => {
  const [, , { mountAirwaveSource }] = await ready
  const { physicalKeys } = await import('../renderer/views.js')
  const old = { window: global.window, document: global.document, keylightNative: global.keylightNative }
  const controls = {}
  let deliver, refresh, source
  const piano = physicalKeys(36, 49)
  let keys = piano
  t.mock.method(globalThis, 'setInterval', (fn) => { refresh = fn; return 100 })
  t.mock.method(globalThis, 'clearInterval', () => {})
  global.window = { addEventListener() {} }
  global.document = { getElementById: (id) => (controls[id] ||= { parentElement: {}, dataset: {}, textContent: '' }) }
  global.keylightNative = { airwave: {
    onMessage(fn) { deliver = fn; return () => {} }, async start() { return { ok: true } }, async stop() {}
  } }
  const hand = { t: 'frame', hands: [{ side: 'right', conf: 1, tips: [null, [0, 20, 0], null, null, null] }] }
  try {
    source = mountAirwaveSource({ platform: 'Mac', version: 'test', settings: { airCalib: { ...calib, n: 49 } },
      getKeys: () => keys, airwaveMidi: () => false, save() {}, notice() {} })
    controls.airToggle.onclick()
    deliver(hand)
    source.onNoteOn(60)
    assert.match(controls.airKeyCheck.textContent, /Right index matched/)
    keys = null
    refresh()
    assert.equal(controls.airKeyCheck.textContent, '')
    keys = piano
    refresh()
    assert.equal(controls.airKeyCheck.parentElement.hidden, true)
    source.onNoteOn(60)
    assert.equal(controls.airKeyCheck.parentElement.hidden, false)
    deliver({ t: 'device', state: 'lost' })
    deliver(hand)
    assert.equal(controls.airKeyCheck.textContent, '')
    assert.equal(controls.airKeyCheck.parentElement.hidden, true)
  } finally {
    source?.stop()
    for (const [k, v] of Object.entries(old)) if (v === undefined) delete global[k]; else global[k] = v
  }
})

test('Airwave key checks and coaching reject the same off-row tips on either side of a long keyboard', async () => {
  const [{ makeCalibration }, { attributeFingering }, { keyDriftMm }] = await ready
  const row = makeCalibration({ x: 0, y: 0, z: 0, f: 0 }, { x: 600, y: 0, z: 0, f: 1 }, 1)
  for (const n of [24, 48, 49, 88]) {
    const keys = Array.from({ length: n }, (_, i) => ({ pitch: 36 + i, cx: i * 10, w: 10 }))
    const index = Math.floor(n / 2)
    const pitch = keys[index].pitch
    for (const sign of [-1, 1]) for (const allIn of [true, false]) {
      const offset = sign * (0.12 * 24 / n + (allIn ? 0 : 0.001))
      const fingertip = { side: 'right', finger: 2, t: index / (n - 1), off: offset, confidence: 1, observedAt: 1 }
      const observation = { source: 'ultraleap', calibrated: true, active: true, observedAt: 1, fingertips: [fingertip] }
      const event = { note: { pitch, finger: 2, hand: 'right' }, pitch, keys, observation, now: 1 }
      assert.equal(keyDriftMm(row, observation.fingertips, keys, pitch), allIn ? 0 : null)
      assert.equal(attributeFingering(event).reason, allIn ? 'match' : 'missing-finger', 'key count ' + n + ' off ' + offset)
      assert.equal(attributeFingering(event, { maxOff: 0.13 }).status, 'match')
    }
  }
})

test('all keys including accidentals survive a tilted sensor, separate X/Y reversals and either calibration order', async () => {
  const [{ createLeapTracker, makeCalibration }, { attributeFingering, airwaveMaxOff }, { keyDriftMm }] = await ready
  const { physicalKeys } = await import('../renderer/views.js')
  // Use the same nonuniform key centres used on the keyboard. These synthetic
  // dimensions validate projection and pitch attribution, not hardware accuracy.
  for (const [base, n] of [[48, 24], [36, 48], [36, 49], [36, 61], [28, 76], [21, 88]]) {
    const keys = physicalKeys(base, n), white = keys.filter((key) => !key.black)
    const span = keys.at(-1).cx - keys[0].cx
    for (const xSign of [1, -1]) for (const lift of [1, -1]) for (const reverse of [false, true]) {
      const location = ({ cx }, depth = 0, raised = 0) => {
        const f = (cx - keys[0].cx) / span
        const along = (f - 0.5) * span * 21
        return { x: xSign * (0.96 * along - 0.28 * depth), z: 0.28 * along + 0.96 * depth,
          y: 180 + f * 14 + raised * lift, f }
      }
      const a = location(white[1]), b = location(white.at(-2))
      let deliver
      const tracker = createLeapTracker({ now: () => 40, transport: { kind: 'native-helper',
        open(h) { deliver = h.onMessage; return { close() {} } } } })
      tracker.calib = reverse ? makeCalibration(b, a, lift) : makeCalibration(a, b, lift)
      tracker.start()
      try {
        for (const key of keys) {
          const { pitch } = key
          const xyz = ({ x, y, z }) => [x, y, z]
          const resting = location(key, key.black ? 20 : -9)
          deliver({ t: 'frame', hands: [{ side: 'right', conf: 0.98,
            tips: [xyz(location(key, 0, 80)), xyz(resting), null, null, null] }] })
          const observation = tracker.getObservation()
          const result = attributeFingering({ note: { pitch, hand: 'right', finger: 2 }, pitch, keys, observation, now: 40 })
          assert.equal(result.status, 'match', 'pitch ' + pitch + ' on ' + n + ' keys')
          assert.equal(result.affectsScore, false)
          assert.ok(keyDriftMm(tracker.calib, observation.fingertips, keys, pitch) === 0)
          const badges = tracker.fingertipsOverKeys(airwaveMaxOff(n))
          assert.equal(badges.length, 1)
          assert.ok(Math.abs(badges[0].t - resting.f) < 1e-10)
          // Move by a known distance along the physical row, separately
          // from a change in playing depth. Round like a sensor sample.
          for (const mm of [-4, 4]) {
            const point = location({ cx: key.cx + mm / 21 }, key.black ? 17 : -6)
            const index = xyz(point).map(v => Math.round(v * 10) / 10)
            deliver({ t: 'frame', hands: [{ side: 'right', conf: 0.98, tips: [null, index, null, null, null] }] })
            assert.equal(keyDriftMm(tracker.calib, tracker.getObservation().fingertips, keys, pitch), mm,
              'drift on pitch ' + pitch + ' of ' + n + ' keys, X sign ' + xSign + ', reversed ' + reverse)
          }
        }
      } finally { tracker.stop() }
    }
  }
})

test('mirroring X and inverting lift preserve 49-key positions, physical hand labels and coaching', async () => {
  const [{ createLeapTracker, makeCalibration, projectTip }, { attributeFingering }] = await ready
  const keys = Array.from({ length: 49 }, (_, i) => ({ pitch: 36 + i, cx: i * 10, w: 10 }))
  const positions = []
  for (const sign of [1, -1]) {
    const point = (f, off = 0) => ({ x: sign * (300 - f * 600), y: 120 - f * 10, z: 20 + f * 16 + off, f })
    let deliver
    const tracker = createLeapTracker({ now: () => 10, transport: { kind: 'native-helper', open(h) { deliver = h.onMessage; return { close() {} } } } })
    tracker.calib = makeCalibration(point(0), point(1), sign)
    tracker.start()
    try {
      const t = [point(0.25, 4), point(0.75, -4)]
      const coords = (p) => [p.x, p.y, p.z]
      deliver({ t: 'frame', hands: t.map((p, i) => ({ side: i ? 'right' : 'left', conf: 0.99,
        tips: [null, i ? coords(p) : null, i ? null : coords(p), null, coords({ ...p, y: p.y + sign * 90 })] })) })
      const over = tracker.fingertipsOverKeys()
      assert.deepEqual(over.map((p) => [p.side, p.finger]), [['left', 3], ['right', 2]])
      const hit = (pitch, hand, finger) => attributeFingering({ note: { pitch, hand, finger }, pitch, keys, observation: tracker.getObservation(), now: 11 })
      assert.equal(hit(48, 'left', 3).status, 'match')
      assert.equal(hit(72, 'right', 2).status, 'match')
      assert.equal(hit(72, 'left', 2).status, 'mismatch')
      assert.equal(hit(72, 'left', 2).affectsScore, false)
      positions.push(t.map((p) => projectTip(tracker.calib, p)))
    } finally { tracker.stop() }
  }
  for (const i of [0, 1]) {
    assert.equal(positions[0][i].t, positions[1][i].t)
    assert.equal(positions[0][i].off, -positions[1][i].off)
  }
})

// ---- Walk the keys, through the mounted card -----------------------------------------------
// The offsets are the ones a tester reported (C3 +4, C5 +16.5, C7 -2 mm) with a guessed smooth
// shape between them. The row runs from x = 300 at C3 to x = -300 at C7, sensor overhead.
const testerBend = (f) => 4 * (1 - f) - 2 * f + 15.5 * Math.sin(Math.PI * f)
async function walkRig(t, { bend = testerBend, ...options } = {}) {
  const clock = { t: 10000 }
  t.mock.method(performance, 'now', () => clock.t)
  const r = await calibrationRig(t, { base: 48, ...options }), ui = r.controls, { keys } = r
  r.lift(-300, 45, 0)
  const span = keys.at(-1).cx - keys[0].cx, f = (pitch) => (keys.find((k) => k.pitch === pitch).cx - keys[0].cx) / span
  const pose = (pitch, off = bend(f(pitch))) => [300 - 600 * f(pitch) - off, 160 - 60 * f(pitch)]
  const names = new Map(keys.map((k) => [r.noteName(k.pitch), k.pitch]))
  const w = { ...r, ui, clock, saved: () => structuredClone(r.settings.airCalib),
    hold(ms, at) { for (let i = 0; i < ms; i += 11) { clock.t += 11; if (at) r.check.pose(at); r.tick(100) } },
    play(pitch, off) { clock.t += 40; r.check(...pressing(pitch, off)) },
    // Whatever the card asks for next, the way a player reads it.
    next: () => names.get((ui.airHelp.textContent.match(/^Check note .* Play (\S+) with/) || ui.airWalkSkip.textContent.match(/^Skip (\S+)$/))?.[1]),
    checking: () => /^Check note/.test(ui.airHelp.textContent),
    walking: () => /^Play each white key once/.test(ui.airHelp.textContent),
    whites(until = 99, off) { for (let i = 0; i < until && w.walking(); i++) { const p = w.next(); w.play(p, off?.(p)); w.hold(280, [p, off?.(p)]) } },
    notes(until = 99, off) { for (let i = 0; i < until && w.checking(); i++) { const p = w.next(); w.play(p, off?.(p)); w.hold(300) } }
  }
  const pressing = (pitch, off) => { const [x, y] = pose(pitch, off); return [x, pitch, y] }
  r.check.pose = ([pitch, off]) => { const [x, y] = pose(pitch, off); r.emit({ t: 'frame', hands: [{ side: 'right', conf: 1, tips: [null, [x, y, 0], null, null, null] }] }) }
  return w
}

test('a walk saves only after the check notes, and Undo and Restore are exact', async t => {
  const r = await walkRig(t), { ui } = r, before = r.saved()
  assert.equal(ui.airWalk.hidden, false)
  assert.equal(ui.airWalk.textContent, 'Walk the keys')
  assert.match(ui.airWalkAbout.textContent, /experimental.*saves only if/)
  assert.equal(ui.airWalkPanel.hidden, true)
  ui.airWalk.onclick()
  assert.match(ui.airHelp.textContent, /^Play each white key once with your right index finger, C3 up to C7/)
  assert.equal(ui.airCalibrate.textContent, 'Cancel walk')
  assert.equal(ui.airWalkPanel.hidden, false)
  assert.equal(ui.airWalkCount.textContent, '0 of 29 white keys')
  for (const id of ['airWalk', 'airWalkUndo', 'airMiddle', 'airTwoKeys', 'airWalkAbout', 'airCheckRow']) assert.equal(ui[id].hidden, true, id)
  r.whites(28)
  assert.equal(ui.airWalkCount.textContent, '28 of 29 white keys')
  assert.equal(ui.airWalkLeft.textContent, 'Still to play: C7')
  r.whites()
  assert.match(ui.airWalkNote.textContent, /12 notes to check/)
  assert.equal(ui.airWalkSkip.hidden, true)
  assert.match(ui.airHelp.textContent, /^Check note 1 of 12/)
  r.notes(11)
  assert.equal(ui.airWalkCount.textContent, '11 of 12 check notes')
  assert.deepEqual(r.saved(), before, 'nothing is stored until the last note')
  assert.equal(r.tracker().calib.w, undefined)
  r.notes()
  const after = r.saved(), { w, ...ends } = after
  assert.deepEqual(ends, before)
  assert.equal(w.v, 1)
  assert.deepEqual(r.tracker().calib.w, w)
  assert.equal(ui.airCalState.textContent, 'Set, full row')
  assert.match(ui.airWalkNote.textContent, /^Saved[.] 12 of 12 new notes lined up, compared with \d+ before[.].*still experimental[.]$/)
  assert.equal(ui.airWalkLive.hidden, true)
  assert.equal(ui.airWalkPanel.hidden, false)
  for (const id of ['airWalk', 'airMiddle', 'airTwoKeys']) assert.equal(ui[id].hidden, true, id)
  r.play(72)
  assert.match(ui.airKeyCheck.textContent, /^Right index matched C5/)
  assert.equal(ui.airWalkUndo.textContent, 'Undo walk')
  ui.airWalkUndo.onclick()
  assert.deepEqual(r.saved(), before)
  assert.equal(ui.airCalState.textContent, 'Set')
  assert.match(ui.airWalkNote.textContent, /earlier calibration is back/)
  r.play(72)
  assert.match(ui.airKeyCheck.textContent, /^Missed/)
  assert.equal(ui.airWalkUndo.textContent, 'Restore walk')
  assert.equal(ui.airWalk.hidden, true)
  ui.airWalkUndo.onclick()
  assert.deepEqual(r.saved(), after)
  r.mount()
  r.play(72)
  assert.match(ui.airKeyCheck.textContent, /^Right index matched C5/, 'the walk is used after a restart')
  assert.equal(ui.airWalkUndo.textContent, 'Undo walk', 'and can still be undone')
  ui.airWalkUndo.onclick()
  assert.deepEqual(r.saved(), before)
})

test('a walk on top of a middle key goes back to the three keys', async t => {
  const r = await walkRig(t, { bend: (f) => 14 * Math.sin(2 * Math.PI * f) }), { ui } = r
  ui.airMiddle.onclick()
  r.check(0, 72); r.raise(0); r.check(0, 72)
  assert.equal(ui.airCalState.textContent, 'Set, 3 keys')
  const before = r.saved()
  assert.ok(before.c)
  ui.airWalk.onclick(); r.whites(); r.notes()
  assert.equal(ui.airCalState.textContent, 'Set, full row')
  assert.deepEqual(r.saved().c, before.c)
  ui.airWalkUndo.onclick()
  assert.deepEqual(r.saved(), before)
  assert.equal(ui.airCalState.textContent, 'Set, 3 keys')
})

test('cancelling, unplugging, leaving Settings or losing the sensor ends a walk and changes nothing', async t => {
  let visible = true
  const r = await walkRig(t, { inSettings: () => visible }), { ui } = r, before = r.saved(), calib = structuredClone(r.tracker().calib)
  const stops = {
    cancel: () => ui.airCalibrate.onclick(),
    unplug: () => { r.change(null); assert.equal(ui.airWalkPanel.hidden, true); r.change('piano-A') },
    'another piano': () => { r.change('piano-B'); r.change('piano-A') },
    'leave Settings': () => { visible = false; r.tick(100); visible = true },
    'device lost': () => { r.emit({ t: 'device', state: 'lost' }); r.tick(100) },
    'frames stop': () => { r.clock.t += 2500; r.tick(100) },
    'camera chosen': () => { ui.fingerSource.value = 'camera'; ui.fingerSource.onchange(); ui.fingerSource.value = 'airwave'; ui.fingerSource.onchange(); ui.airToggle.onclick() }
  }
  for (const part of ['whites', 'notes']) for (const [name, stop] of Object.entries(stops)) {
    r.check.pose([48]); r.tick(1000)
    ui.airWalk.onclick()
    r.whites(part === 'whites' ? 7 : 99)
    if (part === 'notes') r.notes(5)
    assert.ok(part === 'whites' ? r.walking() : r.checking(), name)
    stop()
    assert.ok(!r.walking() && !r.checking(), name)
    assert.deepEqual(r.saved(), before, part + ', ' + name)
    r.check.pose([48]); r.tick(1000)
    assert.deepEqual(r.tracker().calib, calib, part + ', ' + name)
    assert.equal(ui.airWalkPanel.hidden, true, name)
    assert.equal(ui.airWalk.hidden, false, name + ': no result was seen, so the walk is still offered')
  }
  assert.match(r.notices.join('|'), /Walk stopped[.] Your calibration is unchanged/)
  assert.match(r.report(), /finished 0, reached a verdict 0/)
})

test('a walk that does not help keeps the calibration and cannot be repeated until it is measured again', async t => {
  const r = await walkRig(t), { ui } = r, before = r.saved()
  ui.airWalk.onclick(); r.whites(); r.notes(99, () => 40)
  assert.match(ui.airWalkNote.textContent, /^Your calibration is unchanged[.] Only 0 of 12 new notes lined up/)
  assert.match(ui.airWalkNote.textContent, /start with Calibrate keys/)
  assert.deepEqual(r.saved(), before)
  assert.equal(ui.airWalk.hidden, true)
  ui.airWalk.onclick()
  assert.equal(r.walking(), false, 'a stale click does not start it either')
  assert.match(r.report(), /finished 1, reached a verdict 1\nLast walk: Too few new notes lined up/)
  // A new measurement of the ends is a new calibration, with its own walk.
  ui.airCalibrate.onclick()
  r.check(300, 48, 160); r.check(-301, 96, 100); r.lift(-301, 45, 0)
  assert.equal(ui.airWalk.hidden, false)
  assert.equal(ui.airWalkPanel.hidden, true, 'the old outcome does not describe the new calibration')
  assert.match(r.report(), /finished 1, reached a verdict 1/, 'but the report still counts every attempt')
})

test('unsteady readings earn one more walk, not a third', async t => {
  const r = await walkRig(t), { ui } = r, before = r.saved()
  for (const again of [true, false]) {
    ui.airWalk.onclick()
    while (r.walking()) ui.airWalkSkip.onclick()
    assert.match(ui.airWalkNote.textContent, again ? /Too many keys were skipped.*walk the keys once more/ : /start with Calibrate keys/)
    assert.equal(ui.airWalk.hidden, !again)
    if (again) assert.equal(ui.airWalk.textContent, 'Walk again')
  }
  assert.deepEqual(r.saved(), before)
  assert.match(r.report(), /finished 2, reached a verdict 0/)
})

test('problems during a walk name the key and the fix, and clear once it is played', async t => {
  const r = await walkRig(t), { ui } = r
  ui.airWalk.onclick()
  r.whites(2)
  const key = r.next(), name = r.noteName(key)
  r.play(key, 60); r.hold(300, [key, 60])
  assert.equal(ui.airWalkNote.textContent, `${name} was not counted. Your right index finger was over a different key. Play ${name} again, try 2 of 3.`)
  r.play(key); r.hold(280, [key])
  assert.equal(ui.airWalkNote.textContent, '')
  r.play(49)
  assert.match(ui.airWalkNote.textContent, /^C#3 is not part of the walk/)
  // Two right hands, then none: the sensor's trouble, in the words Settings already uses.
  const two = r.next(), hand = { side: 'right', conf: 1, tips: [null, [0, 130, 0], null, null, null] }
  r.play(two)
  for (let i = 0; i < 60; i++) { r.clock.t += 11; r.emit({ t: 'frame', hands: [hand, hand] }); r.tick(100) }
  assert.match(ui.airWalkNote.textContent, /More than one right hand is visible/)
  assert.match(ui.airWalkKeys.innerHTML, /^<svg [^>]*focusable="false">/)
})

test('a walk that cannot be stored works for this session and says so', async t => {
  let works = true
  const r = await walkRig(t, { save: () => works })
  works = false
  r.ui.airWalk.onclick(); r.whites(); r.notes()
  assert.match(r.notices.at(-1), /active for this session[.] It could not be saved/)
  assert.ok(r.tracker().calib.w)
  assert.match(r.ui.airWalkNote.textContent, /^Not saved[.] The walk works until Keylight closes[.] 12 of 12 new notes lined up/)
  assert.doesNotMatch(r.report(), /new notes, saved/)
  r.ui.airWalkUndo.onclick()
  assert.equal(r.ui.airWalkNote.textContent, 'Not saved. Your earlier calibration is back for now.')
  r.ui.airWalkUndo.onclick()
  assert.equal(r.ui.airWalkNote.textContent, 'Not saved. The walk works until Keylight closes.')
  works = true
  r.ui.airWalkUndo.onclick()
  assert.equal(r.ui.airWalkNote.textContent, 'The walk is off and your earlier calibration is back.')
})

test('a damaged or unknown walk in saved settings falls back to the measured keys', async t => {
  const r = await walkRig(t), { ui } = r
  ui.airWalk.onclick(); r.whites(); r.notes()
  const good = r.saved(), { w, ...ends } = good
  for (const bad of [{ ...w, v: 2 }, { ...w, d: w.d.map(() => 99) }, { ...w, y: [1] }, { ...w, d: null }, 'x', 7, []]) {
    r.settings.airCalib = { ...structuredClone(ends), w: bad }
    r.mount(); r.check.pose([48]); r.tick(1000)
    assert.ok(r.tracker().calib, JSON.stringify(bad))
    assert.equal(r.tracker().calib.w, undefined)
    assert.equal(ui.airCalState.textContent, 'Set')
  }
  r.settings.airCalib = { ...structuredClone(ends), c: { ...ends.a, f: 0.5 }, w }
  r.mount(); r.check.pose([48]); r.tick(1000)
  assert.deepEqual(r.tracker().calib.w, w, 'a bad middle key does not take the walk down with it')
  assert.equal(r.tracker().calib.c, undefined)
})

test('backups accept a walk of any sane shape and refuse junk', async () => {
  const [, , , { validStoredValue }] = await ready
  const ok = (w) => validStoredValue('lumi.settings', { airCalib: { ...calib, n: 49, w } })
  const w = { v: 1, d: [0, 8.5, -2], y: [0, 1, 0], n: 23 }
  for (const good of [undefined, null, w, { ...w, d: [0, 500, 0] }, { v: 2, anything: ['new'] }]) {
    assert.equal(ok(good), true, JSON.stringify(good))
    assert.equal(ok(JSON.parse(JSON.stringify({ good })).good), true, 'and after a trip through a backup file')
  }
  for (const bad of ['x', 5, [], {}, { ...w, v: '1' }, { ...w, d: 'x' }, { ...w, d: [0, null] }, { ...w, d: [NaN] }, { ...w, y: Array(10).fill(0) }, { ...w, y: undefined }]) {
    assert.equal(ok(bad), false, JSON.stringify(bad))
  }
})

test('the report gives the walk in counts, without keys, distances or positions', async t => {
  const r = await walkRig(t), { ui } = r
  assert.match(r.report(), /Full-row correction in use: No/)
  assert.doesNotMatch(r.report(), /Last walk/)
  ui.airWalk.onclick()
  const key = r.next()
  r.play(key, 60); r.hold(300, [key, 60])
  r.whites(); r.notes()
  const { w } = r.saved(), report = r.report(), part = report.split('\n').filter((l) => /walk|new notes|same notes|Full-row/i.test(l)).join('\n')
  assert.match(report, /Full-row correction in use: Yes/)
  assert.match(report, /finished 1, reached a verdict 1\nLast walk: Better on the new notes, correction applied/)
  assert.match(report, /Position on 12 new notes, within 0[.]4 of a key: earlier calibration \d+, two end keys \d+, walk 12/)
  assert.match(report, /by keyboard quarter, low to high: before \d \d \d \d, after 3 3 3 3/)
  assert.match(report, /Finger rule on the same notes, for information only: before \d+, after 12[.] Too far forward or back: 0/)
  assert.doesNotMatch(part, /\bmm\b|\b[A-G]#?[2-7]\b|piano-A/)
  for (const v of [...w.d, ...w.y].filter(Boolean)) assert.equal(report.includes(String(v)), false, 'no offset leaves the computer')
  assert.match(report, /Right index checks in Settings: 0 matched out of 0/, 'walk notes are not key checks')
})

test('a short keyboard or close calibration keys explain why there is no walk', async t => {
  const r = await walkRig(t), { ui } = r
  ui.airCalibrate.onclick()
  r.check(150, 60, 145); r.check(-150, 84, 115); r.lift(-150, 60, 0)
  assert.equal(ui.airCalState.textContent, 'Set')
  assert.equal(ui.airWalk.hidden, true)
  assert.match(ui.airWalkAbout.textContent, /calibrate again with white keys nearer both ends/)
  ui.airWalk.onclick()
  assert.equal(r.walking(), false)
})

test('a lasting failure on a Mac looks at the camera driver once and says how to allow it', async t => {
  let looks = 0, extensions = [{ id: 'com.ultraleap.UltraleapUVCDriver', state: 'activated waiting for user' }]
  const r = await walkRig(t, { diagnostics: async (scope) => { assert.deepEqual(scope, { full: false }); looks++; return { os: 'mac', macos: '26', extensions, processes: ['secret'] } } }), { ui } = r
  const fail = async (ms) => { for (let i = 0; i < ms; i += 1000) { r.clock.t += 1000; r.tick(1000); await new Promise(setImmediate) } }
  const down = () => {
    r.emit({ t: 'runtime', state: 'loaded', from: 'roli-airwave' })
    r.emit({ t: 'services', roli: true, ultraleap: false })
    r.emit({ t: 'service', state: 'connected' })
    r.emit({ t: 'device', state: 'lost' })
  }
  down()
  await fail(3000)
  assert.equal(looks, 0, 'a short hiccup is left alone')
  await fail(30000)
  assert.equal(looks, 1)
  assert.match(ui.airHelp.textContent, /Login Items & Extensions > ROLI Airwave Control Extensions/)
  assert.equal(ui.airMacSteps.hidden, false)
  // Working again, then a new failure with the driver allowed: the old advice must not return.
  extensions = [{ id: 'old', state: 'terminated waiting for user' }, { id: 'new', state: 'activated enabled' }]
  r.check.pose([48]); r.tick(1000)
  assert.equal(ui.airRecovery.hidden, true)
  down()
  await fail(6000)
  assert.equal(looks, 2)
  assert.doesNotMatch(ui.airHelp.textContent, /ROLI Airwave Control Extensions/)
  assert.doesNotMatch(r.report(), /secret/)
})

test('an interrupted walk never finishes on the event that arrives before the timer notices', async t => {
  let visible = true
  const r = await walkRig(t, { inSettings: () => visible }), { ui } = r, before = r.saved()
  // Each would finish the walk by itself: the last skip, a third unreadable check note, the last reading.
  const last = {
    skip: () => ui.airWalkSkip.onclick(),
    press: () => { r.clock.t += 450; r.press(r.next(), performance.now()) },
    frame: () => { for (let i = 0; i < 60; i++) { r.clock.t += 11; r.check.pose([96]) } }
  }
  const stops = {
    'leave Settings': { stop: () => { visible = false }, back: () => { visible = true } },
    'frames stop': { stop: () => { r.clock.t += 2500 }, back: () => {} }
  }
  for (const [name, { stop, back }] of Object.entries(stops)) for (const [how, act] of Object.entries(last)) {
    if (name === 'frames stop' ? how === 'frame' : how === 'press') continue     // no such event
    r.check.pose([48]); r.tick(1000)
    ui.airWalk.onclick()
    assert.ok(r.walking(), name)
    if (how === 'press') {
      r.whites(); r.notes(3)
      const hand = { side: 'right', conf: 1, tips: [null, [0, 130, 0], null, null, null] }
      for (let i = 0; i < 2; i++) { r.emit({ t: 'frame', hands: [hand, hand] }); last.press() }
      assert.match(ui.airWalkNote.textContent, /try 3 of 3/)
      assert.ok(r.checking())
    }
    else while (ui.airWalkLeft.textContent !== 'Still to play: C7') ui.airWalkSkip.onclick()
    if (how === 'frame') r.play(96)
    stop()
    act()
    assert.match(r.report(), /finished 0, reached a verdict 0/, name + ', ' + how + ', before the timer')
    r.tick(100)
    back()
    r.check.pose([48]); r.tick(1000)
    assert.ok(!r.walking() && !r.checking(), name + ', ' + how)
    assert.match(r.report(), /finished 0, reached a verdict 0/, name + ', ' + how)
    assert.equal(ui.airWalk.textContent, 'Walk the keys', name + ', ' + how)
    assert.equal(ui.airWalk.hidden, false)
    assert.deepEqual(r.saved(), before)
    assert.match(r.notices.at(-1), /Walk stopped/)
    r.notices.length = 0
  }
})

test('a calibration replaced during a walk is not overwritten by its result', async t => {
  const r = await walkRig(t), { ui } = r
  for (const other of [null, { ...r.saved(), a: { ...r.saved().a, x: 290 } }]) {
    const mine = r.saved()
    ui.airWalk.onclick(); r.whites(); r.notes(5)
    assert.ok(r.checking())
    r.settings.airCalib = structuredClone(other)
    r.tick(100)
    assert.ok(!r.checking())
    assert.deepEqual(r.saved(), other)
    assert.match(r.report(), /finished 0, reached a verdict 0/)
    assert.equal(r.tracker().calib?.a.x, other?.a.x, 'the card uses the replacement at once')
    if (other) {
      r.check.pose([48]); r.tick(1000)
      ui.airWalk.onclick(); r.whites(); r.notes()
      assert.deepEqual(r.saved().a, other.a, 'and the next walk builds on it')
      ui.airMiddle.onclick()
    }
    r.settings.airCalib = mine
    r.mount(); r.check.pose([48]); r.tick(1000)
  }
})

test('changing the middle key starts over: no stale Restore, outcome or walk limit', async t => {
  const r = await walkRig(t), { ui } = r
  const middle = (x) => { ui.airMiddle.onclick(); r.check(x, 72); r.raise(x); r.check(x, 72) }
  ui.airWalk.onclick(); r.whites(); r.notes()
  ui.airWalkUndo.onclick()
  assert.equal(ui.airWalkUndo.textContent, 'Restore walk')
  middle(-16)
  assert.equal(ui.airCalState.textContent, 'Set, 3 keys')
  assert.equal(ui.airWalkUndo.hidden, true, 'that walk was never compared with this middle key')
  assert.equal(ui.airWalkPanel.hidden, true)
  assert.equal(ui.airWalk.hidden, false)
  // The three keys already line this row up well enough. That verdict is about them only.
  ui.airWalk.onclick(); r.whites(); r.notes()
  assert.ok(ui.airWalkNote.textContent)
  if (r.saved().w) ui.airWalkUndo.onclick()
  ui.airTwoKeys.onclick()
  assert.equal(r.saved().c, undefined)
  assert.equal(ui.airWalkPanel.hidden, true, 'the three-key outcome does not describe two keys')
  assert.equal(r.saved().w, undefined)
  // Back on the two keys that were already walked to a verdict: their own limit still holds.
  assert.equal(ui.airWalk.hidden, true)
})

test('focus goes to a visible control when Skip finishes the walk', async t => {
  const r = await walkRig(t), { ui } = r
  for (const c of Object.values(ui)) c.focus = () => { document.activeElement = c }
  ui.airWalk.onclick()
  ui.airWalkSkip.focus()
  while (r.walking()) ui.airWalkSkip.onclick()
  assert.equal(ui.airWalkLive.hidden, true)
  assert.equal(document.activeElement, ui.airCalibrate)
})

test('a failed key is not hidden by a stray note that arrives with it', async t => {
  const r = await walkRig(t), { ui } = r
  ui.airWalk.onclick()
  const key = r.next(), name = r.noteName(key)
  r.play(key, 60)
  for (let i = 0; i < 16; i++) { r.clock.t += 11; r.check.pose([key, 60]) }
  r.press(key + 1, performance.now())
  assert.ok(ui.airWalkNote.textContent.startsWith(name + ' was not counted.'), ui.airWalkNote.textContent)
})

test('a working camera driver outweighs an old one that still waits for approval', async () => {
  const [, , { readiness }] = await ready
  const desc = { state: 'connected', native: { runtime: 'roli-airwave', device: null, devicesAttached: 0 } }
  const say = (...states) => readiness(desc, 'Mac', { os: 'mac', macos: '26', processes: ['com.roli.airwave.service'], extensions: states.map((state) => ({ id: state, state })) }).action
  assert.match(say('activated waiting for user'), /Enable the driver extension/)
  assert.doesNotMatch(say('activated waiting for user', 'activated enabled'), /Enable the driver extension/)
})

test('skipping a key does not hide why another one just failed', async t => {
  const r = await walkRig(t), { ui } = r
  ui.airWalk.onclick()
  r.play(52, 60)
  for (let i = 0; i < 16; i++) { r.clock.t += 11; r.check.pose([52, 60]) }
  ui.airWalkSkip.onclick()
  assert.match(ui.airWalkNote.textContent, /^E3 was not counted[.].*try 2 of 3/)
  ui.airWalkSkip.onclick()
  assert.match(ui.airWalkNote.textContent, /skipped[.]$/, 'a later skip is news of its own')
})

for (const [how, x] of [['removed', null], ['replaced', 290]]) for (const stage of ['first press', 'lift', 'second press']) {
  test(`a calibration ${how} while adding a middle key ends that step safely (${stage})`, async t => {
    const r = await walkRig(t), { ui } = r
    ui.airMiddle.onclick()
    if (stage !== 'first press') r.check(-16, 72)
    if (stage === 'second press') r.raise(-16)
    assert.match(ui.airHelp.textContent, { 'first press': /^Press the centre/, lift: /^Lift/, 'second press': /again/ }[stage])
    const next = x && { ...r.saved(), a: { ...r.saved().a, x } }
    r.settings.airCalib = structuredClone(next)
    // One event only, before the once-a-second refresh.
    if (stage === 'lift') r.raise(-16); else r.check(-16, 72)
    assert.equal(ui.airCalibrate.textContent, 'Calibrate keys', 'the card shows at once that the step ended')
    assert.deepEqual(r.saved(), next)
    assert.equal(r.tracker().calib?.a.x, next?.a.x)
  })
}
