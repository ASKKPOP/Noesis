#!/bin/sh
# Build the Rust Brain (its core library and the program noesis-brain), then the Mac app, and
# wrap them as build/Nous.app: the program goes in beside the app's own (Contents/MacOS), so the
# Rust engine needs no Python and nothing downloaded (D-V3-42, port piece P1 step 3).
set -eu
cd "$(dirname "$0")"
CARGO="${CARGO:-$HOME/.cargo/bin/cargo}"

(cd ../../brain-rs && "$CARGO" build --release)
swift build -c release

APP=build/Nous.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cp .build/release/NousMac "$APP/Contents/MacOS/Nous"
cp ../../brain-rs/target/release/noesis-brain "$APP/Contents/MacOS/noesis-brain"
cp Info.plist "$APP/Contents/Info.plist"
# "Sign in with Google": the app's native client ID (public, no secret), when given at build time.
if [ -n "${NOUS_GOOGLE_CLIENT_ID:-}" ]; then
  /usr/libexec/PlistBuddy -c "Set :NousGoogleClientID $NOUS_GOOGLE_CLIENT_ID" "$APP/Contents/Info.plist"
fi

# App icon: icon/AppIcon.png (drawn by icon/make_icon.py) at every size macOS asks for
mkdir -p "$APP/Contents/Resources"
SET=build/AppIcon.iconset
rm -rf "$SET"; mkdir -p "$SET"
for n in 16 32 128 256 512; do
  sips -z $n $n icon/AppIcon.png --out "$SET/icon_${n}x${n}.png" >/dev/null
  sips -z $((n * 2)) $((n * 2)) icon/AppIcon.png --out "$SET/icon_${n}x${n}@2x.png" >/dev/null
done
iconutil -c icns "$SET" -o "$APP/Contents/Resources/AppIcon.icns"
rm -rf "$SET"
# Signed with this Mac's "Nous Local Signing" certificate when it is in the keychain (or the identity in
# NOUS_SIGN_IDENTITY), else ad hoc. Either way it runs on this Mac only, not distributable. A certificate
# keeps the app's identity the same across rebuilds, so the Keychain's "Always Allow" for its secrets
# (Anthropic key, Grid password, connector secrets) holds; an ad-hoc app is a new identity on every
# build and asks again. The Brain program first: the app's signature covers it.
SIGN="${NOUS_SIGN_IDENTITY:-}"
if [ -z "$SIGN" ]; then
  if security find-identity -p codesigning 2>/dev/null | grep -q '"Nous Local Signing"'; then
    SIGN="Nous Local Signing"
  else
    SIGN=-
  fi
fi
codesign --force --sign "$SIGN" "$APP/Contents/MacOS/noesis-brain" >/dev/null
codesign --force --sign "$SIGN" "$APP" >/dev/null
codesign --verify --strict "$APP/Contents/MacOS/noesis-brain"
codesign --verify --strict --deep "$APP"
echo "Built $APP"
