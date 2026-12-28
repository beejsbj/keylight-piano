// The only executable reachable here is the nested keyboard helper. The page
// supplies no paths, device IDs, arguments, or raw Bluetooth messages.
const path = require('node:path').posix   // always a macOS app path, including in cross-platform tests

const BUSY = new Set(['permission', 'scanning', 'connecting', 'connected'])
const ENDED = new Set(['off', 'denied', 'unsupported', 'not-found', 'multiple', 'timeout', 'native-present',
  'connection-error', 'notification-error', 'no-midi', 'midi-error', 'write-error', 'disconnected', 'stopped'])

function keyboardLinkPath({ platform, packaged, resources, quiet, exists }) {
  if (platform !== 'darwin' || !packaged || quiet || !resources) return null
  const file = path.join(resources, '..', 'Helpers', 'Keylight Link.app', 'Contents', 'MacOS', 'Keylight Link')
  return exists(file) ? file : null
}

function createKeyboardLink({ file, spawn, send, parent = process.pid, clock = globalThis }) {
  let state = file ? 'idle' : 'absent'
  let active = null
  const publish = next => {
    if (state !== next) { state = next; send(next) }
    return state
  }
  const clear = session => {
    if (session.timer != null) clock.clearTimeout(session.timer)
    session.timer = null
  }
  function later(session, ms, callback) {
    clear(session)
    session.timer = clock.setTimeout(() => { if (session === active) callback() }, ms)
    session.timer?.unref?.()
  }
  function stop(reason = 'idle') {
    const session = active
    if (!session) return publish(file ? reason : 'absent')
    if (session.finishing) return state
    session.finishing = reason
    publish('stopping')
    // Let the helper finish a split packet and give back control of the lights.
    later(session, 1500, () => { try { session.child.kill('SIGKILL') } catch {} })
    try { session.child.kill('SIGTERM') } catch {}
    return state
  }
  function start() {
    if (!file || active) return state
    let child
    try {
      child = spawn(file, ['--parent', String(parent)], {
        stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true
      })
    } catch { return publish('start-error') }
    const session = active = { child, timer: null, finishing: null }
    let pending = ''
    const finish = () => {
      if (active !== session) return
      clear(session)
      active = null
      publish(session.finishing || (state === 'connected' ? 'disconnected' : 'start-error'))
    }
    child.once('error', finish)
    child.once('close', finish)
    child.stdout.on('error', () => { if (active === session) stop('start-error') })
    child.stdout.on('data', data => {
      if (active !== session || session.finishing) return
      if (data.length + pending.length > 1024) { stop('start-error'); return }
      pending += data.toString('utf8')
      const lines = pending.split('\n')
      pending = lines.pop()
      for (const line of lines) {
        if (ENDED.has(line)) {
          session.finishing = line === 'stopped' ? 'idle' : line
          later(session, 1500, () => { try { child.kill('SIGKILL') } catch {} })
          break
        }
        if (!BUSY.has(line)) continue
        if (line === 'connected') clear(session)
        else later(session, line === 'permission' ? 60000 : 21000, () => stop('timeout'))
        publish(line)
      }
    })
    later(session, 60000, () => stop('timeout'))
    return publish('permission')
  }
  return { start, stop: () => stop(), status: () => state }
}

function wireKeyboardLink({ app, ipcMain, win, own, file, spawn, processHost = process }) {
  const owner = win.webContents
  const sessions = createKeyboardLink({ file, spawn, send: state => {
    if (!win.isDestroyed() && !owner.isDestroyed()) owner.send('keyboard-link:state', state)
  } })
  const allowed = e => !win.isDestroyed() && e.sender === owner && e.senderFrame &&
    e.senderFrame === owner.mainFrame && own(e.senderFrame.url)
  ipcMain.handle('keyboard-link:status', e => allowed(e) ? sessions.status() : 'unsupported')
  ipcMain.handle('keyboard-link:start', e => {
    if (!allowed(e) || !win.isVisible() || win.isMinimized() || !win.isFocused()) return 'refused'
    return sessions.start()
  })
  ipcMain.handle('keyboard-link:stop', e => allowed(e) ? sessions.stop() : 'refused')
  const stop = () => sessions.stop()
  owner.on('render-process-gone', stop)
  owner.on('did-start-navigation', (_event, _url, sameDocument, mainFrame) => {
    if (!sameDocument && mainFrame) stop()
  })
  processHost.once('exit', stop)
  app.once('will-quit', stop)
  win.once('closed', () => {
    stop()
    processHost.removeListener('exit', stop)
    app.removeListener('will-quit', stop)
    for (const method of ['status', 'start', 'stop']) ipcMain.removeHandler('keyboard-link:' + method)
  })
}

module.exports = { keyboardLinkPath, createKeyboardLink, wireKeyboardLink }
