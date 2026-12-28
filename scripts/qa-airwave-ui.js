// Drives the REAL app UI (isolated, muted profile) for the experimental Airwave source and
// prints what it sees. Needs the helper and fixture built (native/build.sh --fixture).
//   node scripts/qa-airwave-ui.js <screenshot-folder>
//   QA_APP=/path/to/packaged/executable node scripts/qa-airwave-ui.js <folder>   (packaged build)
//   node scripts/qa-airwave-ui.js <folder> walk    (one scenario: piano, walk, missing or coach)
//
// PROOF LEVEL: native ABI fixture. The library the helper loads is native/fake-leapc.c, a
// stand-in; no Ultraleap runtime or Airwave is involved.
//
// The app ships no test hook. Everything here is runtime-only instrumentation injected by
// the debugger before the page loads, at the real boundaries:
//   - navigator.requestMIDIAccess returns one synthetic keyboard; key presses are MIDI
//     messages delivered to the app's own MIDI handler,
//   - the light service socket (ws://127.0.0.1:9010) is replaced by one that never connects,
//     so the user's real keyboard and light daemon are never touched,
//   - canvas text is recorded so the on-canvas score and prompts can be read,
//   - blob downloads are recorded and also saved by the browser into a scratch folder.
// Waits are on real state (UI text, canvas text, the fixture's acknowledgement file), not timers.
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')

const ROOT = path.join(__dirname, '..')
const linux = process.platform === 'linux' && !process.env.QA_APP
const ELECTRON = path.join(ROOT, 'node_modules/electron/dist', linux ? 'electron' : 'Electron.app/Contents/MacOS/Electron')
const FIXTURE = path.join(ROOT, 'native/build', linux ? 'linux-fixture' : 'darwin-arm64', 'libLeapC-fixture.dylib')
const shots = path.resolve(process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'airwave-qa-')))
fs.mkdirSync(shots, { recursive: true })
const tick = (ms) => new Promise((r) => setTimeout(r, ms))   // only the poll interval of the waits below

const INSTRUMENT = (piano) => `(() => {
  // Count actual IPC deliveries. Waiting on the once-per-second UI counter
  // between two chord presses could cross the 1.5 s practice hint threshold.
  window.__qaAirFrames = 0
  window.keylightNative.airwave.onMessage((m) => { if (m.t === 'frame') window.__qaAirFrames++ })
  const realHas = URLSearchParams.prototype.has
  URLSearchParams.prototype.has = function (k) { return k === 'nokb' ? false : realHas.call(this, k) }
  window.WebSocket = class { constructor() { this.readyState = 0 } send() {} close() {} addEventListener() {} removeEventListener() {} }
  const listeners = new Set()
  const input = { id: 'qa-in', name: 'LUMI Keys BLOCK', manufacturer: 'ROLI', type: 'input', state: 'connected', connection: 'open',
    onmidimessage: null, open: () => Promise.resolve(input), close: () => Promise.resolve(input),
    addEventListener(t, fn) { if (t === 'midimessage') listeners.add(fn) }, removeEventListener(t, fn) { listeners.delete(fn) } }
  const access = { inputs: new Map([['qa-in', input]]), outputs: new Map(), sysexEnabled: true, onstatechange: null,
    addEventListener() {}, removeEventListener() {} }
  if (${piano}) {
    input.name = 'ROLI Piano'
    const port = (id, name, type) => Object.assign(new EventTarget(), {
      id, name, type, manufacturer: 'ROLI', state: 'connected', connection: 'open',
      open() { return Promise.resolve(this) }, send() {}, clear() {}
    })
    for (const suffix of ['Pedal', 'Expression']) {
      const name = 'ROLI Airwave ' + suffix
      access.inputs.set(suffix, port(suffix, name, 'input'))
      access.outputs.set(suffix, port(suffix, name, 'output'))
    }
    const pianoOut = port('piano-out', input.name, 'output')
    access.outputs.set(pianoOut.id, pianoOut)
    window.__qaPlug = (connected) => { input.state = pianoOut.state = connected ? 'connected' : 'disconnected'; access.onstatechange() }
    window.__qaCC = (name, cc, value) => access.inputs.get(name).dispatchEvent(Object.assign(new Event('midimessage'), { data: new Uint8Array([0xb0, cc, value]) }))
  }
  navigator.requestMIDIAccess = () => Promise.resolve(access)
  window.__qaKey = (pitch, on = true) => {
    const event = { data: new Uint8Array([on ? 0x90 : 0x80, pitch, on ? 90 : 0]) }
    if (input.onmidimessage) input.onmidimessage(event)
    for (const fn of listeners) fn(event)
  }
  const drawn = new Map()
  const fill = CanvasRenderingContext2D.prototype.fillText
  CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { drawn.set(String(text), performance.now()); return fill.call(this, text, ...rest) }
  window.__qaTexts = (withinMs = 400) => [...drawn].filter(([, at]) => performance.now() - at < withinMs).map(([t]) => t)
  window.__qaDownloads = []
  const create = URL.createObjectURL
  URL.createObjectURL = function (blob) { const url = create.call(this, blob); window.__qaDownloads.push({ url, type: blob.type, size: blob.size, text: blob.text() }); return url }
  const click = HTMLAnchorElement.prototype.click
  HTMLAnchorElement.prototype.click = function () { if (this.download) window.__qaDownloads.push({ name: this.download, clicked: true }); return click.call(this) }
})()`

