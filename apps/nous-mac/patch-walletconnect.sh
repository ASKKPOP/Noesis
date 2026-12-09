#!/bin/bash
# The WalletConnect SDK (reown-swift, pinned in Package.swift) keeps its keys in a keychain that needs an
# Apple entitlement only an app with a provisioning profile has; without it the SDK stops the app
# (OSStatus -34018). Its sign client can be built with other storage, but that builder is not public.
# This makes that one builder public in the fetched copy, so the app can give it in-memory storage
# (WalletConnectLink.swift, D-APP-18). Run before `swift build` / `swift test`; safe to run again.
set -euo pipefail
cd "$(dirname "$0")"
swift package resolve
FILE=.build/checkouts/reown-swift/Sources/WalletConnectSign/Sign/SignClientFactory.swift
[ -f "$FILE" ] || { echo "patch-walletconnect: $FILE is missing" >&2; exit 1; }
chmod u+w "$FILE"
python3 - "$FILE" <<'PY'
import sys
path = sys.argv[1]
text = open(path).read()
old = "\n    static func create(\n        metadata: AppMetadata,\n        logger: ConsoleLogging,"
new = "\n    public static func create(\n        metadata: AppMetadata,\n        logger: ConsoleLogging,"
if new in text:
    sys.exit(0)
if text.count(old) != 1:
    sys.exit("patch-walletconnect: the builder was not found once; the SDK changed, read it again")
open(path, "w").write(text.replace(old, new))
PY
echo "patch-walletconnect: ok"
