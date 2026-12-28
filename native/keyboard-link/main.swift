// SPDX-License-Identifier: GPL-3.0-or-later
import Foundation

let arguments = CommandLine.arguments
if arguments.count == 2 && arguments[1] == "--self-check" {
    // Load the shipped executable, codec and Core MIDI without prompting for Bluetooth.
    let query: [UInt8] = [240, 5, 48, 127, 127, 32, 0, 1, 247]
    var rx = KeyboardNotifications()
    guard LampMessage.packets(query, mtu: 8, milliseconds: 127)
            .flatMap({ rx.receive($0, milliseconds: 127) }) == [query],
          !LampMessage.allowed([144, 60, 127]), KeyboardIdentity.matches("PartyKeys BLE"),
          KLStartMIDI({}), KLPublishMIDI(true, { _, _ in }) else {
        KLStopMIDI()
        exit(1)
    }
    KLStopMIDI()
    print("Keyboard Link protocol and virtual ports OK")
    exit(0)
}
guard arguments.count == 3, arguments[1] == "--parent",
      let owner = Int32(arguments[2]), owner > 1, owner == getppid() else { exit(64) }
let link = KeyboardLink()
signal(SIGPIPE, SIG_IGN)
signal(SIGTERM, SIG_IGN)
let termination = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
termination.setEventHandler { link.requestStop() }
termination.resume()
let watchdog = DispatchSource.makeTimerSource(queue: .main)
watchdog.schedule(deadline: .now() + 1, repeating: 1)
watchdog.setEventHandler { if getppid() != owner { link.requestStop() } }
watchdog.resume()
link.start()
RunLoop.main.run()
