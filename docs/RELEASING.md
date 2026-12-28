# Releasing Keylight for desktop

This repository ships the free desktop app. The iPhone, iPad and Android projects are separate. See [the installer guide](INSTALLERS.md) for the developer packaging commands.

## Prepare a candidate

1. Set the version in the package manifest and lockfile. Record the source commit.
2. Run `npm test` and `npm run test:audio`. Run the desktop self-test in a fresh profile. Check the log for failures and for `SELFTEST done`.
3. Check both the source and packaged Windows executable on Windows. The Windows job keeps the verified ZIP as the `keylight-win-x64` artifact. The shared job runs on Linux.
4. Use Xcode Cloud to verify the macOS build. Check the workflow and source commit, the desktop self-test, the keyboard protocol tests and the packaged Airwave fixture. Keep physical keyboard and camera results separate.
5. Keep optional model weights out of the release unless their distribution rights have been confirmed. Direct MIDI lighting works without the optional blocksd diagnostic service.

## Package and verify

- **Mac**. The production download is a Developer ID signed and notarized disk image for Apple silicon. The ordinary `--zip-only` command creates a development build. To assemble the production app without installing or starting it, use `scripts/package.sh --stage-for-signing /absolute/new/folder/Keylight.app`. A signing host needs the Developer ID key and the Apple notarization credentials. Keep them outside the repository. Sign the app, both helpers and all nested code. Notarize and staple the app, place it and an Applications shortcut in the disk image, then sign, notarize and staple the disk image.
- **Mac verification**. In the distribution workflow, verify the disk image checksum, signature, notarization tickets and Gatekeeper assessment. Mount it read-only and use `python3 scripts/verify-bundled-mac.py /path/to/Keylight.app --distribution` to check the packaged files, entitlements and both helpers. Keep public downloads unchanged if verification fails.
- **Windows beta**. Build a 64-bit ZIP with `npm run package:win`. Use `npm run package:installer` for Setup. Inspect the installer with `node scripts/test-installer.js --windows path/to/Setup.exe path/to/payload.zip`. Every payload file must match. This compares the extracted bytes. Test actual installation and removal on a Windows machine before claiming installer coverage. The files are unsigned and SmartScreen may display a warning.

## Publish

Attach the verified Mac DMG, Windows Setup EXE, Windows ZIP and SHA256SUMS.txt to a draft release. Compare the hosted sizes and SHA-256 digests with the local files, then publish. Recheck the latest release, website buttons, support pages and download checksums. Document known hardware limitations in the release notes.