// Each run owns its directory, app instance and ephemeral debugging port.
// Neither startup failure nor a stopped renderer may leave CI waiting forever.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'keylight-airwave-qa-'))
const cwd = linux ? path.join(scratch, 'app') : ROOT

// Keep the Linux stand-in out of the checkout's normal helper lookup path.
// Only this temporary copy of the app can start it.
function stageLinuxApp() {
  const helpers = path.join(cwd, 'native/build/linux-' + process.arch)
  fs.mkdirSync(helpers, { recursive: true })
  fs.copyFileSync(path.join(path.dirname(FIXTURE), 'keylight-leap-helper-test'), path.join(helpers, 'keylight-leap-helper'))
  for (const file of ['main.js', 'package.json', 'renderer']) fs.cpSync(path.join(ROOT, file), path.join(cwd, file), { recursive: true })
}

function linuxRuntime(profile, piano) {
  const apps = path.join(profile, 'Applications'), library = path.join(profile, 'Library')
  for (const dir of [apps, library]) fs.mkdirSync(dir, { mode: 0o755 })
  if (piano) {
    const roli = path.join(apps, 'ROLI Airwave Control.app/Contents/Helpers/com.roli.airwave.service.app',
      'Contents/Frameworks/LeapC.framework/Versions/7.8.0/LeapC')
    const other = path.join(library, 'Application Support/Ultraleap/LeapSDK/lib/libLeapC.dylib')
    for (const target of [roli, other]) {
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 })
      fs.copyFileSync(FIXTURE, target)
      fs.chmodSync(target, 0o755)
    }
  }
  return { KEYLIGHT_TEST_APPS_ROOT: apps, KEYLIGHT_TEST_LIB_ROOT: library }
}

