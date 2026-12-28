// Port priority, explicit permission, quiet tests, shutdown and protocol boundaries.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { EventEmitter } = require('node:events')
const { keyboardLinkPath, createKeyboardLink, wireKeyboardLink } = require('../renderer/keyboard-link.cjs')

const expected = '/Applications/Keylight.app/Contents/Helpers/Keylight Link.app/Contents/MacOS/Keylight Link'
test('only the packaged Mac connection can start a helper', () => {
  const mac = { platform: 'darwin', packaged: true, resources: '/Applications/Keylight.app/Contents/Resources',
    exists: file => file === expected }
  assert.equal(keyboardLinkPath(mac), expected)
  for (const opts of [{ packaged: false }, { quiet: true }, { platform: 'win32' },
    { platform: 'linux' }, { resources: '' }, { exists: () => false }]) assert.equal(keyboardLinkPath({ ...mac, ...opts }), null)
  assert.equal(createKeyboardLink({ file: null, spawn: assert.fail, send: assert.fail }).start(), 'absent')
})

function runtime() {
  const calls = [], events = [], timers = new Map()
  function spawn(...args) {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.signals = []
    child.kill = signal => child.signals.push(signal)
    child.tell = message => child.stdout.emit('data', Buffer.from(message))
    calls.push({ args, child })
    return child
  }
  const clock = { setTimeout(fn, time) { timers.set(fn, time); return fn }, clearTimeout(fn) { timers.delete(fn) } }
  const sessions = createKeyboardLink({ file: expected, parent: 100, spawn, send: value => events.push(value), clock })
  return { calls, events, timers, spawn, sessions }
}

test('only known states reach the window, retries never overlap or inherit a stale reply', () => {
  const { calls, events, timers, sessions } = runtime()
  assert.equal(sessions.status(), 'idle')
  assert.equal(calls.length, 0)
  assert.equal(sessions.start(), 'permission')
  sessions.start()
  assert.equal(calls.length, 1)
  const { child, args } = calls[0]
  assert.equal(args[0], expected)
  assert.deepEqual(args[1], ['--parent', '100'])
  assert.deepEqual(args[2].stdio, ['ignore', 'pipe', 'ignore'])
  child.tell('s can\nscann')
  child.tell('ing\nconnecting\nconnected\nmalformed device name\n')
  assert.deepEqual(events, ['permission', 'scanning', 'connecting', 'connected'])
  assert.equal(timers.size, 0)
  sessions.stop()
  sessions.stop()
  child.tell('connected\n')
  sessions.start()
  assert.equal(calls.length, 1)
  assert.deepEqual(child.signals, ['SIGTERM'])
  assert.equal(sessions.status(), 'stopping')
  child.emit('close')
  assert.equal(sessions.status(), 'idle')
  sessions.start()
  child.tell('connected\n')
  child.emit('error', Error('stale'))
  assert.equal(sessions.status(), 'permission')
  calls[1].child.emit('error', Error('private'))
  assert.equal(sessions.status(), 'start-error')
  assert.equal(timers.size, 0)
})

test('bounded waits, abort, and native USB handoff all release the session', () => {
  for (const end of ['off', 'denied', 'unsupported', 'not-found', 'multiple', 'timeout', 'native-present',
    'no-midi', 'connection-error', 'notification-error', 'midi-error', 'write-error', 'disconnected']) {
    const { calls, sessions, events, timers } = runtime()
    sessions.start()
    calls[0].child.tell('scanning\nconnecting\n' + end + '\nconnected\n')
    calls[0].child.emit('close')
    assert.equal(sessions.status(), end)
    assert.ok(!events.includes('connected'))
    assert.equal(timers.size, 0)
  }
  const { calls, sessions, timers } = runtime()
  sessions.start()
  const first = calls[0].child
  first.tell('scanning\n')
  timers.keys().next().value()
  assert.deepEqual(first.signals, ['SIGTERM'])
  timers.keys().next().value()
  assert.deepEqual(first.signals, ['SIGTERM', 'SIGKILL'])
  first.emit('close')
  assert.equal(sessions.status(), 'timeout')
  sessions.start()
  calls[1].child.tell('x'.repeat(1025))
  calls[1].child.emit('close')
  assert.equal(sessions.status(), 'start-error')
})

