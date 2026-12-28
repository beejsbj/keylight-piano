// SPDX-License-Identifier: GPL-3.0-or-later
import Foundation

var checks = 0
func test(_ value: Bool, line: Int = #line) {
    if !value { fatalError("Keyboard Link protocol failed at line \(line)") }
    checks += 1
}

for n in ["PartyKeys", "Party Key", "PARTYKEYS_36", "PartyKeys36-9AFB", "PartyKeys MIDI", "partykeys 36 ble 123456"] {
    test(KeyboardIdentity.matches(n))
}
for n in ["", "PartyKeys speaker", "PartyStudio", "Party Keys AUDIO", "SAM5704", "PopuPiano", "LUMI",
          "MIDI", "PartyKeys clone", "not PartyKeys", "PartyKeys 64", "PartyKeys\nBluetooth"] {
    test(!KeyboardIdentity.matches(n))
}
test(KeyboardIdentity.accepts(advertised: "PartyKeys", cached: nil))
test(!KeyboardIdentity.accepts(advertised: "Speaker", cached: "PartyKeys"))
test(KeyboardIdentity.accepts(advertised: nil, cached: "PartyKeys BLE"))

func frame(_ body: [UInt8], _ kind: UInt8 = 5, _ channel: UInt8 = 127, _ address: UInt8 = 127) -> [UInt8] {
    [0xf0, kind, 0x30, channel, address, 0x20, 0] + body + [0xf7]
}
let query = frame([1])
let off = frame([0x15, 1, 0, 0, 0, 0, 0, 0, 36] + Array(0...35))

