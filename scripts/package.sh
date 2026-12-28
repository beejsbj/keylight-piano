#!/bin/zsh
# Build Keylight.app from the npm Electron bundle, install it as ~/Applications/Keylight.app,
# refresh the Desktop shortcuts and zip it for testers as dist/Keylight-<version>-mac.zip.
#
# The installed app may be running: the new bundle is built in a temp folder and
# swapped in with mv, and the previous one is kept as Keylight.app.old to delete
# once it has quit. Progress is not in the bundle (it lives in
# ~/Library/Application Support/lumi-app), so it carries over.
#   scripts/package.sh             build, zip, install, update the Desktop shortcuts
#   scripts/package.sh --zip-only  build and zip only
#   scripts/package.sh --airwave   separate Airwave tester app and profile, zip only
#   KEYLIGHT_INCLUDE_BLOCKSD=1 scripts/package.sh --zip-only   isolated light service diagnostic
#   scripts/package.sh --stage-for-signing /absolute/path/Keylight.app
#       assemble only, without an ad hoc signature, ZIP, test run or installation
# ELECTRON_APP=/path/to/Electron.app picks the Electron bundle to build from.
set -euo pipefail
ROOT=${0:A:h:h}
ZIP_ONLY=0
AIRWAVE_TEST=0
SIGNING_STAGE=
case ${1:-} in
  --zip-only) ZIP_ONLY=1 ;;
  --airwave) ZIP_ONLY=1; AIRWAVE_TEST=1 ;;
  --stage-for-signing)
    [[ $# == 2 && $2 == /*/Keylight.app && ! -e $2 && ! -L $2 ]] || {
      echo "error: supply a new absolute Keylight.app destination for signing" >&2; exit 2
    }
    [[ ${KEYLIGHT_INCLUDE_COVER_MODELS:-0} == 0 && -z ${KEYLIGHT_ONNX_DIR:-} &&
       -z ${KEYLIGHT_APP_NAME:-} && -z ${KEYLIGHT_BUNDLE_ID:-} ]] || {
      echo "error: production signing requires the standard identity and no optional cover weights" >&2; exit 2
    }
    ZIP_ONLY=1
    SIGNING_STAGE=$2 ;;
  "") ;;
  *) echo "usage: scripts/package.sh [--zip-only|--airwave|--stage-for-signing /path/to/Keylight.app]" >&2; exit 2 ;;
esac
# KEYLIGHT_APP_NAME / KEYLIGHT_BUNDLE_ID name a tester build apart from the normal app
NAME=${KEYLIGHT_APP_NAME:-Keylight}
BUNDLE_ID=${KEYLIGHT_BUNDLE_ID:-app.keylight.desktop}
if (( AIRWAVE_TEST )); then
  NAME='Keylight Airwave Test'
  BUNDLE_ID=app.keylight.desktop.airwave
fi
# A cached diagnostic build must never change an ordinary release.
HAVE_BLOCKSD=0
case ${KEYLIGHT_INCLUDE_BLOCKSD:-0} in
  0) ;;
  1)
    [[ $# == 1 && ${1:-} == --zip-only && -z ${KEYLIGHT_APP_NAME:-} && -z ${KEYLIGHT_BUNDLE_ID:-} ]] || {
      echo "error: the diagnostic light service requires --zip-only and its own identity" >&2; exit 2
    }
    NAME='Keylight Lights Diagnostic'
    BUNDLE_ID=app.keylight.desktop.lightsdiagnostic
    ARCH=$(uname -m)
    BLOCKSD_DIR="$ROOT/native/build/darwin-$ARCH/blocksd"
    [[ -x "$BLOCKSD_DIR/blocksd" ]] && lipo -verify_arch "$ARCH" "$BLOCKSD_DIR/blocksd" || {
      echo "error: build the $ARCH diagnostic service with scripts/build-blocksd.sh first" >&2; exit 1
    }
    HAVE_BLOCKSD=1 ;;
  *) echo "error: KEYLIGHT_INCLUDE_BLOCKSD must be 0 or 1" >&2; exit 2 ;;
esac
APPS="$HOME/Applications"
APP="$APPS/$NAME.app"
VERSION=$(plutil -extract version raw -o - "$ROOT/package.json")

ELECTRON=$("$ROOT/scripts/find-electron.sh")
ELECTRON_VERSION=$(plutil -extract CFBundleShortVersionString raw -o - "$ELECTRON/Contents/Info.plist")
echo "Building $NAME $VERSION from Electron $ELECTRON_VERSION ($ELECTRON)"

STAGE=$(mktemp -d "${TMPDIR:-/tmp}/keylight-build.XXXXXX")
trap 'rm -rf "$STAGE"' EXIT
PKG="$STAGE/$NAME-$VERSION"          # what the zip holds: the app and a README
NEW="$PKG/$NAME.app"
mkdir -p "$PKG"
ditto "$ELECTRON" "$NEW"

