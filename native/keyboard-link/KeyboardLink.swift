// SPDX-License-Identifier: GPL-3.0-or-later
import CoreBluetooth
import Foundation

private let midiService = CBUUID(string: "03B80E5A-EDE8-4B33-A751-6CE34EC4C700")
private let midiStream = CBUUID(string: "7772E5DB-3868-4112-A1A9-F2669D106BF3")
private var monotonicMS: UInt64 { DispatchTime.now().uptimeNanoseconds / 1_000_000 }

// Each run represents one explicit selection in Keylight. No state is saved.
// Core Bluetooth callbacks, the timers and the port callbacks all run on main.
final class KeyboardLink: NSObject, CBCentralManagerDelegate, CBPeripheralDelegate {
    private enum Phase { case waiting, scanning, opening, discovering, subscribing, ready, closing }
    private var phase = Phase.waiting
    private var radio: CBCentralManager?
    private var nearby: [UUID: CBPeripheral] = [:]
    private var device: CBPeripheral?
    private var stream: CBCharacteristic?
    private var scanWindow: DispatchWorkItem?
    private var deadline: DispatchWorkItem?
    private var stalled: DispatchWorkItem?
    private var decoder = KeyboardNotifications()
    private var writes = LampWriteQueue()
    private var paced: DispatchWorkItem?
    private var acknowledgedWrites = false
    private var awaitingReply = false
    private var pressed: Set<UInt16> = []
    private var sustain: Set<UInt8> = []
    private var finishing: String?

    private func report(_ value: String) {
        // Never log a device name, address, notes or a system error message.
        print(value)
        fflush(stdout)
    }

    func start() {
        guard KLStartMIDI({ [weak self] in self?.checkPorts() }) else { return close("midi-error") }
        guard !KLHasSystemKeyboard() else { return close("native-present") }
        report("permission")
        limit(seconds: 55, reason: "timeout")
        radio = CBCentralManager(delegate: self, queue: .main,
                                 options: [CBCentralManagerOptionShowPowerAlertKey: false])
    }

    private func checkPorts() {
        if phase != .closing && KLHasSystemKeyboard() { close("native-present") }
    }