do {
    var q = LampWriteQueue()
    test(!q.enqueue([]))
    for _ in 0..<LampWriteQueue.capacity { test(q.enqueue(off)) }
    test(!q.enqueue(off))
    for i in 0..<LampWriteQueue.capacity {
        let t = UInt64(i + 1) * 8
        let expected = LampMessage.packets(off, mtu: 20, milliseconds: t)
        for part in expected { test(q.take(mtu: 20, at: t) == part) }
        test(q.take(mtu: 20, at: t + 7) == nil)
    }
    test(q.isEmpty)
    let mode = frame([0x0f, 1])
    test(q.enqueue(mode))
    test(q.enqueue(off))
    test(q.enqueue(query))
    test(q.take(mtu: 20, at: 8000) != nil)
    test(q.delay(at: 8002) == 6)
    let parts = LampMessage.packets(off, mtu: 20, milliseconds: 8008)
    test(q.take(mtu: 20, at: 8008) == parts[0])
    q.stop()
    for part in parts.dropFirst() { test(q.take(mtu: 20, at: 8009) == part) }
    test(q.take(mtu: 20, at: 8016) == LampMessage.packets(frame([0x0f, 0]), mtu: 20, milliseconds: 8016)[0])
    test(q.isEmpty)
    test(q.enqueue(mode))
    q.stop()
    test(q.isEmpty)
}
let good: [[UInt8]] = [
    query, frame([3, 1], 5, 0), frame([3, 15], 5, 0),
    frame([0xf, 1]), frame([0xf, 0]), frame([0xf, 5], 127), frame([0xf, 0], 127),
    frame([0x71, 0]), frame([0x71, 3, 48, 0, 52, 1, 76, 8], 5, 1, 63),
    frame([0x15, 1, 1, 127, 0, 0, 0, 0, 1, 35]), off,
    frame([0x15, 2, 1, 1, 0, 5, 0, 0, 1, 0, 0, 2, 0, 8, 1, 0, 2, 7, 9], 5, 2, 64)
]
for f in good {
    test(LampMessage.allowed(f))
    test(LampMessage.unpack(f + f) == [f, f])
    for i in f.indices {
        test(!LampMessage.allowed(Array(f.prefix(i))))
        var changed = f
        changed[i] = 0xff
        test(!LampMessage.allowed(changed))
    }
    for length in [6, 8, 10, 11, 12, 16, 20, 21, 22, 23, 48, 49, 50, 51, 52, 53, 64, 252, 512] {
        for t: UInt64 in [0, 127, 128, 8191, 8192, 65536, UInt64.max] {
            var rx = KeyboardNotifications()
            let packets = LampMessage.packets(f, mtu: length, milliseconds: t)
            test(!packets.isEmpty && packets.allSatisfy { $0.count <= length })
            test(packets.allSatisfy { $0[0] == 128 | UInt8((t >> 7) & 63) })
            test(packets.dropFirst().allSatisfy { $0[1] < 128 })
            test(packets[0][1] == 128 | UInt8(t & 127))
            test(packets.flatMap { rx.receive($0, milliseconds: t) } == [f])
        }
    }
}
let notes: [UInt8] = [0x90, 60, 127]
for bad in [
    [], notes, [0xb0, 64, 127], [0xf0, 5, 3, 0xf7],
    frame([1, 0]), frame([1], 127), frame([1], 5, 0), frame([3, 0], 5, 0),
    frame([3, 16], 5, 0), frame([3, 1]), frame([0xf, 2]), frame([0xf, 5]),
    frame([0xf, 1, 2]), frame([0xf, 5], 127, 0), frame([0x71, 1, 60, 10]),
    frame([0x71, 0, 0]), frame([0x71, 1], 5, 1, 2),
    frame([0x15, 0]), frame([0x15, 1, 0, 0, 0, 0, 0, 0, 0]),
    frame([0x15, 1, 0, 0, 0, 0, 0, 0, 1, 36]),
    frame([0x15, 1, 0, 0, 2, 0, 0, 0, 1, 0]),
    frame([0x15, 1, 0, 0, 0, 0, 0, 0, 2, 1, 1]),
    frame([0x15, 1, 1, 0, 0, 0, 0, 0, 1, 1, 2]),
    frame([0x15, 1, 1, 0, 0, 0, 0, 0, 1, 2], 5, 17, 0),
    frame([0x15, 1, 1, 0, 0, 0, 0, 0, 1, 2], 5, 1, 112),
    query + notes, notes + query, Array(repeating: query, count: 36).flatMap({ $0 })
] as [[UInt8]] {
    test(!LampMessage.allowed(bad))
    test(LampMessage.unpack(bad) == nil)
    test(LampMessage.packets(bad, mtu: 20, milliseconds: 0).isEmpty)
}
for id: UInt8 in 0...127 where ![1, 3, 15, 21, 113].contains(id) {
    test(!LampMessage.allowed(frame([id, 1])))
}
var rx = KeyboardNotifications()
func readPacket(_ bytes: [UInt8], at: UInt64 = 10) -> [[UInt8]] {
    rx.receive([0x80] + bytes, milliseconds: at)
}
test(readPacket([0x80] + notes) == [notes])
test(readPacket([0xff, 0x90, 60, 1, 61, 2, 0x81, 62, 3]) == [[144,60,1],[144,61,2],[144,62,3]])
test(readPacket([0x80, 63, 3]).isEmpty) // running status is packet-local
test(readPacket([128, 0xc3, 5, 6, 0x81, 0xd0, 127, 0x82, 0xb0, 64, 0]) == [[195,5],[195,6],[208,127],[176,64,0]])
test(readPacket([128, 144, 60, 1, 129, 248, 130, 61, 2, 131, 242, 0, 0, 132, 62, 0]) == [[144,60,1],[144,61,2],[144,62,0]])
test(readPacket([128, 144, 60, 1, 129, 248, 61, 2]) == [[144,60,1]])
test(readPacket([128, 144, 60]).isEmpty)
test(readPacket([128, 144, 60, 255]).isEmpty)
test(readPacket([144, 60, 127]).isEmpty)
test(readPacket([128, 240, 1, 2, 129, 248, 3]).isEmpty)
test(readPacket([4, 130, 247, 131, 128, 60, 0]) == [[240,1,2,3,4,247],[128,60,0]])
test(readPacket([128, 240, 2, 4], at: 29).isEmpty)
test(readPacket([3, 128, 247], at: 600).isEmpty)
test(readPacket([128, 240] + Array(repeating: 2, count: 257)).isEmpty)
test(readPacket([128] + notes) == [notes])
test(readPacket([128, 240, 3]).isEmpty)
test(readPacket([128] + notes) == [notes])

var seed: UInt64 = 3517
func next() -> UInt8 {
    seed = seed &* 6364136223846793005 &+ 1
    return UInt8(seed >> 56)
}
for i in 0..<20000 {
    var bytes = (0..<Int(next())).map { _ in next() }
    if i % 2 == 0 { bytes = [0x80, 0x80] + bytes }
    let result = rx.receive(bytes, milliseconds: UInt64(i))
    test(result.allSatisfy { (2...256).contains($0.count) })
    if let frames = LampMessage.unpack(bytes) {
        test(frames.flatMap { $0 } == bytes && frames.allSatisfy(LampMessage.allowed))
    }
}
print("Keyboard Link: \(checks) protocol and boundary checks passed")