async function session({ env, query, piano = false }) {
  const profile = fs.mkdtempSync(path.join(scratch, 'profile-'))
  const downloads = fs.mkdtempSync(path.join(scratch, 'downloads-'))
  const childEnv = { ...process.env }
  for (const key of Object.keys(childEnv)) {
    if (/^(LUMI_|KEYLIGHT_(LEAPC|FAKE_|TEST_))/.test(key)) delete childEnv[key]
  }
  Object.assign(childEnv, { LUMI_USERDATA: profile, LUMI_NO_KEYBOARD: '1', LUMI_BACKUP: '0', LUMI_QUERY: query }, env)
  const args = ['.']
  if (linux) {
    // Keep the virtual compositor active while clicking. An invisible test
    // window can block frame delivery for longer than the tracking timeout.
    args.push('--ozone-platform=headless', '--disable-gpu')
    Object.assign(childEnv, linuxRuntime(profile, piano), { LUMI_SELFTEST: '1', LUMI_QUERY: query || 'qa=airwave' })
    if (piano) delete childEnv.KEYLIGHT_LEAPC_PATH
  }
  const flag = '--remote-debugging-port=0'
  const child = process.env.QA_APP ? spawn(process.env.QA_APP, [flag], { stdio: 'ignore', env: childEnv })
    : spawn(ELECTRON, [...args, flag], { cwd, stdio: 'ignore', env: childEnv })
  let failure, ws, id = 0
  const pending = new Map()
  child.on('error', (err) => { failure = err })
  const gone = new Promise((resolve) => child.once('close', resolve))
  const close = async () => {
    try { ws?.close() } catch (_e) { /* closed */ }
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
    child.kill()
    const hardStop = setTimeout(() => child.kill('SIGKILL'), 5000)
    try { await gone } finally { clearTimeout(hardStop) }
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    if (ws.readyState !== WebSocket.OPEN) return reject(new Error('The QA window closed'))
    const n = ++id
    const done = (m) => {
      clearTimeout(limit)
      pending.delete(n)
      if (!m) reject(new Error('No response from the QA window for ' + method))
      else if (m.error) reject(new Error(method + ': ' + m.error.message))
      else resolve(m)
    }
    const limit = setTimeout(() => done(null), 15000)
    pending.set(n, done)
    ws.send(JSON.stringify({ id: n, method, params }))
  })
  try {
    let target
    const deadline = Date.now() + 30000
    while (!target && Date.now() < deadline) {
      await tick(150)
      if (failure) throw failure
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('Keylight exited before its page was available')
      try {
        const port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0])
        if (!Number.isInteger(port) || port < 1 || port > 65535) continue
        const url = 'http://127.0.0.1:' + port
        const pages = await (await fetch(url + '/json', { signal: AbortSignal.timeout(2000), redirect: 'error' })).json()
        target = pages.find((t) => t.type === 'page' && /^keylight:\/\/app\/index\.html(?:[?#]|$)/.test(t.url) &&
          t.webSocketDebuggerUrl?.startsWith('ws://127.0.0.1:' + port + '/devtools/page/'))
      } catch (_e) { /* the port file and target appear during app startup */ }
    }
    assert.ok(target, 'app page did not appear')
    ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('QA window connection timed out')), 5000)
      ws.onopen = () => { clearTimeout(timeout); resolve() }
      ws.onerror = () => { clearTimeout(timeout); reject(new Error('Could not connect to the QA window')) }
    })
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data)
      pending.get(message.id)?.(message)
    }
    ws.onclose = () => { for (const done of pending.values()) done(null) }
    await send('Page.enable')
    await send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENT(piano) })
    await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
    await send('Page.reload')
  } catch (e) {
    await close()
    throw e
  }
  const api = {
    downloads,
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails))
      return r.result.result.value
    },
    async until(expression, what, ms = 25000) {
      const end = Date.now() + ms
      for (;;) {
        try { if (await api.eval(expression)) return } catch (_e) { /* page still loading */ }
        if (Date.now() > end) throw new Error('timed out waiting for ' + what + ' (page: ' + await api.eval("JSON.stringify({ screen: document.body.dataset.screen, air: document.getElementById('airStatus')?.textContent, coach: document.getElementById('coachFeedback')?.textContent, hud: document.getElementById('scoreHud')?.textContent, texts: window.__qaTexts?.() })") + ')')
        await tick(100)
      }
    },
    async shot(name, selector) {
      let clip
      if (selector) {
        // Settings slides into view. Capture after the transition and the
        // first repaint so the crop and button states match the live view.
        clip = await api.eval(`(async () => {
          const el = document.querySelector(${JSON.stringify(selector)})
          await document.fonts.ready
          el.scrollIntoView({ block: 'center', behavior: 'instant' })
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          const moving = document.getAnimations().filter(a =>
            a.effect?.getComputedTiming().endTime < 1500 && a.playState === 'running' &&
            (el.contains(a.effect.target) || a.effect.target?.contains(el)))
          if (moving.length) await Promise.race([
            Promise.allSettled(moving.map(a => a.finished)), new Promise(resolve => setTimeout(resolve, 1600))
          ])
          const r = el.getBoundingClientRect()
          if (!el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
            throw new Error('tracking panel is covered')
          return { x: r.x, y: r.y, width: r.width, height: r.height, scale: 1 }
        })()`)
      }
      const r = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip } : {}) })
      if (!r.result?.data) throw new Error('screenshot failed: ' + JSON.stringify(r.error || r))
      fs.writeFileSync(path.join(shots, name + '.png'), Buffer.from(r.result.data, 'base64'))
    },
    text: (id2) => api.eval(`document.getElementById(${JSON.stringify(id2)}).textContent`),
    async click(id2) {
      // Exercise the same hit testing as the Mac UI. HTMLElement.click() can
      // otherwise activate a control underneath onboarding or a modal dialog.
      const position = await api.eval(`(async () => {
        const id = ${JSON.stringify(id2)}, end = performance.now() + 5000
        let hit
        do {
          const el = id.startsWith('#') ? document.querySelector(id) : document.getElementById(id)
          if (el && !el.disabled && el.getClientRects().length) {
            el.scrollIntoView({ block: 'center', behavior: 'instant' })
            const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2
            hit = document.elementFromPoint(x, y)
            if (el.contains(hit)) return { x, y }
          }
          await new Promise(resolve => requestAnimationFrame(resolve))
        } while (performance.now() < end)
        throw new Error('Unreachable control: ' + id + ' on ' + document.body.dataset.screen + ' (hit ' + (hit?.id || hit?.tagName || 'nothing') + ')')
      })()`)
      for (const type of ['mousePressed', 'mouseReleased']) {
        const result = await send('Input.dispatchMouseEvent', { type, ...position, button: 'left', clickCount: 1 })
        assert.ifError(result.error)
      }
    },
    async search(text, input = 'search') {
      await api.click(input)
      assert.equal(await api.eval("document.activeElement?.id"), input)
      assert.ifError((await send('Input.insertText', { text })).error)
      assert.equal(await api.eval("document.activeElement?.value"), text)
    },
    select: (id2, value) => api.eval(`(() => { const s = document.getElementById(${JSON.stringify(id2)}); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change')) })()`),
    press: (pitch) => api.eval(`window.__qaKey(${pitch}, true); window.__qaKey(${pitch}, false)`),
    score: async () => {
      const m = (await api.eval("document.getElementById('scoreHud').textContent")).match(/^(\d+)%, (\d+) hit$/)
      return m ? { accuracy: Number(m[1]), hits: Number(m[2]) } : null
    },
    close
  }
  return api
}

async function openSettings(app) {
  if (await app.eval("document.body.dataset.screen === 'play'")) {
    await app.click('back')
    await app.until("document.body.dataset.screen !== 'play'", 'returned from the player')
  }
  if (!await app.eval("document.body.dataset.screen === 'settings'")) await app.click('#nav button[data-screen="settings"]')
  await app.until(`document.body.dataset.screen === 'settings' && document.getElementById('airCard').getBoundingClientRect().width > 0`, 'settings screen')
}

