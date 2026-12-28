// SPDX-License-Identifier: GPL-3.0-or-later
// The MIDI Association's BLE-MIDI 1.0 specification, sections 5–9.
// This module has no Apple framework dependencies. Exercise it with tests/run.sh.
import Foundation

enum KeyboardIdentity {
    // Bluetooth audio, PopuPiano and the PartyStudio relay are different products.
    // Check the advertised name before falling back to an OS-cached name.
    static func matches(_ name: String?) -> Bool {
        guard let name, name.utf8.count <= 64 else { return false }
        let value = name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let pattern = #"^party[ _-]?keys?(?:[ _-]?36)?(?:[ _-](?:midi|ble|bluetooth|[a-f0-9]{4,8})){0,2}$"#
        return value.range(of: pattern, options: .regularExpression) != nil
    }

    static func accepts(advertised: String?, cached: String?) -> Bool {
        if let advertised, !advertised.isEmpty { return matches(advertised) }
        return matches(cached)
    }
}

// A virtual MIDI destination is writable by other applications. Accept only
// complete, bounded messages in the exact formats used by the light controller.
enum LampMessage {
    static let maxBytes = 64

    static func allowed(_ b: [UInt8]) -> Bool {
        guard (9...maxBytes).contains(b.count), b[0] == 0xf0, b.last == 0xf7,
              b[2] == 0x30, b[5] == 0x20, b[6] == 0,
              b.dropFirst().dropLast().allSatisfy({ $0 < 128 }) else { return false }
        let broadcast = b[3] == 127 && b[4] == 127
        if b[7] == 0x0f {
            guard b.count == 10, broadcast else { return false }
            return (b[1] == 5 && (b[8] == 0 || b[8] == 1)) ||
                   (b[1] == 127 && (b[8] == 0 || b[8] == 5))
        }
        guard b[1] == 5 else { return false }
        if b[7] == 1 { return broadcast && b.count == 9 }
        if b[7] == 3 {
            return b.count == 10 && b[3] == 0 && b[4] == 127 && (1...15).contains(b[8])
        }
        guard broadcast || ((1...15).contains(b[3]) && b[4] <= 0x6f) else { return false }
        let groups = Int(b[8])
        switch b[7] {
        case 0x71:
            guard groups <= 3, b.count == 10 + 2 * groups else { return false }
            // These are MIDI notes. Transposing the keyboard can shift them
            // outside the C3–B5 range. The four palette slots are fixed.
            return (0..<groups).allSatisfy { [0, 1, 5, 8].contains(b[10 + $0 * 2]) }
        case 0x15:
            guard groups >= 1, groups <= (b.count - 10) / 8 else { return false }
            var cursor = 9
            var used: UInt64 = 0
            for _ in 0..<groups {
                guard cursor + 7 < b.count - 1, b[cursor] < 2, b[cursor + 2] < 2,
                      b[cursor + 4] < 2 else { return false }
                let count = Int(b[cursor + 6])
                cursor += 7
                guard (1...36).contains(count), cursor + count <= b.count - 1 else { return false }
                for key in b[cursor..<(cursor + count)] {
                    guard key < 36 else { return false }
                    let bit = UInt64(1) << key
                    guard used & bit == 0 else { return false }
                    used |= bit
                }
                cursor += count
            }
            return cursor == b.count - 1
        default:
            return false
        }
    }

    // Core MIDI can coalesce multiple short messages into one packet. Validate
    // the whole packet before queuing any of it. Never forward a partial command.
    static func unpack(_ packet: [UInt8]) -> [[UInt8]]? {
        guard !packet.isEmpty, packet.count <= 256 else { return nil }
        var frames: [[UInt8]] = []
        var start = 0
        for i in packet.indices where packet[i] == 0xf7 {
            let frame = Array(packet[start...i])
            guard allowed(frame) else { return nil }
            frames.append(frame)
            start = i + 1
        }
        return start == packet.count ? frames : nil
    }

    // Only the start and end statuses have timestamps. The first byte after
    // a continuation header is data. Keep data with the end even at a boundary.
    static func packets(_ frame: [UInt8], mtu: Int, milliseconds: UInt64) -> [[UInt8]] {
        guard mtu >= 6, allowed(frame) else { return [] }
        let head = UInt8(0x80 | ((milliseconds >> 7) & 63))
        let stamp = UInt8(0x80 | (milliseconds & 127))
        var prefix: [UInt8] = [head, stamp, 0xf0]
        var body = frame.dropFirst().dropLast()
        var parts: [[UInt8]] = []
        while prefix.count + body.count + 2 > mtu {
            let n = min(mtu - prefix.count, body.count - 1)
            parts.append(prefix + body.prefix(n))
            body = body.dropFirst(n)
            prefix = [head]
        }
        parts.append(prefix + body + [stamp, 0xf7])
        return parts
    }
}