# The main executable takes the app's name (process list, crash reports, and
# app.isPackaged). The helper apps in Contents/Frameworks keep their names:
# Electron looks them up as "Electron Helper*.app".
mv "$NEW/Contents/MacOS/Electron" "$NEW/Contents/MacOS/$NAME"
EXES=("$NEW"/Contents/MacOS/*(N:t))
(( ${#EXES} == 1 )) || { echo "error: expected one executable in Contents/MacOS, found: ${EXES[*]}" >&2; exit 1; }
EXE=${EXES[1]}

# App code: main.js, package.json and renderer/ only (no node_modules, samples,
# docs, scripts, .git or dist). The default app goes: Electron loads Resources/app.
RES="$NEW/Contents/Resources"
rm -f "$RES/default_app.asar" "$RES/electron.icns"
mkdir -p "$RES/app"
cp "$ROOT/main.js" "$ROOT/package.json" "$RES/app/"
rsync -a --exclude '.DS_Store' "$ROOT/renderer/" "$RES/app/renderer/"
# Never silently ship the experimental card without its helper on Apple silicon.
# Build it from this checkout, including for a normal Mac ZIP. No fixture or SDK.
HELPER_REL=native/darwin-arm64/keylight-leap-helper
LINK_REL="Helpers/Keylight Link.app"
HAVE_HELPER=0
if lipo -verify_arch arm64 "$NEW/Contents/MacOS/$EXE"; then
  [[ $(uname -m) == arm64 ]] || { echo "error: build the Apple silicon package on an arm64 Mac" >&2; exit 1; }
  "$ROOT/native/build.sh"
  mkdir -p "$RES/native/darwin-arm64"
  cp "$ROOT/native/build/darwin-arm64/keylight-leap-helper" "$RES/$HELPER_REL"
  "$ROOT/native/keyboard-link/build.sh" "$NEW/Contents/$LINK_REL" "$VERSION" "$BUNDLE_ID"
  HAVE_HELPER=1
elif (( AIRWAVE_TEST )) || [[ -n $SIGNING_STAGE ]]; then
  echo "error: the tester and the signed distribution require Apple silicon Electron and both helpers" >&2
  exit 1
fi
if (( AIRWAVE_TEST )); then
  node "$ROOT/scripts/airwave-package.cjs" "$RES/app/package.json"
fi
if (( HAVE_BLOCKSD )); then
  [[ $(lipo -archs "$NEW/Contents/MacOS/$EXE") == "$ARCH" ]] || {
    echo "error: use a matching $ARCH Electron build for the diagnostic" >&2; exit 1
  }
  node "$ROOT/scripts/blocksd-package.cjs" "$RES/app/package.json"
  ditto "$BLOCKSD_DIR" "$RES/blocksd"
  rm -f "$RES/blocksd/.build-stamp"
else
  [[ ! -e "$RES/blocksd" && ! -L "$RES/blocksd" ]] || { echo "error: unexpected bundled light service" >&2; exit 1; }
  echo "note: using direct MIDI lighting without the optional blocksd diagnostic service" >&2
fi
# Piano cover models (tools/music2midi/fetch-and-build-onnx.sh): checked against their manifest, then copied. Without them the
# build still works and keeps Basic Pitch for songs.
node "$ROOT/scripts/cover-models.js" stage "$RES/music2midi-models"
# licence notices travel with the binary
cp "$ROOT/THIRD_PARTY_NOTICES.md" "$ROOT/LICENSE" "$RES/"
cp -R "$ROOT/LICENSES" "$RES/"
for f in LICENSE LICENSES.chromium.html; do
  if [[ -f "${ELECTRON:h}/$f" ]]; then cp "${ELECTRON:h}/$f" "$RES/electron-$f"; else echo "warning: ${ELECTRON:h}/$f not found" >&2; fi
done

ELECTRON_BIN="$ELECTRON/Contents/MacOS/Electron" "$ROOT/scripts/make-icon.sh"
cp "$ROOT/assets/icon.icns" "$RES/$NAME.icns"

PL="$NEW/Contents/Info.plist"
set_string() { plutil -replace "$1" -string "$2" "$PL"; }
set_string NSHumanReadableCopyright "Copyright (C) 2026 scizerss"
set_string CFBundleName "$NAME"
set_string CFBundleDisplayName "$NAME"
set_string CFBundleIdentifier "$BUNDLE_ID"
set_string CFBundleExecutable "$EXE"
set_string CFBundleIconFile "$NAME.icns"
set_string CFBundleVersion "$VERSION"
set_string CFBundleShortVersionString "$VERSION"
set_string LSApplicationCategoryType public.app-category.music
set_string NSCameraUsageDescription "Keylight uses the camera for hand tracking"
set_string NSMicrophoneUsageDescription "Keylight records a song you play or sing so it can write out the notes. Recordings stay on this device."
# Bluetooth access is requested only when the player starts the keyboard helper.
if (( HAVE_HELPER )); then
  set_string NSBluetoothAlwaysUsageDescription "Connect to the PartyKeys keyboard you choose to receive notes and control its lights."
else
  plutil -remove NSBluetoothAlwaysUsageDescription "$PL" 2>/dev/null || true
fi
for key in NSAudioCaptureUsageDescription NSBluetoothPeripheralUsageDescription; do
  plutil -remove "$key" "$PL" 2>/dev/null || true
done
# integrity entry for the removed default_app.asar; LSMinimumSystemVersion stays Electron's
plutil -remove ElectronAsarIntegrity "$PL" 2>/dev/null || true
plutil -lint "$PL" >/dev/null
MIN_MACOS=$(plutil -extract LSMinimumSystemVersion raw -o - "$PL")

# Ad-hoc signature. Leftover extended attributes would fail the strict check.
xattr -cr "$NEW"
# Turn off the fuses that let another process run this signed binary as plain Node
# (ELECTRON_RUN_AS_NODE, NODE_OPTIONS, --inspect): with them on, anything on the Mac
# could borrow the app's camera permission.
node "$ROOT/scripts/flip-fuses.js" "$NEW"
if [[ -n $SIGNING_STAGE ]]; then
  # Production signs every Mach-O with Developer ID. Do not start the app
  # or either helper on the signing host. Only Cloud may verify this build.
  [[ $HAVE_HELPER == 1 && $NAME == Keylight && $BUNDLE_ID == app.keylight.desktop ]] || exit 1
  mv "$NEW" "$SIGNING_STAGE"
  echo "Assembled for Developer ID signing. Cloud verification pending."
  exit 0
fi
if (( HAVE_HELPER )); then
  codesign --force --options runtime --entitlements "$ROOT/scripts/mac-airwave-entitlements.plist" -s - "$RES/$HELPER_REL"
  codesign --verify --strict "$RES/$HELPER_REL"
  codesign --force --options runtime --entitlements "$ROOT/scripts/mac-link-entitlements.plist" -s - "$NEW/Contents/$LINK_REL"
  codesign --verify --strict "$NEW/Contents/$LINK_REL"
fi
# The daemon's own Mach-O files are not in a place codesign --deep walks: sign each one,
# inside-out (libraries and extension modules first, the main executable last), then the app.
if (( HAVE_BLOCKSD )); then
  MACHO=()
  for f in "$RES"/blocksd/**/*(.N); do
    [[ $f == */blocksd && $f == "$RES/blocksd/blocksd" ]] && continue
    file -b "$f" | grep -q 'Mach-O' && MACHO+=("$f")
  done
  for f in "${MACHO[@]}"; do
    if ! out=$(codesign --force -s - "$f" 2>&1); then print -r -- "$out" >&2; exit 1; fi
  done
  if ! out=$(codesign --force -s - "$RES/blocksd/blocksd" 2>&1); then print -r -- "$out" >&2; exit 1; fi
  codesign --verify --strict "$RES/blocksd/blocksd"
  echo "signed the light daemon (${#MACHO} libraries + executable)"
fi
# The Electron frameworks are pre-signed. Sign them before the app so --deep
# cannot replace the helper-specific entitlements on the other nested code.
for framework in "$NEW"/Contents/Frameworks/*(.N) "$NEW"/Contents/Frameworks/*(/N); do
  codesign --force --deep -s - "$framework"
done
if ! out=$(codesign --force -s - "$NEW" 2>&1); then print -r -- "$out" >&2; exit 1; fi
codesign --verify --deep --strict "$NEW"

# Release zip: Keylight-<version>/ with Keylight.app and the install steps from docs/REFERENCE.md.
INSTALL=$(awk '/^## Install$/ { on = 1; next } on && /^## / { exit } on' "$ROOT/docs/REFERENCE.md")
[[ -n $INSTALL ]] || INSTALL=$(<"$ROOT/docs/REFERENCE.md")
if (( AIRWAVE_TEST )); then
  cp "$ROOT/docs/AIRWAVE-TESTER-STEPS.md" "$PKG/README.txt"
elif (( HAVE_BLOCKSD )); then
  print -r -- "$NAME $VERSION. For local diagnostics only. This copy has its own profile.
Direct MIDI lighting is the default. To test the optional service, quit other copies
of Keylight and start this copy with KEYLIGHT_BLOCKSD=1. See docs/INSTALLERS.md." > "$PKG/README.txt"
else
  print -r -- "$NAME $VERSION"$'\n\n'"${INSTALL//"<version>"/$VERSION}" > "$PKG/README.txt"
fi
DIST="$ROOT/dist"
ZIP="$DIST/$NAME-$VERSION-mac.zip"
mkdir -p "$DIST"
[[ ! -d $ZIP ]] || { echo "error: expected a ZIP file at $ZIP" >&2; exit 1; }
# Keep the last working package until the replacement passes every check.
# Staging inside dist makes the final rename atomic even on a separate volume.
ZIP_STAGE=$(mktemp -d "$DIST/.keylight-zip.XXXXXX")
trap 'rm -rf "$STAGE" "$ZIP_STAGE"' EXIT
PENDING="$ZIP_STAGE/package.zip"
# --norsrc: no extended attributes (macOS provenance tags) as ._ files in the zip
ditto -c -k --norsrc --keepParent "$PKG" "$PENDING"
# what testers get must still verify after a round trip through the zip
mkdir "$STAGE/unzipped"
ditto -x -k "$PENDING" "$STAGE/unzipped"
codesign --verify --deep --strict "$STAGE/unzipped/$NAME-$VERSION/$NAME.app"
if (( HAVE_HELPER )); then
  UNPACKED="$STAGE/unzipped/$NAME-$VERSION/$NAME.app/Contents/Resources"
  codesign --verify --strict "$UNPACKED/$HELPER_REL"
  cmp "$RES/$HELPER_REL" "$UNPACKED/$HELPER_REL"
  "$UNPACKED/$HELPER_REL" --abi | node -e 'const abi = JSON.parse(require("node:fs").readFileSync(0)); if (abi.hand !== 1084 || abi.digit !== 184 || abi.bone !== 44 || abi.trackingEvent !== 48 || abi.message !== 20 || abi.deviceInfo !== 60) process.exit(1)'
  echo "verified the packaged Airwave helper after unzip"
  if [[ -n ${LINK_REL:-} ]]; then
    LINK_APP="$STAGE/unzipped/$NAME-$VERSION/$NAME.app/Contents/$LINK_REL"
    codesign --verify --strict "$LINK_APP"
    cmp "$NEW/Contents/$LINK_REL/Contents/MacOS/Keylight Link" "$LINK_APP/Contents/MacOS/Keylight Link"
    "$LINK_APP/Contents/MacOS/Keylight Link" --self-check
  fi
fi
mv -f "$PENDING" "$ZIP"
ARCHS=$(file -b "$NEW/Contents/MacOS/$EXE" | grep -oE 'arm64|x86_64' | sort -u | paste -sd ' ' -)
echo
echo "$NAME $VERSION (Electron $ELECTRON_VERSION, macOS $MIN_MACOS+, $ARCHS), ad-hoc signed$( (( HAVE_BLOCKSD )) && echo ', with the light daemon' )"
echo "  zip        ${ZIP#$ROOT/} ($(du -h "$ZIP" | cut -f1 | tr -d ' '))"
(( ZIP_ONLY )) && exit 0

# Swap the bundle in. A running Keylight keeps running from the renamed old bundle.
mkdir -p "$APPS"
RUNNING=$(pgrep -f "$APP/Contents/MacOS/" || true)
OLD=""
if [[ -e $APP ]]; then
  OLD="$APP.old"
  [[ -e $OLD ]] && OLD="$APP.old-$(date +%Y%m%d-%H%M%S)"
  mv "$APP" "$OLD"
fi
mv "$NEW" "$APP"
LSREGISTER=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
[[ -x $LSREGISTER ]] && "$LSREGISTER" -f "$APP" >/dev/null 2>&1 || true

# Desktop shortcut + terminal fallback launcher
DESK="$HOME/Desktop"
if [[ -L "$DESK/$NAME.app" || ! -e "$DESK/$NAME.app" ]]; then
  ln -sfn "$APP" "$DESK/$NAME.app"
else
  echo "note: $DESK/$NAME.app is not a shortcut, left it alone"
fi
cat > "$DESK/Start $NAME.command" <<CMD
#!/bin/zsh
# Fallback launcher: opens a Terminal window and starts Keylight directly.
echo "Starting Keylight…  (this window stays open while the app runs)"
exec env -u ELECTRON_RUN_AS_NODE "$APP/Contents/MacOS/$EXE"
CMD
chmod +x "$DESK/Start $NAME.command"

echo "  installed  $APP"
echo "  desktop    $NAME.app shortcut, Start $NAME.command"
BACKUPS=("$APP".old*(N))
if (( ${#BACKUPS} )); then
  for b in $BACKUPS; do echo "  old bundle $b"; done
  echo "             nothing needs these: delete them once Keylight has quit"
fi
if [[ -n $RUNNING ]]; then
  echo "  running    Keylight (pid ${RUNNING//$'\n'/, }) is running the previous build: quit it and open Keylight again"
fi