async function scenarioMissingRuntime() {
  const app = await session({ env: { KEYLIGHT_LEAPC_PATH: '/definitely/not/here.dylib' }, query: '' })
  try {
    await app.until("document.querySelector('#onboarding[data-step=welcome]:not(.hidden) #obSkip')?.getClientRects().length", 'welcome')
    await app.click('obSkip')
    await app.until("document.getElementById('onboarding').classList.contains('hidden')", 'closed welcome')
    if (await app.eval("document.getElementById('supportDialog')?.open")) await app.click('#supportDialog button.primary')
    await openSettings(app)
    assert.equal(await app.text('airStatus'), 'Off')
    await app.shot('1-off', '#airCard')
    await app.search('LeapC', 'settingsSearch')
    await app.select('fingerSource', 'airwave')
    await app.click('airToggle')
    await app.until("document.getElementById('airStatus').textContent.includes('not found')", 'runtime-missing state')
    assert.ok(await app.eval("document.getElementById('airHelp').getClientRects().length"), 'connection advice survives search')
    console.log('QA runtime missing ->', await app.text('airStatus'), '|', await app.text('airHelp'))
    await app.shot('2-runtime-missing', '#airCard')
    await app.click('airToggle')
    await app.until("document.getElementById('airStatus').textContent === 'Off'", 'disconnected')
  } finally { await app.close() }
}

// C3..B4 is the 24-key row the song screen shows; a white key's place along the row
const WHITE = [0, 2, 4, 5, 7, 9, 11]
const fractionOf = (pitch) => { const o = Math.floor((pitch - 48) / 12), pc = (pitch - 48) % 12; return (o * 7 + WHITE.indexOf(pc)) / 13 }

