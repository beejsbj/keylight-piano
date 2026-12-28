// Run with node scripts/test-ios-orientation.js. renderer/ios-orientation.js: enterPlayer/leavePlayer send one bridge request
// each on the iPhone/iPad app, and nothing anywhere else.
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const path = require('node:path')

async function run(platform) {
  globalThis.location = { search: platform ? '?platform=' + platform : '' }
  const log = []
  globalThis.KeylightNative = { postMessage(raw) { const m = JSON.parse(raw); log.push(m); queueMicrotask(() => globalThis.__keylightNativeReceive?.({ id: m.id, result: true })) } }
  const url = pathToFileURL(path.join(__dirname, '..', 'renderer', 'ios-orientation.js')).href
  const { enterPlayer, leavePlayer } = await import(url)
  leavePlayer(); enterPlayer(); enterPlayer(); leavePlayer(); leavePlayer()
  await new Promise((resolve) => setTimeout(resolve, 50))
  return log
}

// platform.js decides once at import, so each platform runs in its own process
if (process.argv[2]) {
  run(process.argv[2]).then((log) => console.log(JSON.stringify(log))).catch((error) => { console.error(error); process.exit(1) })
} else {
  // Build 12 crashed when UIKit rejected a rotation on a background queue.
  // Even an empty Swift 6 main-actor error closure can assert on entry.
  const swift = path.join(__dirname, '../ios/Keylight/WebViewController.swift')
  if (require('node:fs').existsSync(swift)) { // The public desktop tree omits the native host.
    const requests = require('node:fs').readFileSync(swift, 'utf8').match(/\.requestGeometryUpdate\([^\n]*/g) || []
    assert.ok(requests.length && requests.every(line => /, errorHandler: nil\)$/.test(line)),
      'No actor-isolated callback on a rejected UIKit geometry request, including simulator QA')
  }
  const { execFileSync } = require('node:child_process')
  const logs = (platform) => JSON.parse(execFileSync(process.execPath, [__filename, platform], { encoding: 'utf8' }))
  const ios = logs('ios')
  assert.deepEqual(ios.map((m) => [m.op, m.mode]), [['orientation', 'landscape'], ['orientation', 'free']], 'one lock, one release, no repeats')
  assert.ok(ios.every((m) => Number.isInteger(m.id) && m.id >= 1))
  for (const platform of ['win', 'android']) assert.deepEqual(logs(platform), [], platform + ' sends nothing')
  console.log('ios-orientation: ok')
}