    private func limit(seconds: Double, reason: String) {
        deadline?.cancel()
        let timer = DispatchWorkItem { [weak self] in self?.close(reason) }
        deadline = timer
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: timer)
    }

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        guard phase != .closing else { return }
        switch central.state {
        case .unauthorized: close("denied")
        case .poweredOff: close("off")
        case .unsupported: close("unsupported")
        case .poweredOn:
            guard phase == .waiting else { return }
            guard !KLHasSystemKeyboard() else { return close("native-present") }
            phase = .scanning
            report("scanning")
            limit(seconds: 14, reason: "not-found")
            // Some keyboards advertise their name, but omit the MIDI UUID
            // until service discovery. Never open a generic MIDI peripheral.
            central.scanForPeripherals(withServices: nil)
        case .unknown, .resetting:
            if phase != .waiting { close("disconnected") }
        @unknown default:
            close("unsupported")
        }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any], rssi RSSI: NSNumber) {
        guard phase == .scanning,
              KeyboardIdentity.accepts(advertised: advertisementData[CBAdvertisementDataLocalNameKey] as? String,
                                       cached: peripheral.name),
              (advertisementData[CBAdvertisementDataIsConnectable] as? NSNumber)?.boolValue != false
        else { return }
        nearby[peripheral.identifier] = peripheral
        guard nearby.count == 1 else { return close("multiple") }
        if scanWindow != nil { return }
        // Give a second matching keyboard time to advertise. Never choose by signal strength.
        deadline?.cancel()
        let window = DispatchWorkItem { [weak self] in self?.openOnlyKeyboard() }
        scanWindow = window
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.2, execute: window)
    }

    private func openOnlyKeyboard() {
        guard phase == .scanning, let radio, let selected = nearby.values.first, nearby.count == 1 else { return }
        radio.stopScan()
        guard !KLHasSystemKeyboard() else { return close("native-present") }
        phase = .opening
        report("connecting")
        device = selected
        selected.delegate = self
        limit(seconds: 15, reason: "timeout")
        radio.connect(selected)
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        guard phase == .opening, peripheral === device else { return }
        phase = .discovering
        peripheral.discoverServices([midiService])
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        if peripheral === device { close("connection-error") }
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        if peripheral === device { close("disconnected") }
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard phase == .discovering, peripheral === device else { return }
        guard error == nil, let services = peripheral.services?.filter({ $0.uuid == midiService }),
              services.count == 1 else { return close("no-midi") }
        peripheral.discoverCharacteristics([midiStream], for: services[0])
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard phase == .discovering, peripheral === device, service.uuid == midiService else { return }
        guard error == nil, let matches = service.characteristics?.filter({ $0.uuid == midiStream }),
              matches.count == 1 else { return close("no-midi") }
        let characteristic = matches[0]
        let properties = characteristic.properties
        guard properties.contains(.notify) || properties.contains(.indicate),
              properties.contains(.writeWithoutResponse) || properties.contains(.write)
        else { return close("no-midi") }
        acknowledgedWrites = !properties.contains(.writeWithoutResponse)
        stream = characteristic
        phase = .subscribing
        peripheral.setNotifyValue(true, for: characteristic)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateNotificationStateFor characteristic: CBCharacteristic,
                    error: Error?) {
        guard peripheral === device, characteristic === stream, phase != .closing else { return }
        guard error == nil, characteristic.isNotifying else { return close("notification-error") }
        guard phase == .subscribing else { return }
        guard !KLHasSystemKeyboard() else { return close("native-present") }
        guard KLPublishMIDI(false, { [weak self] data, length in
            guard length > 0 else { self?.close("write-error"); return }
            self?.enqueue(Array(UnsafeBufferPointer(start: data, count: Int(length))))
        }) else { return close(KLHasSystemKeyboard() ? "native-present" : "midi-error") }
        deadline?.cancel()
        phase = .ready
        checkPorts()
        if phase == .ready { report("connected") }
    }

    func peripheral(_ peripheral: CBPeripheral, didModifyServices invalidatedServices: [CBService]) {
        if peripheral === device && invalidatedServices.contains(where: { $0.uuid == midiService }) {
            close("disconnected")
        }
    }

    private func receive(_ bytes: [UInt8]) -> Bool {
        bytes.withUnsafeBufferPointer { data in
            guard let base = data.baseAddress else { return false }
            return KLReceiveMIDI(base, Int32(data.count))
        }
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard phase == .ready, peripheral === device, characteristic === stream else { return }
        guard error == nil, let packet = characteristic.value else { return close("notification-error") }
        for bytes in decoder.receive(Array(packet), milliseconds: monotonicMS) {
            if bytes[0] == 0xf0 {
                // Expose only PartyKeys discovery and octave replies on the system bus.
                guard bytes.count >= 9, [5, 127].contains(bytes[1]), bytes[2] == 0x30,
                      (bytes[3] == 0x20 && bytes[4] == 0) || (bytes[3] == 0x7e && bytes[4] == 0x7e),
                      [2, 4, 5, 0x18].contains(bytes[7]) else { continue }
            }
            guard receive(bytes) else { return close("midi-error") }
            if bytes.count == 3 {
                let channel = bytes[0] & 15
                let key = UInt16(channel) << 8 | UInt16(bytes[1])
                switch bytes[0] >> 4 {
                case 8: pressed.remove(key)
                case 9:
                    if bytes[2] != 0 { pressed.insert(key) } else { pressed.remove(key) }
                case 11 where bytes[1] == 64:
                    if bytes[2] >= 64 { sustain.insert(channel) } else { sustain.remove(channel) }
                default: break
                }
            }
        }
    }

    private func enqueue(_ bytes: [UInt8]) {
        guard phase == .ready, finishing == nil, let commands = LampMessage.unpack(bytes) else { return }
        for frame in commands {
            guard writes.enqueue(frame) else { return close("write-error") }
        }
        drain()
    }

    private func drain() {
        guard phase == .ready, let device, let stream else { return }
        paced?.cancel()
        paced = nil
        let type: CBCharacteristicWriteType = acknowledgedWrites ? .withResponse : .withoutResponse
        while !writes.isEmpty && !awaitingReply && (acknowledgedWrites || device.canSendWriteWithoutResponse) {
            let now = monotonicMS
            let delay = writes.delay(at: now)
            if delay > 0 {
                let resume = DispatchWorkItem { [weak self] in self?.drain() }
                paced = resume
                DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(Int(delay)), execute: resume)
                break
            }
            guard let packet = writes.take(mtu: device.maximumWriteValueLength(for: type), at: now) else {
                return close("write-error")
            }
            // Count progress only when a packet is actually accepted. Receiving
            // more requests cannot extend the watchdog on a wedged radio.
            stalled?.cancel()
            stalled = nil
            awaitingReply = acknowledgedWrites
            device.writeValue(Data(packet), for: stream, type: type)
        }
        if writes.isEmpty && !awaitingReply {
            stalled?.cancel()
            stalled = nil
            if let reason = finishing {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.06) { self.close(reason) }
            }
        } else if stalled == nil {
            let timer = DispatchWorkItem { [weak self] in self?.close("write-error") }
            stalled = timer
            DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: timer)
        }
    }

    func peripheralIsReady(toSendWriteWithoutResponse peripheral: CBPeripheral) {
        if peripheral === device && !acknowledgedWrites { drain() }
    }

    func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        guard peripheral === device, characteristic === stream, awaitingReply else { return }
        guard error == nil else { return close("write-error") }
        awaitingReply = false
        drain()
    }

    func requestStop() {
        guard phase != .closing, finishing == nil else { return }
        guard phase == .ready else { return close("stopped") }
        finishing = "stopped"
        // Finish a split SysEx before returning the keyboard to its own colours.
        // No release traffic if this connection never selected light mode.
        writes.stop()
        limit(seconds: 0.45, reason: "stopped")
        drain()
    }

    private func close(_ reason: String) {
        guard phase != .closing else { return }
        phase = .closing
        deadline?.cancel()
        scanWindow?.cancel()
        paced?.cancel()
        stalled?.cancel()
        if radio?.isScanning == true { radio?.stopScan() }
        if let device, radio?.state == .poweredOn { radio?.cancelPeripheralConnection(device) }
        for channel in sustain { _ = receive([0xb0 | channel, 64, 0]) }
        for key in pressed { _ = receive([0x80 | UInt8(key >> 8), UInt8(key & 127), 0]) }
        KLStopMIDI()
        report(reason)
        exit(0)
    }
}