async function scenarioStreamCoachExport(dir) {
  const pose = path.join(fs.mkdtempSync(path.join(scratch, 'airwave-pose-')), 'pose')
  // the pressing height: low Y for a sensor under the hand (dir +1), high Y for one above it (dir -1)
  const press = dir > 0 ? 22 : 300
  const read = (file) => { try { return fs.readFileSync(file, 'utf8').trim().split(/\s+/).map(Number) } catch (_e) { return [] } }
  const app = await session({ env: { KEYLIGHT_LEAPC_PATH: FIXTURE, KEYLIGHT_FAKE_POSE: pose, KEYLIGHT_FAKE_LIFT_DIR: String(dir) }, query: 'demo=twinkle&mode=PRACTISE' })
  // moves the fixture hand and waits until the app has received frames emitted after the move
  async function move(x, finger, y = press) {
    fs.writeFileSync(pose, `${x} ${finger} ${y}`)
    let emitted
    const end = Date.now() + 10000
    for (;;) {
      const [ax, af, ay, n] = read(pose + '.ack')
      if (Math.abs(ax - x) < 0.01 && af === finger && Math.abs(ay - y) < 0.01) { emitted = n; break }
      if (Date.now() > end) throw new Error('the fixture never acknowledged the pose ' + x + ' ' + finger)
      await tick(20)
    }
    await app.until(`window.__qaAirFrames >= ${emitted + 3}`, 'frames after the move reached the app')
  }
  try {
    fs.writeFileSync(pose, `0 2 ${press}`)
    await app.until("document.body.dataset.screen === 'play'", 'song on screen')
    await app.until("document.querySelector('#kbStatus.on')", 'synthetic keyboard bound through MIDI')
    await openSettings(app)
    await app.select('fingerSource', 'airwave')
    if (!await app.eval("document.getElementById('coachEnabled').checked")) await app.click('coachEnabled')
    assert.equal(await app.eval("document.getElementById('coachEnabled').checked"), true)
    await app.click('airToggle')
    await app.until("document.getElementById('airStatus').textContent === 'Receiving fingertips'", 'streaming fingertips')
    console.log('QA streaming ->', await app.text('airStatus'), '|', await app.text('airFrames'))
    assert.equal(await app.eval("document.getElementById('airCalibrate').disabled"), false)
    await app.shot('3-streaming', '#airCard')

    // calibrate with two real MIDI key presses: lowest key with the hand at x=-100, highest at x=+100
    await app.click('airCalibrate')
    await move(-100, 2)
    await app.press(48)
    await app.until("/Calibration 2 of 3/.test(document.getElementById('airHelp').textContent)", 'first calibration press accepted')
    await move(100, 2)
    await app.press(71)
    await app.until("/Calibration 3 of 3/.test(document.getElementById('airHelp').textContent)", 'second calibration press accepted')
    assert.equal(await app.text('airCalState'), 'Not set')       // not trusted until the lift direction is measured
    await move(100, 2, press + dir * 60)                         // lift the same finger about 6 cm and hold
    await app.until("document.getElementById('airCalState').textContent === 'Set'", 'calibration saved after the lift')
    await move(100, 2, press)
    console.log(`QA calibration (lift ${dir > 0 ? 'raises' : 'lowers'} Y) ->`, await app.text('airCalState'))

    // start the song in Wait mode and play its first note (C4, suggested right-hand thumb) with the thumb
    // On a fresh Studio profile Home leads with a lesson. Choose this song
    // through Songs, rather than relying on a previous session or a hidden button.
    await app.click('#nav button[data-screen="search"]')
    await app.until("document.body.dataset.screen === 'search'", 'Songs')
    await app.search('Twinkle')
    await app.click('#libraryGrid .cover-btn[aria-label^="Twinkle Twinkle Little Star,"]')
    await app.until("document.body.dataset.screen === 'play'", 'song screen')
    await app.click('#speedTrack [data-speed="wait"]')
    await app.until("document.querySelector('#speedTrack [data-speed=wait].on')", 'Wait mode')
    await move(-100 + 200 * fractionOf(60), 1)
    await app.click('btnPlay')
    await app.until("window.__qaTexts(150).some((t) => /Your turn/.test(t))", 'song waiting for the first note')
    const before = await app.score()
    await app.press(60)
    await app.until("/Suggested finger/.test(document.getElementById('coachFeedback').textContent)", 'match feedback')
    const matchText = await app.eval("document.getElementById('coachFeedback').textContent")
    console.log('QA coaching (thumb on the suggested thumb) ->', matchText)
    assert.equal(matchText, 'Suggested finger 1: observed 1, right hand.')
    await app.until(`document.getElementById('scoreHud').textContent === '100%, 1 hit'`, 'score after the first note')
    const afterMatch = await app.score()
    // A hidden Electron window may take several seconds to return a capture.
    // Keep the two notes of this chord inside the real first-try hint window.
    const capture = app.shot('4-play-match')

    // the same opening chord also waits for the left-hand C3. The fixture only has a right hand, so
    // pressing it with the right index is a confident, different hand and finger: advisory mismatch
    const mid = await app.score()
    await move(-100 + 200 * fractionOf(48), 2)
    await app.press(48)
    await capture
    await app.until("/Right note/.test(document.getElementById('coachFeedback').textContent)", 'mismatch feedback')
    const mismatchText = await app.eval("document.getElementById('coachFeedback').textContent")
    console.log('QA coaching (right index on the left-hand note) ->', mismatchText)
    assert.match(mismatchText, /^Right note\. Suggested left finger [1-5]; observed right finger 2\.$/)
    await app.until(`document.getElementById('scoreHud').textContent === '100%, ${(mid?.hits ?? 0) + 1} hit'`, 'score after the mismatch')
    const afterMismatch = await app.score()
    // note scoring is the same whatever the finger: both presses were the right key and both count
    assert.equal(before === null || before.hits === 0, true)
    assert.equal(afterMatch.hits, 1)
    assert.equal(afterMismatch.hits, afterMatch.hits + 1)
    assert.equal(afterMatch.accuracy, 100)
    assert.equal(afterMismatch.accuracy, 100)
    await app.shot('5-play-mismatch')

    // export: the button downloads a text report; read the saved file
    await openSettings(app)
    await app.click('airReport')
    const file = path.join(app.downloads, 'keylight-airwave-report.txt')
    for (let i = 0; i < 100 && !fs.existsSync(file); i++) await tick(100)
    const saved = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
    const recorded = await app.eval('Promise.all(window.__qaDownloads.filter((d) => d.text).map((d) => d.text))')
    const report = saved ?? recorded[0]
    console.log('QA export ->', saved ? 'saved by the browser to a scratch folder' : 'blob recorded (browser did not save a file)', `(${report?.length} characters)`)
    assert.ok(report, 'the export produced no report')
    assert.deepEqual(await app.eval('window.__qaDownloads.filter((d) => d.clicked).map((d) => d.name)'), ['keylight-airwave-report.txt'])
    assert.match(report, /^Keylight experimental Airwave tracking report/)
    assert.match(report, /UNVERIFIED/)
    assert.match(report, /Route: native-helper/)
    assert.match(report, /Tracking device reported: Yes, class SIR170, type code 4611/)
    assert.match(report, /Library message layout check: Matches/)
    assert.match(report, /Distinct fingers seen \(of 10\): 5/)
    assert.match(report, /Key calibration set: Yes/)
    assert.match(report, dir > 0 ? /Measured lift direction \(sensor Y\): Raising a finger increases Y/ : /Measured lift direction \(sensor Y\): Raising a finger decreases Y/)
    assert.match(report, /Airwave-named MIDI input present: No/)
    assert.match(report, /Frames received: [1-9]\d*/)
    for (const secret of ['/Users', '/var/folders', os.homedir(), 'serial number', 'serial:', '-100', 'keylight-qa-profile', 'twinkle', 'Twinkle']) assert.equal(report.includes(secret), false, 'report leaked ' + secret)

    // switching back to the camera stops the helper and leaves the camera card untouched
    await app.select('fingerSource', 'camera')
    await app.until("document.getElementById('airStatus').textContent === 'Off'", 'helper stopped')
    assert.equal(await app.text('camStatus'), 'Off')
  } finally { await app.close(); fs.rmSync(path.dirname(pose), { recursive: true, force: true }) }
}