struct KeyboardNotifications {
    // SysEx is the only MIDI message allowed to continue in another BLE packet.
    private var exclusive: [UInt8] = []
    private var lastFragment: UInt64 = 0

    mutating func receive(_ data: [UInt8], milliseconds: UInt64) -> [[UInt8]] {
        guard (2...512).contains(data.count), data[0] & 0xc0 == 0x80 else {
            exclusive.removeAll()
            return []
        }
        if milliseconds &- lastFragment > 500 { exclusive.removeAll() }
        var messages: [[UInt8]] = []
        var channel: UInt8?
        var mustStamp = true
        var i = 1
        while i < data.count {
            if !exclusive.isEmpty && data[i] < 128 {
                guard exclusive.count < 255 else { exclusive.removeAll(); break }
                exclusive.append(data[i])
                i += 1
                continue
            }
            let stamped = data[i] >= 128
            if stamped {
                i += 1
                guard i < data.count else { exclusive.removeAll(); break }
            } else if mustStamp { break }

            let status: UInt8
            if data[i] >= 128 {
                status = data[i]
                i += 1
            } else if let channel, exclusive.isEmpty {
                status = channel
            } else { exclusive.removeAll(); break }

            if status >= 0xf8 {
                // Ignore timing clock and active sensing. Do not lose a pending
                // keyboard report or invalidate running status in this packet.
                mustStamp = true
                continue
            }
            if status == 0xf7 {
                if !exclusive.isEmpty { messages.append(exclusive + [status]) }
                exclusive.removeAll()
                mustStamp = true
                continue
            }
            // A fresh stamped status after packet loss abandons a broken report.
            exclusive.removeAll()
            if status == 0xf0 {
                exclusive = [status]
                mustStamp = true
                continue
            }
            let length: Int
            if status < 0xf0 {
                channel = status
                length = (status & 0xe0) == 0xc0 ? 1 : 2
                mustStamp = false
            } else {
                switch status {
                case 0xf1, 0xf3: length = 1
                case 0xf2: length = 2
                case 0xf6: length = 0
                default: return messages
                }
                mustStamp = true
            }
            guard i + length <= data.count, data[i..<(i + length)].allSatisfy({ $0 < 128 }) else { break }
            if status < 0xf0 { messages.append([status] + data[i..<(i + length)]) }
            i += length
        }
        lastFragment = milliseconds
        return messages
    }
}


// Lighting updates are deltas. Dropping an arbitrary frame can leave a lamp on.
// Queue whole frames so shutdown can discard stale work without cutting a SysEx
// in half. At the renderer's 8 ms cadence, 512 frames cover a 3 s radio stall.
struct LampWriteQueue {
    static let capacity = 512
    static let interval: UInt64 = 8
    private var waiting: ArraySlice<[UInt8]> = []
    private var partial: ArraySlice<[UInt8]> = []
    private var nextStart: UInt64 = 0
    private var giveBack: [UInt8]?
    var isEmpty: Bool { waiting.isEmpty && partial.isEmpty }

    mutating func enqueue(_ frame: [UInt8]) -> Bool {
        guard waiting.count < Self.capacity, LampMessage.allowed(frame) else { return false }
        waiting.append(frame)
        return true
    }

    func delay(at now: UInt64) -> UInt64 {
        guard partial.isEmpty, !waiting.isEmpty, now < nextStart else { return 0 }
        return nextStart - now
    }

    mutating func take(mtu: Int, at now: UInt64) -> [UInt8]? {
        if partial.isEmpty {
            guard now >= nextStart, mtu >= 6, let frame = waiting.popFirst() else { return nil }
            // Do not retain an ever-growing prefix during continuous use.
            if waiting.startIndex > Self.capacity { waiting = Array(waiting)[...] }
            partial = LampMessage.packets(frame, mtu: mtu, milliseconds: now)[...]
            nextStart = now + Self.interval
            if frame[7] == 0x0f {
                var off = frame
                off[8] = 0
                giveBack = frame[8] == 0 ? nil : off
            }
        }
        return partial.popFirst()
    }

    mutating func stop() {
        waiting = []
        if let off = giveBack { waiting.append(off) }
    }
}
