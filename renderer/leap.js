// Fingertip tracking from an Ultraleap-compatible tracking service (second source next to
// the camera). The service is a separate program the user installs. Two ways in, both
// local: Keylight's own native helper (which loads the user's installed LeapC library and
// reports through the main process), or, in a plain browser, the legacy LeapJS "v6" JSON
// WebSocket on the loopback interface. Nothing proprietary is redistributed.
// Frame data alone cannot identify the attached sensor.
//
// Frame fields used (v6): hands[].{id,type,confidence}, pointables[].{handId,type 0..4,
// tipPosition [x,y,z] millimetres}. Timing uses the local receive time, because the frame
// timestamp is the service's own microsecond clock.

export const LEAP_URL = 'ws://127.0.0.1:6437/v6.json'
export const STATES = Object.freeze(['off', 'connecting', 'unreachable', 'no-helper', 'runtime-missing', 'service-down',
  'connected', 'streaming'])

const finiteVec = (v) => Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(Number.isFinite)

// One frame -> fingertips in device millimetres, thumb first (finger 1..5). Hands without
// a usable left/right type or a confidence number keep confidence 0 and are never trusted.
export function parseLeapFrame(frame, observedAt) {
  if (!frame || !Array.isArray(frame.hands) || !Array.isArray(frame.pointables)) return null
  const hands = new Map()
  for (const hand of frame.hands) {
    if (hand && Number.isFinite(hand.id)) hands.set(hand.id, hand)
  }
  const tips = []
  for (const p of frame.pointables) {
    if (!p || p.tool === true || !Number.isInteger(p.type) || p.type < 0 || p.type > 4) continue
    const hand = hands.get(p.handId)
    if (!hand || !finiteVec(p.tipPosition)) continue
    const typed = hand.type === 'left' || hand.type === 'right'
    const confidence = typed && Number.isFinite(hand.confidence) ? Math.max(0, Math.min(1, hand.confidence)) : 0
    tips.push({ side: typed ? hand.type : 'right', finger: p.type + 1, x: p.tipPosition[0],
      y: p.tipPosition[1], z: p.tipPosition[2], confidence, observedAt })
  }
  return tips
}

// The optional third press corrects distance along the original row. Never
// rotate the row towards a deeper press, or change which side a tip is on.
function middleFractions(a, b, c, dx, dz, len) {
  const expected = (c.f - a.f) / (b.f - a.f)
  const px = c.x - a.x, pz = c.z - a.z
  const measured = (px * dx + pz * dz) / (len * len)
  const depth = (px * dz - pz * dx) / len
  const height = c.y - (a.y + expected * (b.y - a.y))
  const shift = Math.abs(expected - measured)
  // Both intervals must be well conditioned, even for a short calibration.
  if (!(expected >= 0.30 && expected <= 0.70 && measured >= 0.15 && measured <= 0.85 &&
      shift <= 0.25 && shift * len <= 35 && Math.abs(depth) <= 50 && Math.abs(height) <= 40)) return null
  return { measured, expected }
}

// The optional full-row correction measured by "Walk the keys" (airwave-walk.js). `d` holds
// sideways offsets in mm at evenly spaced places along the measured row from a to b, `y` the
// resting height there relative to a straight line between the ends. It sits beside a, b and c,
// so an older Keylight reads the same calibration without it. Limits keep the key order and
// the scale sane whatever a restored backup contains.
export const ROW_LIMITS = Object.freeze({ min: 2, max: 9, offsetMm: 35, heightMm: 40, slope: 0.35 })
export function rowCorrection(w, a, b) {
  if (!w || typeof w !== 'object' || w.v !== 1 || !Array.isArray(w.d) || !Array.isArray(w.y)) return null
  const { min, max, offsetMm, heightMm, slope } = ROW_LIMITS
  const n = w.d.length
  if (n < min || n > max || w.y.length !== n) return null
  const step = Math.hypot(b.x - a.x, b.z - a.z) / (n - 1)
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(w.d[i]) || !Number.isFinite(w.y[i])) return null      // text and null must not pass as numbers
    if (Math.abs(w.d[i]) > offsetMm || Math.abs(w.y[i]) > heightMm) return null
    // Steps under 35% of the spacing cannot fold two keys over each other.
    if (i && !(Math.abs(w.d[i] - w.d[i - 1]) <= slope * step)) return null
  }
  return { v: 1, d: [...w.d], y: [...w.y], n: Number.isSafeInteger(w.n) && w.n > 0 ? w.n : 0 }
}
// Straight lines between the evenly spaced values. Beyond the ends the last value holds.
export function rowValue(values, u) {
  const s = Math.max(0, Math.min(1, u)) * (values.length - 1)
  const i = Math.min(values.length - 2, Math.floor(s))
  return values[i] + (s - i) * (values[i + 1] - values[i])
}

