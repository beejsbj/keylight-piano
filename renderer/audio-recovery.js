// While a call or Siri owns the native session, a MIDI event is not permission
// to take it back. The host clears this guard after a permitted resume or tap.
let blocked = false
export function blockAudioResume(value) { blocked = value }

export function resumeAudioIfAllowed(context) {
  if (blocked || !context || (context.state !== 'suspended' && context.state !== 'interrupted')) return
  // WebKit can reject a resume until the next real user interaction.
  context.resume().catch(() => {})
}
