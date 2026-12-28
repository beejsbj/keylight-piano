#!/bin/bash
# Build the nested macOS helper directly into the app staging directory.
set -euo pipefail
cd "$(dirname "$0")"
bundle=${1:?destination .app required}
version=${2:?release version required}
parent=${3:?parent bundle identifier required}
[[ $bundle = /*/Contents/Helpers/'Keylight Link.app' && ! -e $bundle ]]
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $parent =~ ^[a-zA-Z0-9.-]+$ ]]
[[ $(uname -s) = Darwin && $(uname -m) = arm64 ]]
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
export MACOSX_DEPLOYMENT_TARGET=13.0
target=arm64-apple-macosx13.0
xcrun clang -target "$target" -std=c11 -O2 -Wall -Wextra -Werror -Wno-deprecated-declarations \
  -fblocks -c MIDIPorts.c -o "$temp/midi.o"
xcrun swiftc -target "$target" -swift-version 5 -O -import-objc-header MIDIPorts.h \
  -framework CoreBluetooth -framework CoreMIDI -framework CoreFoundation \
  KeyboardProtocol.swift KeyboardLink.swift main.swift "$temp/midi.o" -o "$temp/Keylight Link"
mkdir -p "$bundle/Contents/MacOS"
cp "$temp/Keylight Link" "$bundle/Contents/MacOS/"
plist="$bundle/Contents/Info.plist"
cp Info.plist "$plist"
plutil -replace CFBundleIdentifier -string "$parent.keyboard-link" "$plist"
plutil -replace CFBundleShortVersionString -string "$version" "$plist"
plutil -replace CFBundleVersion -string "$version" "$plist"
plutil -lint "$plist"
