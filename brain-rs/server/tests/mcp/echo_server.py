"""A tiny MCP connector for the Rust Brain's tests: Python, standard library only, stdio JSON-RPC.

Tools: echo(text), add(a, b), env(name) — the value of one environment variable, or "(unset)".
Misbehaviour on purpose, by argument: --exit-on-call, --hang-on-call, --garbage-on-call, --huge-on-call,
--slow-start (sleeps 30 s before answering initialize), --error-on-call (isError: true), --exit-at-start.
"""
import json
import os
import sys
import time

MODE = set(sys.argv[1:])
TOOLS = [
    {"name": "echo", "description": "Echo the text back", "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}}}},
    {"name": "add", "description": "Add two numbers", "inputSchema": {"type": "object"}},
    {"name": "env", "description": "Read one environment variable", "inputSchema": {"type": "object"}},
]

if "--exit-at-start" in MODE:
    sys.exit(3)


def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()


for line in sys.stdin:
    try:
        msg = json.loads(line)
    except ValueError:
        continue
    method, mid = msg.get("method"), msg.get("id")
    if method == "initialize":
        if "--slow-start" in MODE:
            time.sleep(30)
        send({"jsonrpc": "2.0", "id": mid, "result": {"protocolVersion": "2025-06-18", "capabilities": {"tools": {}},
              "serverInfo": {"name": "echo", "version": "1"}, "instructions": "Echo tools for tests."}})
    elif method == "tools/list":
        send({"jsonrpc": "2.0", "id": mid, "result": {"tools": TOOLS}})
    elif method == "tools/call":
        if "--exit-on-call" in MODE:
            sys.exit(1)
        if "--hang-on-call" in MODE:
            time.sleep(3600)
        if "--garbage-on-call" in MODE:
            sys.stdout.write("this is not json\n")
            sys.stdout.flush()
            continue
        if "--huge-on-call" in MODE:
            sys.stdout.write("x" * 1_500_000 + "\n")
            sys.stdout.flush()
            continue
        p = msg.get("params", {})
        name, args = p.get("name"), p.get("arguments", {})
        if name == "echo":
            text = str(args.get("text", ""))
        elif name == "add":
            text = str(args.get("a", 0) + args.get("b", 0))
        elif name == "env":
            text = os.environ.get(str(args.get("name", "")), "(unset)")
        else:
            send({"jsonrpc": "2.0", "id": mid, "error": {"code": -32602, "message": "unknown tool"}})
            continue
        send({"jsonrpc": "2.0", "id": mid, "result": {"content": [{"type": "text", "text": text}],
              "isError": "--error-on-call" in MODE}})
    elif mid is not None:
        send({"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "no such method"}})
