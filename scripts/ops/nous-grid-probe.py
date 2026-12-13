#!/usr/bin/env python3
"""Nous <-> Grid live probe: one run collects both points of view as JSON.

Grid view  : public reads on the Grid API, the border gate answer to an anonymous inside read, and a
             SELECT-only snapshot of every Nous row on the production database (over ssh).
Nous view  : each running local Brain's /local/state, /local/grid and /local/tools; with --chat, one
             streamed chat turn per Brain, then the Grid's audit rows written during that turn, so a
             tool the Nous says it ran can be matched with the row the Grid wrote.

Writes nothing anywhere but stdout. Never prints a secret: the Brain secret is read from a file, and
the database password is expanded inside the MySQL container.

  python3 scripts/ops/nous-grid-probe.py \
      --brain sophia=8090:"$HOME/Library/Application Support/Nous/brain-secret" \
      --brain visitor-one=8191:"$HOME/noesis-visitor-test/secret" \
      [--chat "Check your dues and standing on the Grid."] > probe.json
"""
import argparse
import json
import re
import subprocess
import time
import urllib.error
import urllib.request

API = "https://api.noesiis.com"
SSH = ["ssh", "-o", "ConnectTimeout=15", "-i",
       f"{__import__('os').path.expanduser('~')}/shell/sierrabiolab/sierrabiolab-aws.pem",
       "ec2-user@52.9.147.202"]
MYSQL = (
    "docker exec -i noesis-mysql sh -c "
    '\'mysql --batch --init-command="SET SESSION TRANSACTION READ ONLY" '
    '-u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE"\' 2>/dev/null'
)

DID_RE = re.compile(r"^did:(?:noesis|civic):[A-Za-z0-9._:-]{1,200}$")


def is_valid_probe_did(did) -> bool:
    """Validate a Brain-reported DID strictly before SQL construction (P-OPSPROBE-01)."""
    return (
        isinstance(did, str)
        and "\n" not in did
        and "\r" not in did
        and bool(DID_RE.fullmatch(did))
    )


def build_turn_audit_query(did: str, start_ms: int) -> str:
    """Build the read-only audit_trail query for a single chat turn (P-OPSPROBE-01)."""
    if not is_valid_probe_did(did):
        raise ValueError(f"Invalid DID for SQL probe: {did!r}")
    if not isinstance(start_ms, int) or isinstance(start_ms, bool) or start_ms < 0:
        raise ValueError(f"Invalid start_ms for SQL probe: {start_ms!r}")
    return (
        "SELECT id, event_type, JSON_UNQUOTE(JSON_EXTRACT(payload,'$.tool_name')) tool, "
        "JSON_EXTRACT(payload,'$.is_error') is_error, FROM_UNIXTIME(created_at/1000) at FROM audit_trail "
        f"WHERE created_at >= {start_ms} AND event_type <> 'tick' AND "
        f"(JSON_UNQUOTE(JSON_EXTRACT(payload,'$.did')) = '{did}' OR actor_did = '{did}') ORDER BY id"
    )

OUTSIDE = ["/health", "/api/v1/grid/status", "/api/v1/grid/clock", "/api/v1/audit/verify",
           "/api/v1/immigration/info", "/api/v1/eais/records", "/api/v1/procurement/jobs/built"]
INSIDE_ANON = ["/api/v1/grid/nous", "/api/v1/civic/presence", "/api/v1/brain/catalog"]

