# Keylight privacy policy

Updated 28 December 2026. Applies to Keylight for Android (package `org.keylight.piano`), and to the Keylight desktop apps where noted.

Keylight helps you learn piano. It has no accounts, advertising networks, personalized ads, analytics or tracking code. The optional keyboard offer is an affiliate link. The desktop edition is open source.

## What Keylight does not do

- It does not ask you to create an account or sign in.
- It does not embed an advertising, analytics or crash-reporting SDK.
- It does not sell your personal data.
- It does not upload your songs, recordings, practice progress or settings anywhere.

## Optional keyboard offer

The keyboard picker and Settings show an affiliate link for PartyKeys. The link opens in the browser with a fixed referral code. Keylight adds no name, device ID or practice history. The store may attribute a purchase to the link and pay the developer a commission. The store’s privacy policy applies there.

## Data that stays on your device

Settings, practice progress, imported songs and recordings are saved only in the app's private storage on your device. Android does not back them up to the cloud, and uninstalling Keylight deletes them. The app has no server of its own.

## Permissions and why

- **Bluetooth (Nearby devices) and USB**: used only to find and talk to the MIDI keyboard you choose: receiving the notes you play and, on compatible keyboards, sending light and setup messages. Nothing is sent over the internet. On Android 11 and older, Android requires Location permission for Bluetooth scanning; Keylight does not read your location.
- **Camera (desktop only)**. Finger tracking processes video on your computer when you turn it on. The Android app has no camera permission or camera feature.
- **Microphone (optional)**: used only when you start a recording in Add a song > Record. Keylight does not listen during practice. Recordings are processed on your device and stay there.
- **Files you choose**: when you import a song, recording or score, Keylight reads that file through Android's file picker. It is converted on the device and stays on the device.
- **Internet**: the Android app does not ask for the internet permission at all, so it cannot connect to any server. See the next section.

## Network requests

The Android app runs from local files and has no internet permission. When you tap an external link, such as the project page, your browser opens it. The destination site’s privacy policy applies.

On Mac and Windows, **Find cover art and lyrics online** is off by default. If you turn it on, Keylight can send a song’s title, artist and length to the services below when you import a recording or score. The title and artist can come from the file name. If the file contains lyrics, Keylight skips the lyrics request.

- `itunes.apple.com` (Apple's public search service), for cover art. Apple's privacy policy applies.
- `lrclib.net` (LRCLIB, an open lyrics database), for lyrics. LRCLIB's policy applies.

This happens only when you import a file with the option on. Microphone recordings skip the lookup. The Android app does not make these requests.

## Experimental Airwave tracking on Mac

When you press Connect, Keylight starts a local helper. It uses your installed tracking software to read fingertip positions. Keylight checks whether the ROLI and Ultraleap tracking services are running. It uses the positions for live feedback and saves your calibration with the keyboard's MIDI port IDs on this device. Full settings backups can include those values. Disconnect stops Keylight's helper. The tracking software you installed has its own settings and may keep running.

If the connection keeps failing, Keylight checks the camera driver status and tracking process names on the Mac. It only looks for installed libraries when you export a report. Walk the keys measures how far the finger is from the key you play. Keylight saves an accepted correction as part of your calibration. The walk report shows counts and comparisons by section of the keyboard.

Export test report saves a text file on your computer. It includes the app version, system locations checked for tracking software, driver and service status, frame and hand counts, and calibration and key check results. It excludes video, fingertip coordinates, serial numbers, songs and recordings. Read it before sharing. Keylight does not send it.

## Private support and community

Report a bug prepares a message on this device. The default report includes the app version and platform. You can review it, add optional connection details, copy or save it, or open a draft in your email app. Nothing is sent until you send the message. Emailing support shares your email address and any text or files you choose to include. Support uses these to respond to your request. Discord and GitHub discussions may be public. Avoid posting backups or diagnostic files there.

To connect PartyKeys directly on an Apple silicon Mac, Keylight Link uses Bluetooth and creates local MIDI ports. It runs only when you start the direct connection. Closing Keylight ends that connection.

## Support my device report

Settings has a "Support my device" tool that builds a plain-text report about your keyboard (device names, MIDI capabilities, a short test) to help add support for it. You read it first. Keylight does not send it: it leaves your device only if you copy it, save it, or attach it to a GitHub issue yourself. It contains no serial numbers, file paths, user names, song titles or recordings.

## Children

Keylight is a general-audience music-learning app. It collects no personal information from anyone, including children.

## Changes and contact

If this policy changes, the new version is published here with a new date. For private questions or data requests, email support@keylightpiano.app. The desktop source code is public at https://github.com/scizerss/keylight-piano.