// The 49-key Piano (C2 to C6) under an overhead sensor: X falls towards the high keys, Y falls
// when a finger lifts. `move` puts the right index somewhere and waits for the app to see it.
async function pianoSession(name) {
  const temp = fs.mkdtempSync(path.join(scratch, name + '-'))
  const pose = path.join(temp, 'pose')
  fs.writeFileSync(pose, '300 2 300')
  const app = await session({ env: { KEYLIGHT_LEAPC_PATH: FIXTURE, KEYLIGHT_FAKE_POSE: pose, KEYLIGHT_FAKE_LIFT_DIR: '-1' },
    query: 'screen=settings', piano: true })
  const move = async (x, y) => {
    fs.writeFileSync(pose, x + ' 2 ' + y)
    const deadline = Date.now() + 5000
    while (Date.now() < deadline) {
      const ack = fs.existsSync(pose + '.ack') ? fs.readFileSync(pose + '.ack', 'utf8').trim().split(' ').map(Number) : []
      if (ack[0] === x && ack[2] === y) {
        await app.until(`window.__qaAirFrames >= ${ack[3] + 3}`, 'fresh Airwave frame')
        return
      }
      await tick(20)
    }
    assert.fail('no pose received')
  }
  return { app, move, end: async () => { await app.close(); fs.rmSync(temp, { recursive: true, force: true }) } }
}

async function scenarioAirwavePiano() {
  const { app, move, end } = await pianoSession('airwave-piano')
  try {
    await app.until("document.body.dataset.screen === 'settings'", 'booted into Settings')
    await openSettings(app)
    await app.until("window.keylightMidiState().keys === 49 && window.keylightMidiState().out === 'ROLI Piano'", 'Piano MIDI pair')
    for (const id of ['kbPort', 'obKbPort', 'instrumentOutput', 'midiLightPort']) assert.doesNotMatch(await app.text(id), /Airwave/)
    assert.doesNotMatch(await app.text('gestureInput'), /Pedal|ROLI Piano/)
    assert.match(await app.text('gestureInput'), /Airwave Expression/)
    await app.select('gestureInput', 'Expression')
    await app.eval("window.__qaCC('Expression', 26, 127)")
    assert.match(await app.text('gestureStatus'), /Receiving gestures/)
    await app.search('Airwave', 'settingsSearch')
    await app.click('airPedal')
    await app.eval("window.__qaCC('Pedal', 64, 127); window.__qaCC('Pedal', 64, 0)")
    await app.click('airToggle')
    await app.until("document.getElementById('airStatus').dataset.state === 'tracking'", 'live tips')
    assert.equal(await app.eval("document.getElementById('fingerSource').value"), 'airwave')
    if (linux) {
      assert.equal(await app.text('airRuntime'), 'ROLI Airwave Control')
      console.log('QA discovered the ROLI 7.8.0 fixture ahead of a competing LeapC with no override')
    }
    await move(300, 300)
    await app.click('airCalibrate')
    await app.press(36)  // changes the previously assumed range while Settings is visible
    assert.match(await app.text('airHelp'), /Calibration 2 of 3/)
    assert.ok(await app.eval("document.getElementById('airHelp').getClientRects().length"), 'calibration prompts survive search')
    await app.shot('7-piano-high-key', '#airCard')
    await move(-300, 300)
    await app.press(84)
    assert.match(await app.text('airHelp'), /Calibration 3 of 3/)
    await move(-300, 245)
    await app.until("document.getElementById('airCalState').textContent === 'Set'", 'overhead lift')
    const waiting = `document.getElementById('airCheckRow').getAttribute('role') === 'status' &&
      document.getElementById('airWaiting').getClientRects().length > 0 &&
      !document.getElementById('airKeyCheck').getClientRects().length &&
      document.getElementById('airTotals').textContent === '0 matched, 0 missed, 0 unclear'`
    await app.until(waiting, 'live region is visible before a first key check')
    // Include a black key. In this 600 mm fixture C#4 is 9 mm past C4.
    for (const [pitch, x] of [[48, 150], [60, 0], [61, -9], [72, -150]]) {
      await move(x, 300)
      await app.press(pitch)
      assert.match(await app.text('airKeyCheck'), /Right index matched.*Near centre/)
    }
    const noticeGone = "!document.querySelector('#status.show') && getComputedStyle(document.getElementById('status')).opacity === '0'"
    await app.until(noticeGone, 'calibration notice cleared')
    await app.shot('6-piano-check', '#airCard')
    await app.click('airReport')
    await app.until("window.__qaDownloads.some((d) => d.clicked)", 'report download')
    const report = await app.eval('window.__qaDownloads.find((d) => d.type.startsWith("text/plain")).text')
    assert.match(report, /Right index checks in Settings: 4 matched out of 4/)
    assert.match(report, /Airwave-named MIDI input present: Yes/)
    if (process.env.KEYLIGHT_QA_EXPECT_AIRWAVE_BUILD === '1') {
      const { version } = require('../package.json')
      assert.ok(report.split('\n').includes('Version: ' + version + ' (Airwave Test 4)'), 'current packaged Airwave build')
    }
    assert.match(report, /ROLI Piano connected: Yes/)
    if (linux) assert.match(report, /ROLI Airwave Control .*LeapC/)
    assert.match(report, /Airwave expression input present: Yes/)
    assert.match(report, /Gesture CC received from selected port: Yes/)
    assert.match(report, /Airwave pedal input present: Yes, sustain enabled: Yes/)
    assert.doesNotMatch(report, /C4|\/Users\/|\/tmp\/|qa-in|piano-out/)
    assert.doesNotMatch(report, /Near centre|mm towards/)
    await app.until(noticeGone, 'report notice cleared')
    for (const [x, direction] of [[-17, 'higher'], [17, 'lower']]) {
      await move(x, 300)
      await app.press(60)
      assert.match(await app.text('airKeyCheck'), /^Missed[.] You played C4/)
      assert.match(await app.text('airKeyCheck'), new RegExp('17 mm towards ' + direction))
      if (direction === 'higher') await app.shot('8-piano-drift', '#airCard')
    }
    console.log('QA the black key and white keys match, both 17 mm offsets point in the correct direction')
    await app.click('airMiddle')
    await app.until("/centre of C4/.test(document.getElementById('airHelp').textContent)", 'named middle key')
    await move(-16, 300)
    await app.press(60)
    await app.until("/Lift/.test(document.getElementById('airHelp').textContent)", 'ask for a lift')
    await move(-16, 245)
    await app.until("/C4 again/.test(document.getElementById('airHelp').textContent)", 'wait for a fresh repeat')
    await app.shot('9-piano-middle', '#airCard')
    await move(-17, 300)
    await app.press(60)
    await app.until("/3 keys/.test(document.getElementById('airCalState').textContent)", 'middle calibration committed')
    for (const [pitch, x] of [[36, 300], [84, -300], [60, -17]]) {
      await move(x, 300)
      await app.press(pitch)
      assert.match(await app.text('airKeyCheck'), /^Right index matched/)
    }
    assert.equal(await app.text('airTotals'), '3 matched, 0 missed, 0 unclear')
    await app.until(noticeGone, 'middle key notice cleared')
    await app.shot('10-piano-aligned', '#airCard')
    await app.click('airReport')
    await app.until('window.__qaDownloads.filter(d => d.clicked).length >= 2', 'second report')
    const updated = await app.eval('window.__qaDownloads.filter(d => d.type?.startsWith("text/plain")).at(-1).text')
    assert.match(updated, /Calibration points: 3/)
    assert.match(updated, /Matched by keyboard third: low 1\/1, middle 1\/1, high 1\/1/)
    assert.doesNotMatch(updated, /C4|mm towards|Near centre|\/Users\/|\/tmp\/|qa-in|piano-out/)
    await app.click('airReset')
    assert.equal(await app.eval("document.getElementById('airCheckTotals').hidden"), true)
    await app.until(waiting, 'reset removes the result but leaves a visible place to announce the next one')
    await app.click('airTwoKeys')
    await app.press(60)
    assert.match(await app.text('airKeyCheck'), /^Missed.*17 mm towards higher/)
    console.log('QA middle-key repeat, preserved ends, corrected drift, report, reset and undo passed')
    await app.eval('window.__qaPlug(false)')
    await app.until("!document.getElementById('airKeyCheck').textContent && document.getElementById('airKeyCheck').parentElement.hidden", 'key check cleared after unplug')
    await app.eval('window.__qaPlug(true)')
    await app.until("window.keylightMidiState().out === 'ROLI Piano' && !document.getElementById('airCalibrate').disabled", 'Piano available for calibration again')
    await app.click('airCalibrate')
    await app.press(72)
    assert.match(await app.text('airHelp'), /Calibration 2 of 3/)
    await app.eval('window.__qaPlug(false)')
    await app.until("window.keylightMidiState().in === null && window.keylightMidiState().out === null", 'no accessory selected after unplug')
    await app.until("!document.getElementById('airHelp').textContent.includes('Calibration 2')", 'interrupted calibration cleared')
    await app.eval('window.__qaPlug(true)')
    await app.until("window.keylightMidiState().out === 'ROLI Piano'", 'Piano reconnected')
    console.log('QA 49 keys, no open song, reversed X and Y, six key checks, accessory routing, unplug and reconnect passed')
  } finally { await end() }
}