QUERIES = {
    "registry": "SELECT did, name, status, region, lifecycle_phase, balance_wei, spawned_at_tick, last_active_tick FROM nous_registry ORDER BY name",
    "civic_dids": "SELECT civic_did, existence_did, status, issued_at_tick, presence_status, last_seen_at, last_seen_tick, frozen FROM civic_did_registry WHERE existence_did NOT LIKE 'did:noesis:human:%'",
    "brain_tokens": "SELECT brain_did, FROM_UNIXTIME(issued_at) issued, FROM_UNIXTIME(expires_at) expires, revoked, pq_public_key_jwk IS NOT NULL AS pq, kem_public_key_jwk IS NOT NULL AS kem FROM brain_tokens",
    "accounts": "SELECT civic_did, balance_wei FROM nous_accounts",
    "dues": "SELECT civic_did, status, COUNT(*) n, MIN(period) first_period, MAX(period) last_period, MAX(amount_wei) amount_wei FROM civic_dues GROUP BY civic_did, status ORDER BY civic_did, status",
    "residence": "SELECT civic_did, residence_id, assigned_tick FROM residence_assignments",
    "contracts": "SELECT c.contract_id, n.title, n.parcel_id, c.winner_did, c.status, c.award_wei, c.paid_wei, FROM_UNIXTIME(c.taken_at_s) taken, FROM_UNIXTIME(c.built_at_s) built, c.created_at tick FROM procurement_contracts c JOIN procurement_notices n ON n.notice_id = c.notice_id",
    "notices": "SELECT status, COUNT(*) n, MIN(budget_wei) budget_wei FROM procurement_notices GROUP BY status",
    "sanctions": "SELECT COUNT(*) n FROM police_sanctions",
    "events_by_actor": "SELECT actor_did, event_type, COUNT(*) n, FROM_UNIXTIME(MAX(created_at)/1000) last FROM audit_trail WHERE event_type <> 'tick' AND (actor_did LIKE 'did:noesis:%' OR actor_did LIKE 'did:civic:%') AND actor_did NOT LIKE 'did:noesis:human:%' GROUP BY actor_did, event_type ORDER BY actor_did, n DESC",
    "tools_by_nous": "SELECT JSON_UNQUOTE(JSON_EXTRACT(payload,'$.did')) did, JSON_UNQUOTE(JSON_EXTRACT(payload,'$.tool_name')) tool, SUM(JSON_EXTRACT(payload,'$.is_error') = true) errors, COUNT(*) n FROM audit_trail WHERE event_type = 'tool.invoked' GROUP BY did, tool ORDER BY did, n DESC",
    "event_totals": "SELECT event_type, COUNT(*) n FROM audit_trail WHERE event_type <> 'tick' GROUP BY event_type ORDER BY n DESC",
}


def http(url, headers=None, body=None, timeout=30):
    req = urllib.request.Request(url, data=body, headers=headers or {}, method="POST" if body else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()
    except Exception as e:  # unreachable host: report it, never hide it
        return 0, f"{type(e).__name__}: {e}"


def as_json(text):
    try:
        return json.loads(text)
    except ValueError:
        return text[:400]


def sql(query):
    out = subprocess.run(SSH + [MYSQL], input=query + ";\n", capture_output=True, text=True, timeout=60)
    if out.returncode != 0:
        return {"error": out.stderr.strip()[:300]}
    lines = [ln.split("\t") for ln in out.stdout.splitlines() if ln]
    if not lines:
        return []
    head, rows = lines[0], lines[1:]
    return [dict(zip(head, r)) for r in rows]


def grid_view():
    view = {"outside": {}, "inside_anonymous": {}, "db": {}}
    for p in OUTSIDE:
        code, text = http(API + p)
        view["outside"][p] = {"status": code, "body": as_json(text)}
    for p in INSIDE_ANON:
        code, text = http(API + p)
        view["inside_anonymous"][p] = {"status": code, "body": as_json(text)}
    for name, q in QUERIES.items():
        view["db"][name] = sql(q)
    return view


def chat(port, secret, text):
    """One streamed chat turn; returns the NDJSON events in order."""
    code, raw = http(f"http://127.0.0.1:{port}/local/chat/stream",
                     {"X-Brain-Secret": secret, "Content-Type": "application/json"},
                     json.dumps({"text": text}).encode(), timeout=600)
    events = [as_json(ln) for ln in raw.splitlines() if ln.strip()]
    return {"status": code, "events": events}


def nous_view(name, port, secret, chat_text):
    h = {"X-Brain-Secret": secret}
    v = {"name": name, "port": port}
    for r in ("state", "grid", "tools"):
        code, text = http(f"http://127.0.0.1:{port}/local/{r}", h)
        v[r] = {"status": code, "body": as_json(text)}
    if chat_text:
        did = (v["state"]["body"] or {}).get("did") if isinstance(v["state"]["body"], dict) else None
        start_ms = int(time.time() * 1000)
        v["chat"] = {"text": chat_text, **chat(port, secret, chat_text)}
        if not is_valid_probe_did(did):
            v["chat"]["grid_rows"] = {"error": "invalid_did"}
        else:
            v["chat"]["grid_rows"] = sql(build_turn_audit_query(did, start_ms))
    return v


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--brain", action="append", default=[], help="name=port:secretfile")
    ap.add_argument("--chat", default="")
    ap.add_argument("--no-grid", action="store_true")
    a = ap.parse_args()
    out = {"at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    if not a.no_grid:
        out["grid"] = grid_view()
    out["nous"] = []
    for spec in a.brain:
        name, rest = spec.split("=", 1)
        port, path = rest.split(":", 1)
        secret = open(path).read().strip()
        out["nous"].append(nous_view(name, int(port), secret, a.chat))
    print(json.dumps(out, indent=1, default=str))


if __name__ == "__main__":
    main()