// Two endpoint presses and an optional middle one. `f` is the key's fraction
// along the key row (0 = first key centre, 1 = last), `x`/`z` the tip position in mm and
// `y` its height. Returns the same { t, off } as the camera projection, `off` in row
// lengths, or null when the two points are unusable.
export function projectTip(calib, tip) {
  if (!calib) return null
  const { a, b } = calib
  const dx = b.x - a.x, dz = b.z - a.z
  const len = Math.hypot(dx, dz)
  const df = b.f - a.f
  if (!(len > 0) || !Number.isFinite(df) || df === 0) return null
  const px = tip.x - a.x, pz = tip.z - a.z
  const along = (px * dx + pz * dz) / len
  const across = (px * dz - pz * dx) / len
  const rowLen = len / Math.abs(df)
  let u = along / len
  if (calib.w) u -= rowValue(calib.w.d, u) / len
  else if (calib.c && u > 0 && u < 1) {
    const mid = middleFractions(a, b, calib.c, dx, dz, len)
    if (mid) {
      u = u <= mid.measured ? u * mid.expected / mid.measured
        : mid.expected + (u - mid.measured) * (1 - mid.expected) / (1 - mid.measured)
    }
  }
  return { t: a.f + u * df, off: across / rowLen * Math.sign(df) }
}

// Build calibration from two key presses and the lift direction. `lift` is +1 when raising a
// finger away from the keys increases the sensor's Y reading and -1 when it decreases it; it
// is measured, never assumed, because the sensor can face up (table top) or down (overhead).
// All three pieces must be unambiguous: keys clearly apart, and a clear lift.
export function makeCalibration(a, b, lift, { minKeyFraction = 0.25, minDistanceMm = 60, c = null, w = null } = {}) {
  for (const p of c == null ? [a, b] : [a, b, c]) {
    if (!p || ![p.x, p.y, p.z, p.f].every(Number.isFinite)) return null
  }
  if (lift !== 1 && lift !== -1) return null
  if (Math.abs(b.f - a.f) < minKeyFraction) return null
  const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz)
  if (!Number.isFinite(len) || len < minDistanceMm) return null
  if (c != null && !middleFractions(a, b, c, dx, dz, len)) return null
  const row = w == null ? null : rowCorrection(w, a, b)
  if (w != null && !row) return null
  const copy = ({ x, y, z, f }) => ({ x, y, z, f })
  return { a: copy(a), b: copy(b), lift, ...(c == null ? {} : { c: copy(c) }), ...(row ? { w: row } : {}) }
}

// The sign of a lift from the resting height to a raised height of the SAME finger, or null
// when the difference is too small to tell which way is up.
export function liftDirection(restY, raisedY, minMm = 25) {
  if (![restY, raisedY].every(Number.isFinite) || Math.abs(raisedY - restY) < minMm) return null
  return raisedY > restY ? 1 : -1
}

// ---- transports: each delivers parsed messages and says when the line is lost ----------

export function websocketTransport({ WebSocketImpl = globalThis.WebSocket, url = LEAP_URL } = {}) {
  return {
    kind: 'websocket',
    endpoint: 'loopback ' + new URL(url.replace(/^ws/, 'http')).host,
    open({ onOpen, onMessage, onLost }) {
      if (typeof WebSocketImpl !== 'function') { onLost('no-websocket'); return { close() {} } }
      let s
      try { s = new WebSocketImpl(url) } catch (_e) { onLost('refused'); return { close() {} } }
      s.onopen = () => { onOpen(); try { s.send(JSON.stringify({ background: true })) } catch (_e) { /* onclose follows */ } }
      s.onmessage = (event) => {
        let message
        try { message = JSON.parse(typeof event.data === 'string' ? event.data : '') } catch (_e) { return }
        onMessage(message)
      }
      s.onerror = () => onLost('error')
      s.onclose = () => onLost('closed')
      return { close() { s.onopen = s.onmessage = s.onerror = s.onclose = null; try { s.close() } catch (_e) { /* already closed */ } } }
    }
  }
}

