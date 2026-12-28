// The page can start and stop Keylight's helpers and receive their sanitised status.
const { contextBridge, ipcRenderer } = require('electron')

const listeners = new Set()
ipcRenderer.on('airwave:message', (_event, message) => { for (const fn of listeners) fn(message) })
const daemonListeners = new Set()
const keyboardListeners = new Set()
ipcRenderer.on('keyboard-link:state', (_event, state) => { for (const fn of keyboardListeners) fn(state) })
ipcRenderer.on('daemon:status', (_event, status) => { for (const fn of daemonListeners) fn(status) })
// how each file of a take ended: { stem, ext, state: 'completed' | 'failed', bytes, reason? } (main.js, take downloads)
const takeListeners = new Set()
ipcRenderer.on('take:file', (_event, info) => { for (const fn of [...takeListeners]) { try { fn(info) } catch (_e) { /* a listener must not stop the others */ } } })
contextBridge.exposeInMainWorld('keylightNative', {
  keyboardLink: {
    status: () => ipcRenderer.invoke('keyboard-link:status'),
    start: () => navigator.userActivation?.isActive ? ipcRenderer.invoke('keyboard-link:start') : Promise.resolve('refused'),
    stop: () => ipcRenderer.invoke('keyboard-link:stop'),
    onState(fn) { keyboardListeners.add(fn); return () => keyboardListeners.delete(fn) }
  },
  // the light daemon the app runs: { state: starting | ready | failed | external | none, port, reason }
  daemon: {
    status: () => ipcRenderer.invoke('daemon:status'),
    retry: () => ipcRenderer.invoke('daemon:retry'),
    onStatus(fn) { daemonListeners.add(fn); return () => daemonListeners.delete(fn) }
  },
  // the "Support my device" step: USB descriptors read by the main process (no serials, no locations)
  deviceUsb: () => ipcRenderer.invoke('device:usb'),
  takes: {
    onFile(fn) { takeListeners.add(fn); return () => takeListeners.delete(fn) }
  },
  airwave: {
    start: () => ipcRenderer.invoke('airwave:start'),
    stop: () => ipcRenderer.invoke('airwave:stop'),
    diagnostics: (options) => ipcRenderer.invoke('airwave:diagnostics', options?.full === true),
    onMessage(fn) { listeners.add(fn); return () => listeners.delete(fn) }
  }
})
