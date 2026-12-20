#!/usr/bin/env bash
# Stamp, ad-hoc sign and package the official Mac build. No publication.
set -euo pipefail
test "$#" -eq 3
version=$1
build=$2
out=$3
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ "$build" =~ ^[1-9][0-9]*$ ]]
test ! -e "$out" && test ! -L "$out"
APP=apps/nous-mac/build/Nous.app
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $version" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $build" "$APP/Contents/Info.plist"
codesign --force --sign - "$APP/Contents/MacOS/noesis-brain"
codesign --force --sign - "$APP"
codesign --verify --strict --deep "$APP"
ditto -c -k --keepParent "$APP" "$out"