// `api` is window.keylightNative.airwave from the preload: start/stop the helper process
// and subscribe to its sanitised messages.
export function nativeTransport(api = globalThis.keylightNative?.airwave) {
  if (!api) return null
  return {
    kind: 'native-helper',
    endpoint: 'bundled helper',
    open({ onOpen, onMessage, onLost }) {
      let live = true
      const off = api.onMessage((message) => { if (live) onMessage(message) })
      api.start().then((result) => {
        if (!live) return
        if (result?.ok) onOpen(); else onLost(result?.reason || 'start-failed')
      }, () => { if (live) onLost('start-failed') })
      return { close() { live = false; off(); api.stop().catch(() => {}) } }
    }
  }
}

export function createLeapTracker({ transport, WebSocketImpl, url, now = () => performance.now(),
  setTimer = setTimeout, clearTimer = clearTimeout, onState = () => {}, hoverMm = 60, retryMs = 2000,
  runtimeRetryMs = 5000 } = {}) {
  const line = transport || nativeTransport() || websocketTransport({ ...(WebSocketImpl !== undefined ? { WebSocketImpl } : {}), ...(url ? { url } : {}) })
  let open = null
  let state = 'off'
  let wanted = false
  let timer = null, startup = null
  let tips = []
  let observedAt = null
  let calib = null
  let watch = null
  const nativeState = () => ({ runtimeFrom: null, search: null, abi: null, device: null, services: null, exitCode: null, errors: 0, attached: 0, deviceFailed: false })
  const stats = { frames: 0, framesWithHands: 0, serverVersion: null, devices: [], closes: 0, tipsSeen: new Set(),
    native: nativeState() }
  // Keep the frame totals for the whole session, but measure the rate of the
  // current stream. The first frame starts an interval, it does not end one.
  let rateStart = null, intervals = 0, fps = 0
  const resetRate = () => { rateStart = null; intervals = fps = 0 }

  const setState = (next) => {
    if (next !== 'connecting' && startup !== null) { clearTimer(startup); startup = null }
    if (state !== next) { state = next; onState(next) }
  }
  const clearData = () => { tips = []; observedAt = null; resetRate() }
  const clearRetry = () => { if (timer !== null) { clearTimer(timer); timer = null } }
  const closeLine = () => { const o = open; open = null; if (o) o.close() }
  const schedule = (ms) => { clearRetry(); if (wanted) timer = setTimer(connect, ms) }
  const lost = (next = 'unreachable', ms = retryMs) => {
    stats.closes++; attempt++; closeLine(); clearData(); stats.native.device = null
    if (wanted) { setState(next); schedule(ms) }
  }

  // legacy WebSocket dialect: version and device control messages, then v6 frames
  const noteControl = (message) => {
    if (Number.isInteger(message.version)) stats.serverVersion = message.version
    const device = message.event?.state ?? message.deviceEvent
    if (device?.attached === false || device?.streaming === false) {
      clearData()
      if (state === 'streaming') setState('connected')
    }
    if (device && typeof device === 'object' && stats.devices.length < 8) {
      const entry = { attached: device.attached === true, streaming: device.streaming === true,
        kind: ['peripheral', 'keyboard', 'laptop'].includes(device.type) ? device.type : 'unknown' }
      if (!stats.devices.some((d) => d.attached === entry.attached && d.streaming === entry.streaming && d.kind === entry.kind)) stats.devices.push(entry)
    }
  }
  const take = (parsed, at) => {
    if (observedAt !== null && (at - observedAt > 1000 || at < observedAt)) resetRate()
    if (rateStart === null) rateStart = at
    else {
      intervals++
      const elapsed = at - rateStart
      if (elapsed >= 1000) {
        fps = Math.round(intervals * 1000 / elapsed)
        rateStart = at
        intervals = 0
      }
    }
    tips = parsed
    observedAt = at
    stats.frames++
    if (parsed.length) { stats.framesWithHands++; for (const tip of parsed) stats.tipsSeen.add(tip.side + tip.finger) }
    setState('streaming')
    watch?.(at)
  }
  const onWebSocket = (message) => {
    if (!message || typeof message !== 'object') return
    const at = now()
    noteControl(message)
    const parsed = parseLeapFrame(message, at)
    if (parsed) take(parsed, at)
  }
  // native helper dialect (renderer/airwave-bridge.cjs has already validated the shapes)
  let failedPolls = 0, lastFailedPoll = -Infinity
  const onNative = (m) => {
    const n = stats.native
    // A helper can keep running after LeapPollConnection starts failing. A
    // successful event or a quiet interval breaks the error burst. Service
    // probes come from the OS separately and say nothing about the poll.
    if (m.t === 'frame' || m.t === 'service' || m.t === 'device') failedPolls = 0
    switch (m.t) {
      case 'services': n.services = { roli: m.roli, ultraleap: m.ultraleap }; break
      case 'runtime':
        if (m.state === 'loaded') n.runtimeFrom = m.from
        else if (m.state === 'missing') { n.runtimeFrom = 'missing'; n.search = { tried: m.tried || [], seen: m.seen || [] }; clearData(); setState('runtime-missing') }
        else if (m.state === 'incompatible') { n.runtimeFrom = 'incompatible'; clearData(); setState('runtime-missing') }
        break
      case 'service':
        if (m.state === 'connected') { if (state !== 'streaming') setState('connected') }
        else { clearData(); n.device = null; setState('service-down') }
        break
      case 'device':
        n.deviceFailed = m.state === 'failed'
        if (m.state === 'attached') { n.attached++; n.device = { class: m.class, typeCode: m.typeCode, identified: m.identified, streaming: m.streaming } }
        else { n.device = null; clearData(); if (state === 'streaming') setState('connected') }
        break
      case 'abi': n.abi = { messageSize: m.messageSize, expected: m.expected }; break
      case 'error': {
        n.errors++
        if (m.stage === 'poll') {
          const at = now()
          failedPolls = at - lastFailedPoll > 1000 ? 1 : failedPolls + 1
          lastFailedPoll = at
          if (failedPolls >= 5) lost('service-down')
        }
        break
      }
      case 'frame': {
        n.deviceFailed = false
        const at = now()
        const parsed = []
        for (const hand of m.hands) {
          hand.tips.forEach((t, f) => {
            if (t) parsed.push({ side: hand.side, finger: f + 1, x: t[0], y: t[1], z: t[2], confidence: hand.conf, observedAt: at })
          })
        }
        take(parsed, at)
        break
      }
      case 'exit':
        n.exitCode = m.code
        // a helper that ends by itself (no runtime, crash) is restarted later; a missing
        // runtime is retried slowly because the person may install it while Keylight is open
        if (state === 'runtime-missing') lost('runtime-missing', runtimeRetryMs)
        else if (state === 'service-down' || (state === 'connecting' && n.runtimeFrom && m.code === 5)) lost('service-down', retryMs)
        else lost()
        break
      default: break
    }
  }

  let attempt = 0
  function connect() {
    timer = null
    if (!wanted || open) return
    stats.native = nativeState()
    failedPolls = 0
    setState('connecting')
    const mine = ++attempt
    let ended = false
    // A mismatched service can leave LeapPollConnection timing out forever,
    // even when LeapGetConnectionInfo does not report "not running".
    if (line.kind === 'native-helper') startup = setTimer(() => {
      if (mine === attempt && state === 'connecting') lost('service-down', runtimeRetryMs)
    }, 5000)
    const handlers = {
      onOpen: () => {
        if (mine !== attempt || ended) return
        if (line.kind === 'websocket') setState('connected')
      },
      onMessage: (message) => { if (mine === attempt && !ended) (line.kind === 'websocket' ? onWebSocket : onNative)(message) },
      onLost: (reason) => {
        if (mine !== attempt || ended) return
        ended = true
        if (reason === 'no-helper') { closeLine(); clearData(); setState('no-helper'); return }
        lost()
      }
    }
    let o
    try { o = line.open(handlers) } catch (_e) { handlers.onLost('refused'); return }
    if (ended || mine !== attempt || !wanted) { try { o?.close() } catch (_e) { /* nothing open */ } return }
    open = o
  }

  return {
    get state() { return state },
    get kind() { return line.kind },
    get calib() { return calib },
    set calib(value) { calib = value },
    start() { wanted = true; clearRetry(); if (!open) connect() },
    reconnect() {
      if (!wanted || state === 'connecting') return false
      clearRetry(); attempt++; closeLine(); clearData()
      connect()
      return true
    },
    stop() { wanted = false; clearRetry(); attempt++; closeLine(); clearData(); setState('off') },
    resetStats() {
      resetRate()
      Object.assign(stats, { frames: 0, framesWithHands: 0, serverVersion: null, closes: 0, devices: [], tipsSeen: new Set() })
      stats.native = nativeState()
    },
    // Frames can stop while the service is up, so streaming is judged by age too.
    fresh(limitMs = 500) {
      const age = now() - observedAt
      return observedAt !== null && age >= 0 && age <= limitMs
    },
    // One listener, called once after each frame. Calibration uses it to wait for a steady finger.
    onFrame(fn) { watch = fn; return () => { if (watch === fn) watch = null } },
    // Same shape as HandTracker.getObservation(); tips well above the pressing height are
    // hovering and not offered as candidates for a pressed key. `using` projects the same
    // frame through another calibration without switching to it.
    getObservation(using = calib) {
      const fingertips = []
      if (using) {
        // A sloping row has a different resting height at each end. Interpolate
        // between the measured presses, without extrapolating beyond them.
        const { a, b, w, lift } = using
        const c = w ? null : using.c
        const dx = b.x - a.x, dz = b.z - a.z
        const mid = c && middleFractions(a, b, c, dx, dz, Math.hypot(dx, dz))?.expected
        for (const tip of tips) {
          const q = projectTip(using, tip)
          if (!q) continue
          const along = Math.max(0, Math.min(1, (q.t - a.f) / (b.f - a.f)))
          let rest = a.y + along * (b.y - a.y)
          if (w) rest += rowValue(w.y, along)
          if (c && mid > 0 && mid < 1) {
            rest = along <= mid ? a.y + along / mid * (c.y - a.y)
              : c.y + (along - mid) / (1 - mid) * (b.y - c.y)
          }
          if (lift * (tip.y - rest) > hoverMm) continue
          fingertips.push({ ...q, side: tip.side, finger: tip.finger, confidence: tip.confidence,
            observedAt: tip.observedAt })
        }
      }
      return { active: state === 'streaming', calibrated: !!using, observedAt, fingertips, source: 'ultraleap' }
    },
    // Calibration asks for one named finger (the right index), so no height ranking is needed:
    // the sample is that finger's tip, fresh and confidently on the named hand.
    sampleFinger(side, finger, { at = now(), maxAgeMs = 200, minConfidence = 0.8 } = {}) {
      if (state !== 'streaming' || observedAt === null) return { ok: false, reason: 'not-streaming' }
      if (!(at >= observedAt) || at - observedAt > maxAgeMs) return { ok: false, reason: 'stale' }
      const candidates = tips.filter((t) => t.side === side && t.finger === finger)
      if (candidates.length > 1) return { ok: false, reason: 'ambiguous' }
      const tip = candidates[0]
      if (!tip) return { ok: false, reason: 'no-finger' }
      if (tip.confidence < minConfidence) return { ok: false, reason: 'low-confidence' }
      return { ok: true, point: { x: tip.x, y: tip.y, z: tip.z } }
    },
    // Privacy-filtered facts for a tester report: counts, flags and device classes only; no
    // positions, identifiers, serials or paths.
    describe() {
      const age = observedAt === null ? null : now() - observedAt
      const n = stats.native
      return { state, route: line.kind, endpoint: line.endpoint, serverVersion: stats.serverVersion,
        frames: stats.frames, framesWithHands: stats.framesWithHands, currentFingers: tips.length,
        leftFingers: tips.filter((tip) => tip.side === 'left').length, rightFingers: tips.filter((tip) => tip.side === 'right').length,
        framesPerSecond: age !== null && age >= 0 && age <= 1000 ? fps : 0,
        fingersSeen: stats.tipsSeen.size, devices: stats.devices.map((d) => ({ ...d })),
        connectionsLost: stats.closes, calibrated: !!calib, liftDirection: calib ? calib.lift : null,
        lastFrameAgeMs: age === null ? null : Math.round(age),
        native: line.kind === 'native-helper' ? { runtime: n.runtimeFrom, services: n.services && { ...n.services },
          search: n.search && { tried: [...n.search.tried], seen: [...n.search.seen] }, device: n.device && { ...n.device },
          abiMatch: n.abi ? n.abi.messageSize === n.abi.expected : null, helperExitCode: n.exitCode, errors: n.errors, deviceFailed: n.deviceFailed, devicesAttached: n.attached } : null }
    },
    fingertipsOverKeys(maxOff = 0.12) {
      if (!this.fresh(300)) return []
      return this.getObservation().fingertips
        .filter((tip) => tip.t >= -0.02 && tip.t <= 1.02 && Math.abs(tip.off) <= maxOff)
        .map((tip) => ({ side: tip.side, finger: tip.finger, t: Math.max(0, Math.min(1, tip.t)) }))
    }
  }
}
