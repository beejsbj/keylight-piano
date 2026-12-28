# Testing Airwave on Mac

The tester targets Apple silicon (M1 or later) on macOS 13 or newer,
matching [ROLI's Airwave requirements](https://roli.com/us/product/airwave-create).

Start with the [calibration steps](AIRWAVE-TESTER-STEPS.md). A tester on a 49-key
ROLI Piano reported that Test 2 connected through the bundled helper and ROLI
LeapC 7.8.0. Their report recorded 74,139 frames, all ten fingertips, a recent
sample of 92 fps and no connection losses or library errors. Only 12 of 75
right-index checks matched. Two measurements at C5 were about 16 and 17 mm
towards higher keys, with smaller errors at C3 and C7. This confirms a working
connection on that setup. Full-row alignment, absolute distances, reliable startup
after a reboot, simultaneous use with other apps and other runtime versions still
need hardware checks.

## Compare the same notes

Measure C3 and C7 on the tester's keyboard, then check C3, C4, C5, C6 and C7
three times. Export the two-key report first. Add the suggested middle key
(C5 on this range), lift and press it again. Repeat the checks, including keys
between the anchors. A match at C5 alone is expected after fitting that point.
It cannot tell us whether the correction helps the rest of the keyboard.
The offset shown under Key check is an estimate along the sensor's key row.
Write down both the sign and size separately if you want to compare runs.

**Right index matched** is the only success state. **Missed** can still show
the name received from MIDI. **Unclear** covers stale or incomplete tracking
and other ambiguous observations. Each counts towards the total. The report
breaks the checks down by outcome, reason and physical third of the keyboard.
Reset checks starts a new sample. Changing the calibration or changing keyboards
also clears check counts. Use 2 keys retains the two original anchors.

## Check the whole keyboard

Choose **Walk the keys** if only part of the keyboard lines up. It needs at
least 20 white keys from the lower anchor to the upper one. Keep the same
hand, depth and lift as during calibration. For C3 to C7, follow 29 white
key prompts. Keylight measures the finger after it settles. It sets aside
six white keys, estimates a smooth correction, then asks for twelve new
presses on white and black keys across the row. It checks where the finger
was when the key sounded, as during playing.

Keylight compares those presses with the existing calibration and the two
endpoints alone. At least ten positions must line up within 0.4 white key
widths. It also checks for lost matches, worse sections and a clear overall
improvement. The session keeps the old settings when the evidence is weak.
Choose **Undo walk** to remove a saved correction. **Restore walk** is
available on the same setup until the session ends or you calibrate again.
Recheck after moving the keyboard or sensor. The exercise tests lateral
position. It leaves the stricter finger identification rules in place.

## Read the status

| What Keylight reports | What to check |
| --- | --- |
| No tracking helper in this build | Use the Apple silicon version of Keylight 1.4 or newer. The old 1.0.0 app lacks the executable. |
| Tracking software not found | Install Airwave Control in Applications with ROLI Connect. |
| Library could not load | The helper could not verify the path and permissions, or macOS could not load it. Reinstall the vendor app. Keep the permission checks intact. |
| Tracking service did not respond | Check the service matching the loaded library. Opening Control alone may leave the service stopped. |
| Service running, no tracking device reported | Check USB and the driver. If libtrack_server is running, it may own the sensor even if it reports no devices. |
| Device found, no tracking data yet | The service sent a device event. Check whether tracking is enabled. |
| Receiving frames, no hands visible | There are fresh frames but no usable tips. Move one hand into view. |
| Receiving fingertips | Verify each hand separately, then calibrate and check keys in Settings. |
| Streaming stopped | The last frame is over two seconds old. Check the connection and reconnect. |

ROLI documents different driver controls for [macOS 26, 15 and older systems](https://support.roli.com/en/support/solutions/articles/36000583848-activating-the-camera-driver-for-airwave-mac-os-).
On macOS 26 the setting is under ROLI Airwave Control Extensions. macOS 15
uses Driver Extensions and UltraleapUVCDriver. Older versions use Privacy &
Security. The vendor driver and a separate Ultraleap service are different things.

## Local checks and privacy

On Connect, the app checks for com.roli.airwave.service and libtrack_server.
If macOS shows a process inside Airwave Control's bundled service, Keylight
counts it as ROLI's service even when the file name is different. Only the two
service states cross the bridge. If macOS only shows a short name such as
`(com.roli.airwave)`, the full ROLI service name is unconfirmed. The short
`(libtrack_server)` still identifies the separate tracking process. Live
tracking takes priority. A failed check gives no evidence that a service
stopped. After restarting macOS, check the vendor's driver and background
permissions in [Login Items & Extensions](https://support.apple.com/guide/mac-help/change-login-items-extensions-settings-mtusr003/mac).
Check again refreshes the service hints by restarting only Keylight's helper.
It does not stop or start third-party services. If the problem persists,
record the service states and the steps needed to recover.

If a connection still fails, Keylight checks the driver and tracking processes
once for that failure. It can suggest enabling the driver or resolving a
service conflict. It never changes your Mac's background services.

Export test report checks the known ROLI bundle before the wider, bounded
search of installed apps. It lists relevant driver extensions,
matching process names, system install folders and library names. It includes
the current route, device class, message-size check, count of frames with hands,
distinct fingertip count, calibration counters, lift direction, right index check
totals and MIDI port availability. Export excludes account paths, coordinates,
video, key pitches, device IDs, serials and songs. No automatic transfer occurs.
The two anchors, optional third measurement and keyboard's MIDI port IDs remain in Keylight
settings and may be included in the user's own full settings backups. Keylight
uses the saved measurement only when the port IDs and key count match. If the
system gives a reconnected piano a new port ID, calibrate again. Earlier saves
without an identified keyboard also need a new calibration.

During the lift, keep the same finger above the second key. Keylight requires
four steady readings at least 25 mm above the press and within 35 mm of
that position in the sensor's X/Z plane. Either direction of Y can mean up.
This keeps a slide along a tilted keyboard from registering as a lift. If a
connected helper returns five polling errors in succession, Keylight closes
its connection and retries. A successful frame breaks the error sequence.

The optional middle step requires a lift of at least 25 mm in the measured
direction between two presses on the named white key. The readings must agree
within 8 mm along the row and 15 mm in height. A failed or cancelled measurement
keeps the previous calibration. Retrying the middle key always uses the
original endpoints.

## Building the private test ZIP

On an Apple silicon Mac with the project Electron installed and Xcode command line
tools, run the following from the project root.

    npm run package:airwave

This builds a separate Keylight Airwave Test.app and creates a zip in dist.
It checks the helper signature and ABI after extracting the archive. It leaves
the source manifest, the installed app and the Desktop alone. The regular Apple
silicon Mac packaging path also builds the helper. No Windows helper or mobile
tracking source is shipped. The helper loads the installed LeapC dynamically.
No ROLI or Ultraleap library or test implementation belongs in the archive.

1. Explicit local library overrides come first for controlled tests.
2. The helper tries the service framework inside ROLI Airwave Control, including
   its normal aliases, numeric releases and single-letter framework versions.
   The full path reported was
   `/Applications/ROLI Airwave Control.app/Contents/Helpers/com.roli.airwave.service.app/Contents/Frameworks/LeapC.framework/Versions/7.8.0/LeapC`.
   Aliases must resolve inside that framework. A separate service can appear
   connected while returning zero cameras, so ROLI takes priority.
3. Existing Ultraleap app and system library locations remain fallbacks.
   Ordinary discovery verifies ownership and permissions before loading a
   canonical path. The app never asks for an arbitrary path through renderer IPC.

The native client follows the [LeapC connection and polling pattern](https://docs.ultraleap.com/api-reference/tracking-api/leapc-guide/using-leapc.html).
The 64-bit declarations were compared with [Ultraleap's published Unity binding](https://github.com/ultraleap/UnityPlugin/blob/08ea531c78d70364ae13d3a02467bbcb6404d582/Packages/Tracking/Core/Runtime/Plugins/LeapCSharp/LeapC.cs).
The five fingertip offsets from the start of a hand are 268, 452, 636, 820 and
1004 bytes. The build checks each one. The tester's ROLI binary and reader
were unavailable for direct comparison.
The legacy browser transport uses the [LeapJS-compatible bridge](https://github.com/ultraleap/UltraleapTrackingWebSocket)
on loopback. That bridge requires its own setup and is unnecessary for the app.

## Repeatable checks

    node scripts/test-airwave.js
    node scripts/test-airwave-walk.js
    node scripts/test-leap.js
    node scripts/test-airwave-native.js
    node scripts/test-pair-midi.js
    node scripts/qa-airwave-ui.js /path/to/empty-screenshot-folder

The first five run under npm test. The last command needs Electron, Node 22
or later, and the test library built by `sh native/build.sh --fixture`.
It drives an isolated desktop app with synthetic MIDI.

The geometry check covers 24, 48, 49, 61, 76 and 88 keys. For each key,
it simulates a centred press and shifts of 4 mm towards both lower and higher
notes. It repeats these checks with reversed X, inverted Y and both orders
of calibration. This verifies the sign and scale for a known input. The
tester still needs to check low, middle, high and black keys on a real piano.

The paired MIDI check exercises a busy input and lighting output. While
Retry is visible, connect or remove an unrelated accessory. The picker
should update without offering either keyboard link for gesture control.
An input that opens late should play even if the lights are still unavailable.

On 64-bit Linux with a C compiler, leave QA_APP unset. The test copies the app
into a temporary folder, starts a headless display and creates a test system
with both a ROLI 7.8.0 framework and a competing Ultraleap library. It checks
which one the helper finds without an override. The test helper never goes
into the installed app. Mac ACL, loader and signing checks still need macOS.

On macOS, set QA_APP to the executable inside the extracted app to check
the packaged helper. On a clean Xcode Cloud worker, the
manual Keylight Mac Tests workflow also sets KEYLIGHT_QA_EXPECT_AIRWAVE_BUILD=1
to check the version in the exported report. The test drives visible controls,
including the welcome screen, Settings and the Songs search. It uses a fresh
profile and an ephemeral debugging port for each scenario. The missing-software
case on Mac needs a host without a real tracking runtime. A passing fixture checks data layout,
two-hand parsing, mirrored projection, timing, advisory feedback and report
export. It cannot certify hardware support or real-world distances.
