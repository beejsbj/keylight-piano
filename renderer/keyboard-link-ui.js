// Mac desktop only. The operating system's MIDI ports always take priority.
// The helper starts exclusively from a button in the selected keyboard's UI.
const searching = new Set(['permission', 'scanning', 'connecting'])
const messages = {
  idle: 'Direct Bluetooth is experimental. Keep the keyboard close to your Mac.',
  permission: 'If your Mac asks, allow Bluetooth access.',
  scanning: 'Looking for your keyboard. Keep it switched on and nearby.',
  connecting: 'Connecting to the keyboard and its lights…',
  connected: 'Connected over Bluetooth.',
  stopping: 'Disconnecting…',
  off: 'Bluetooth is off. Turn it on in Control Centre, then try again.',
  denied: 'In System Settings, open Privacy & Security, then Bluetooth. Allow Keylight or Keylight Link.',
  unsupported: 'Bluetooth is unavailable. Try a USB cable.',
  'not-found': 'No keyboard found. Hold its power button for 3 seconds. Disconnect it from other devices, then try again.',
  multiple: 'More than one keyboard is nearby. Switch off the others, then try again.',
  timeout: 'The keyboard did not respond. Switch it off and on, then try again.',
  'native-present': 'Your Mac already has a MIDI connection. Select the keyboard under Connected to.',
  'connection-error': 'The keyboard did not connect. Disconnect it from other devices, then try again.',
  'notification-error': 'The keyboard could not send notes. Turn it off and on, then try again.',
  'no-midi': 'The keyboard did not offer Bluetooth MIDI. Try a USB cable.',
  'midi-error': 'Your Mac could not open the MIDI ports. Quit other piano apps and try again.',
  'write-error': 'The keyboard stopped accepting lights. Reconnect it or use USB.',
  disconnected: 'Bluetooth disconnected. Check the keyboard’s power and move it closer.',
  'start-error': 'Keylight could not start Bluetooth. Reopen the app or use USB.',
  refused: 'Bring Keylight to the front, then try again.'
}

export function keyboardLinkView({ state, selected, online, playing }) {
  const active = searching.has(state) || state === 'connected' || state === 'stopping'
  if (!selected || !state || (!active && online) || state === 'absent') return null
  const message = state === 'connected' && !playing
    ? 'Bluetooth connected. If notes do not appear, select the keyboard in the MIDI list.'
    : messages[state] || messages['start-error']
  const button = state === 'connected' ? 'Disconnect Bluetooth' : state === 'stopping' ? 'Disconnecting…'
    : searching.has(state) ? 'Cancel search' : state === 'idle' ? 'Connect over Bluetooth' : 'Try Bluetooth again'
  return { message, button, active, busy: state === 'stopping' }
}

export function mountKeyboardLink({ api, getPorts, selected, inSetup, canListen, document }) {
  if (!api) return null
  let state = null
  let updates = 0
  let fromSetup = false
  let request = 0
  const update = (node, text) => { if (node.textContent !== text) node.textContent = text }

  function model() {
    const { online, playing } = getPorts()
    return keyboardLinkView({ state, selected: selected() && canListen(), online, playing })
  }
  function change(next) {
    ++updates
    state = next
    render()
  }
  async function invoke(action) {
    const ticket = ++request
    const revision = updates
    try {
      const result = await api[action]()
      if (ticket === request && updates === revision) change(result)
    } catch {
      if (ticket === request && updates === revision) change(action === 'status' ? 'absent' : 'start-error')
    }
  }
  function stop() {
    if (!searching.has(state) && state !== 'connected') return
    change('stopping')
    void invoke('stop')
  }

  function insert(anchor, id, setup) {
    const row = document.createElement('div')
    row.className = 'keyboard-link hidden' + (setup ? '' : ' setting-row')
    row.id = id
    row.dataset.kw = 'keyboard bluetooth midi'
    const status = document.createElement('span')
    status.id = id + 'Status'
    status.setAttribute('role', 'status')
    const button = document.createElement('button')
    button.className = 'mini-btn'
    button.type = 'button'
    button.setAttribute('aria-describedby', status.id)
    button.onclick = event => {
      const view = model()
      if (!event.isTrusted || !view || view.busy || document.hidden || !document.hasFocus()) return
      if (view.active) { stop(); return }
      if (setup && !inSetup()) return
      fromSetup = setup
      change('permission')
      void invoke('start')
    }
    row.append(status, button)
    document.getElementById(anchor).after(row)
    return { row, status, button, setup }
  }
  const rows = [insert('obDevices', 'obKeyboardLink', true), insert('kbChoiceRow', 'kbKeyboardLink', false)]
  function render() {
    if (!selected() || (fromSetup && !inSetup() && searching.has(state))) stop()
    const view = model()
    for (const { row, status, button, setup } of rows) {
      const show = !!view && (!setup || inSetup())
      const hadFocus = document.activeElement === button
      row.classList.toggle('hidden', !show)
      if (!show) {
        if (hadFocus) document.getElementById(setup ? 'obStepTitle' : 'kbChoose')?.focus({ preventScroll: true })
        continue
      }
      update(status, view.message)
      update(button, view.button)
      button.setAttribute('aria-disabled', String(view.busy))
    }
  }
  api.onState(value => change(value))
  // No helper is present on other platforms or in an unpackaged checkout.
  void invoke('status')
  return { render, leaveSetup: () => { if (fromSetup && searching.has(state)) stop() } }
}
