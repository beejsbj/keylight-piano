// MIDI for the iPhone/iPad app. iOS WebKit has no Web MIDI, so the Swift host (ios/Keylight/MidiBridge.swift, CoreMIDI) speaks
// the same JSON RPC as the Android host: list / open / close / send / clear requests, and ports / data / error events with
// the byte stream already split per port. The adapter (parser, ports, hot-plug, MIDIAccess) is therefore android-midi.js as it is;
// only the transport differs: ios/Keylight/WebViewController.swift defines globalThis.KeylightNative.postMessage over
// webkit.messageHandlers.keylight, and the host answers through globalThis.__keylightNativeReceive.
export { requestMIDIAccess, nativeRequest, onNativeEvent } from './android-midi.js'