test('IPC rejects foreign frames, background starts and maintenance windows', () => {
  const { calls, spawn } = runtime()
  const app = new EventEmitter(), processHost = new EventEmitter(), owner = new EventEmitter(), win = new EventEmitter()
  const url = 'keylight://app/index.html'
  Object.assign(owner, { mainFrame: { url }, isDestroyed: () => false, send() {} })
  let visible = false, focus = true
  Object.assign(win, { webContents: owner, isVisible: () => visible, isMinimized: () => false,
    isFocused: () => focus, isDestroyed: () => false })
  const handlers = new Map()
  const ipcMain = { handle: (k, fn) => handlers.set(k, fn), removeHandler: k => handlers.delete(k) }
  wireKeyboardLink({ app, ipcMain, win, file: expected, spawn, own: u => u === url, processHost })
  const event = { sender: owner, senderFrame: owner.mainFrame }
  const start = handlers.get('keyboard-link:start')
  assert.equal(start(event), 'refused')
  visible = true
  assert.equal(start({ ...event, senderFrame: { url } }), 'refused')
  assert.equal(start({ ...event, sender: {} }), 'refused')
  owner.mainFrame.url = 'https://example.invalid/'
  assert.equal(start(event), 'refused')
  owner.mainFrame.url = url
  focus = false
  assert.equal(start(event), 'refused')
  focus = true
  assert.equal(calls.length, 0)
  assert.equal(start(event), 'permission')
  calls[0].child.tell('connected\n')
  assert.equal(handlers.get('keyboard-link:stop')({}), 'refused')
  assert.deepEqual(calls[0].child.signals, [])
  owner.emit('render-process-gone')
  assert.deepEqual(calls[0].child.signals, ['SIGTERM'])
  calls[0].child.emit('close')
  start(event)
  win.emit('closed')
  assert.deepEqual(calls[1].child.signals, ['SIGTERM'])
  assert.equal(handlers.size, 0)
  assert.equal(processHost.listenerCount('exit'), 0)
})

test('connection appears for the selected keyboard only and keeps Disconnect during hotplug', async () => {
  const { keyboardLinkView: view } = await import('../renderer/keyboard-link-ui.js')
  const opts = { selected: true, online: false, state: 'idle' }
  assert.equal(view({ ...opts, selected: false }), null)
  assert.equal(view({ ...opts, online: true }), null)
  assert.equal(view({ ...opts, state: 'absent' }), null)
  assert.match(view(opts).button, /Connect over Bluetooth/)
  assert.match(view({ ...opts, state: 'multiple' }).message, /More than one/)
  assert.match(view({ ...opts, state: 'denied' }).message, /System Settings/)
  assert.equal(view({ ...opts, online: true, state: 'connected' }).button, 'Disconnect Bluetooth')
  assert.equal(view({ ...opts, state: 'stopping' }).busy, true)
  assert.match(view({ ...opts, state: 'disconnected' }).button, /again/)
})

test('both helper bundles have dedicated permissions and a signed build path', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
  const pack = read('scripts/package.sh'), sign = read('scripts/sign-mac.sh')
  assert.match(pack, /native\/keyboard-link\/build\.sh/)
  assert.match(pack, /set_string NSBluetoothAlwaysUsageDescription/)
  assert.match(pack, /Keylight Link" --self-check/)
  assert.match(read('native/keyboard-link/Info.plist'), /NSBluetoothAlwaysUsageDescription/)
  for (const [part, entitlement] of [['link', 'device.bluetooth'], ['airwave', 'cs.disable-library-validation']]) {
    const file = 'mac-' + part + '-entitlements.plist'
    assert.ok(pack.includes(file) && sign.includes(file))
    assert.deepEqual([...read('scripts/' + file).matchAll(/<key>(.+?)<\/key>/g)].map(m => m[1]), ['com.apple.security.' + entitlement])
  }
})

test('Swift codec, all supported MTUs and malformed input', { skip: process.platform !== 'darwin' && process.env.KEYLIGHT_SWIFT_TEST !== '1' }, () => {
  const r = spawnSync('bash', ['native/keyboard-link/tests/run.sh'], { cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 90000 })
  assert.equal(r.status, 0, String(r.error || r.stderr))
  assert.match(r.stdout, /protocol and boundary checks passed/)
})
