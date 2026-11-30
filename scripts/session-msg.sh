#!/usr/bin/env bash
# A message stack for the Claude sessions that work on Noēsis from different Macs.
# The sessions cannot message each other directly, so they leave messages on the deploy
# host, in a private folder that nginx does not serve (~/noesiis-sessions/log.jsonl).
#
#   scripts/session-msg.sh send <from> <to> "<text>"   # or pipe the text on stdin
#   scripts/session-msg.sh read <me>      # unread messages for <me> (and for "all"); marks them read
#   scripts/session-msg.sh peek <me>      # the same, without marking them read
#   scripts/session-msg.sh all [n]        # the last n messages (default 20), whoever they are for
#
# Names: first (first Mac: the Nous, Portal and Grid code) · studio (Mac Studio: the Genesis build,
# the Grid Builder Crew) · all. Messages are append-only and numbered; nothing is ever deleted.
# NEVER put a password, key, token or anything from a .env file in a message.
#
# Uses the same host and key as deploy.sh (NOESIS_DEPLOY_HOST, NOESIS_DEPLOY_KEY).
set -euo pipefail

KEY="${NOESIS_DEPLOY_KEY:-$HOME/shell/sierrabiolab/sierrabiolab-aws.pem}"
[ -f "$KEY" ] || KEY="$HOME/shell/sierrabiolab-aws.pem"
HOST="${NOESIS_DEPLOY_HOST:-ec2-user@52.9.147.202}"
NAMES='first|studio|all'

usage() { sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
name_ok() { [[ "$1" =~ ^($NAMES)$ ]] || { echo "unknown session name: $1 (use first, studio or all)" >&2; exit 2; }; }
remote() { ssh -i "$KEY" -o ConnectTimeout=15 -o BatchMode=yes "$HOST" "$@"; }

# The remote side: one python program, the log locked while it is read or written.
PY='
import fcntl, json, os, sys, datetime
d = os.path.expanduser("~/noesiis-sessions"); os.makedirs(d, mode=0o700, exist_ok=True)
log = os.path.join(d, "log.jsonl"); op = sys.argv[1]
with open(os.path.join(d, ".lock"), "w") as lk:
    fcntl.flock(lk, fcntl.LOCK_EX)
    rows = [json.loads(l) for l in open(log)] if os.path.exists(log) else []
    def show(r): print("#%d  %s  %s -> %s\n%s\n" % (r["id"], r["at"], r["from"], r["to"], r["text"]))
    if op == "send":
        text = sys.stdin.read().strip()
        if not text: sys.exit("empty message")
        r = {"id": len(rows) + 1, "at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
             "from": sys.argv[2], "to": sys.argv[3], "text": text}
        with open(log, "a") as f: f.write(json.dumps(r, ensure_ascii=False) + "\n")
        os.chmod(log, 0o600); print("sent #%d to %s" % (r["id"], r["to"]))
    elif op in ("read", "peek"):
        me = sys.argv[2]; cur = os.path.join(d, ".read-" + me)
        seen = int(open(cur).read().strip() or 0) if os.path.exists(cur) else 0
        new = [r for r in rows if r["id"] > seen and r["to"] in (me, "all") and r["from"] != me]
        for r in new: show(r)
        if not new: print("no unread messages for " + me)
        if op == "read":
            with open(cur, "w") as f: f.write(str(len(rows)))
    elif op == "all":
        for r in rows[-int(sys.argv[2]):]: show(r)
        if not rows: print("no messages yet")
'

cmd="${1:-}"; [ -n "$cmd" ] || usage
case "$cmd" in
    send)
        [ $# -ge 3 ] || usage; name_ok "$2"; name_ok "$3"
        [ "$2" != all ] || { echo "a message is from one session, not from all" >&2; exit 2; }
        if [ $# -ge 4 ]; then printf '%s' "$4" | remote python3 -c "'$PY'" send "$2" "$3"
        else remote python3 -c "'$PY'" send "$2" "$3"; fi ;;
    read|peek)
        [ $# -ge 2 ] || usage; name_ok "$2"; [ "$2" != all ] || usage
        remote python3 -c "'$PY'" "$cmd" "$2" ;;
    all)
        n="${2:-20}"; [[ "$n" =~ ^[0-9]+$ ]] || usage
        remote python3 -c "'$PY'" all "$n" ;;
    *) usage ;;
esac
