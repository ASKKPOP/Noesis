#!/bin/sh
# Build the Rust Brain core, then the Mac app, and wrap it as build/Nous.app.
set -eu
cd "$(dirname "$0")"
CARGO="${CARGO:-$HOME/.cargo/bin/cargo}"

(cd ../../brain-rs && "$CARGO" build --release)
swift build -c release

APP=build/Nous.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
cp .build/release/NousMac "$APP/Contents/MacOS/Nous"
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
codesign --force --sign - "$APP" >/dev/null   # ad-hoc: runs on this Mac only, not distributable
echo "Built $APP"