// Walk the keys on a row that bends the way a tester's three keys did (+4, +16.5, -2 mm).
async function scenarioWalk() {
  const { physicalKeys, noteName } = await import('../renderer/views.js')
  const keys = physicalKeys(36, 49), span = keys.at(-1).cx - keys[0].cx
  const at = (pitch, off = 0) => {                      // one decimal: the fixture echoes the pose as text
    const f = (keys.find((k) => k.pitch === pitch).cx - keys[0].cx) / span
    return Math.round((300 - 600 * f - (4 * (1 - f) - 2 * f + 15.5 * Math.sin(Math.PI * f)) - off) * 10) / 10
  }
  const names = new Map(keys.map((k) => [noteName(k.pitch), k.pitch]))
  const { app, move, end } = await pianoSession('airwave-walk')
  const play = async (pitch) => { await move(at(pitch), 300); await app.press(pitch) }
  const saved = () => app.eval("JSON.stringify(JSON.parse(localStorage.getItem('lumi.settings')).airCalib)")
  const shown = (id) => app.eval(`document.getElementById('${id}').getClientRects().length > 0`)
  const count = "document.getElementById('airWalkCount').textContent"
  try {
    await app.until("document.body.dataset.screen === 'settings'", 'booted into Settings')
    await openSettings(app)
    await app.until("window.keylightMidiState().keys === 49 && window.keylightMidiState().out === 'ROLI Piano'", 'Piano MIDI pair')
    await app.select('fingerSource', 'airwave')
    await app.click('airToggle')
    await app.until("document.getElementById('airStatus').dataset.state === 'tracking'", 'live tips')
    await app.click('airCalibrate')
    await move(300, 300); await app.press(36)
    await move(-300, 300); await app.press(84)
    await move(-300, 245)
    await app.until("document.getElementById('airCalState').textContent === 'Set'", 'two-key calibration')
    const before = await saved()
    await app.until("!document.getElementById('airWalk').disabled", 'walk offered')
    await app.shot('11-walk-offered', '#airCard')
    await app.click('airWalk')
    await app.until("/^Play each white key once/.test(document.getElementById('airHelp').textContent)", 'walk prompt')
    assert.equal(await app.eval('document.activeElement.id'), 'airCalibrate', 'focus moves to Cancel walk when the button goes')
    const whites = keys.filter((k) => !k.black)
    for (const [i, { pitch }] of whites.entries()) {
      if (i === 9) {                                    // a finger over another key, then the same key played properly
        await move(at(pitch, 60), 300); await app.press(pitch)
        await app.until("/was not counted/.test(document.getElementById('airWalkNote').textContent)", 'a plain reason to repeat')
        await app.shot('12-walk-repeat', '#airCard')
        await app.eval("document.getElementById('airCard').style.width = '340px'")
        const wide = await app.eval("[...document.querySelectorAll('#airWalkPanel, #airWalkPanel *, #airCard .air-cal-actions *')].filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > document.getElementById('airCard').getBoundingClientRect().right + 1).map((e) => e.id || e.tagName)")
        assert.deepEqual(wide, [], 'nothing runs out of a narrow card')
        await app.shot('13-walk-narrow', '#airCard')
        await app.eval("document.getElementById('airCard').style.width = ''")
      }
      await play(pitch)
      await app.until(i === whites.length - 1 ? "/^Check note 1 of 12/.test(document.getElementById('airHelp').textContent)"
        : `${count} === '${i + 1} of 29 white keys'`, noteName(pitch) + ' counted')
    }
    assert.equal(await saved(), before, 'nothing saved before the check')
    assert.equal(await shown('airWalkSkip'), false)
    for (let i = 0; i < 12; i++) {
      const name = (await app.text('airHelp')).match(/^Check note (\d+) of 12[.] Play (\S+) with/)
      assert.equal(Number(name[1]), i + 1)
      if (i === 4) await app.shot('14-walk-check', '#airCard')
      await play(names.get(name[2]))
      await tick(420)                                   // the app ignores a repeat of the same note within 0.4 s
    }
    await app.until("document.getElementById('airCalState').textContent === 'Set, full row'", 'walk saved')
    const after = await saved()
    assert.notEqual(after, before)
    console.log('QA walk ->', await app.text('airWalkNote'))
    assert.match(await app.text('airWalkNote'), /^Saved[.] 12 of 12 new notes lined up/)
    for (const id of ['airWalkLive', 'airWalk', 'airMiddle', 'airTwoKeys']) assert.equal(await shown(id), false, id)
    await play(60)
    assert.match(await app.text('airKeyCheck'), /^Right index matched C4/)
    await app.until("!document.querySelector('#status.show') && getComputedStyle(document.getElementById('status')).opacity === '0'", 'notice cleared')
    await app.shot('15-walk-saved', '#airCard')
    await app.click('airReport')
    await app.until("window.__qaDownloads.some((d) => d.clicked)", 'report download')
    const report = await app.eval('window.__qaDownloads.find((d) => d.type?.startsWith("text/plain")).text')
    assert.match(report, /Last walk: Better on the new notes, correction applied/)
    assert.doesNotMatch(report, /\bC[2-7]\b|mm towards|\/Users\/|\/tmp\/|qa-in|piano-out/)
    await app.click('airWalkUndo')
    assert.equal(await saved(), before, 'Undo walk is exact')
    await play(60)
    assert.match(await app.text('airKeyCheck'), /^Missed[.] You played C4/)
    await app.click('airWalkUndo')
    assert.equal(await saved(), after, 'Restore walk is exact')
    await app.click('airWalkUndo')
    await app.click('airCalibrate')                     // leaves no half-finished step behind
    await app.click('airCalibrate')
    assert.equal(await saved(), before)
    console.log('QA walk: 29 keys, 12 check notes, one repeat, save, report, undo and restore passed')
  } finally { await end() }
}

;(async () => {
  if (linux) stageLinuxApp()
  const only = process.argv[3]
  if (!only || only === 'piano') await scenarioAirwavePiano()
  if (!only || only === 'walk') await scenarioWalk()
  if (!only || only === 'missing') await scenarioMissingRuntime()
  if (!only || only === 'coach') { await scenarioStreamCoachExport(1); await scenarioStreamCoachExport(-1) }
  console.log('QA airwave UI done; screenshots in ' + shots)
})().catch((error) => { console.error(error); process.exitCode = 1 })
  .finally(() => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }))
