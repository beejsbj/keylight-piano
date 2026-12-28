// The player and lessons prefer landscape on a compact phone. The native host
// keeps rotation available and leaves resizable displays in their current pose.
// app.js calls enterPlayer() / leavePlayer() from showScreenNow; both are harmless no-ops on every other platform.
import { IS_IOS } from './platform.js'

let locked = false
function send(mode) {
  // loaded on demand: the bridge module installs the native receiver, which no other platform should have
  return import('./ios-midi.js').then((m) => m.nativeRequest('orientation', { mode })).catch(() => {})
}
export function enterPlayer() {
  if (!IS_IOS || locked) return
  locked = true
  send('landscape')
}
export function leavePlayer() {
  if (!IS_IOS || !locked) return
  locked = false
  send('free')
}
