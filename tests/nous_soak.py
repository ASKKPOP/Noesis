"""Run with python3 tests/nous_soak.py NEW_DIRECTORY. Real time, synthetic data only."""
import contextlib
import json
import os
from pathlib import Path
import plistlib
import secrets
import socket
import sqlite3
import subprocess
import sys
import time
import urllib.request


def complete(elapsed, worst, healthy, recall, skill, integrity):
    """P-SOAK-23. Only a continuous observed day can qualify."""
    return elapsed >= 86400 and 0 < worst <= 120 and healthy and recall and skill and integrity


@contextlib.contextmanager
def service(command, port, env, root):
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("127.0.0.1", port))
    with (root / f"{port}.log").open("ab") as log:
        proc = subprocess.Popen(command, cwd=root, env=env, stdout=log, stderr=log)
        try:
            for _ in range(150):
                if proc.poll() is not None:
                    raise RuntimeError(f"service {port} exited")
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=.25):
                        break
                except OSError:
                    time.sleep(.2)
            else:
                raise TimeoutError(port)
            yield proc
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=30)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()


def run(root):
    app = Path.home() / "Applications/Nous.app/Contents"
    version = plistlib.loads((app / "Info.plist").read_bytes())["CFBundleShortVersionString"]
    if version != "0.2.23":
        raise RuntimeError(version)
    root.mkdir(mode=0o700)
    profile = root / "iris"
    profile.mkdir()
    config = profile / "iris.yaml"
    config.write_text('identity: {name: Iris}\ntelos:\n  long_term: ["Develop reliable orchard counting methods"]\n')
    model = "qwen3:4b"
    host = "127.0.0.1:11591"
    secret = secrets.token_hex(32)
    env = dict(NOUS_NAME="iris", NOUS_CONFIG=str(config), BRAIN_DATA_DIR=str(profile),
               BRAIN_HTTP_PORT="18570", BRAIN_HTTP_SECRET=secret, HOME=str(profile),
               OLLAMA_HOST="http://" + host, LLM_MODEL=model, LLM_PROVIDER="ollama",
               BRAIN_OWN_CLOCK="on", BRAIN_OWN_CLOCK_SECONDS="60")
    marker = "The AZUREPEAR crate contained 73 baskets under a silver label."
    http = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def recall():
        body = json.dumps({"text": "What do you remember about the AZUREPEAR crate?",
                           "history": []}).encode()
        req = urllib.request.Request("http://127.0.0.1:18570/local/chat/stream", data=body,
                                     headers={"X-Brain-Secret": secret, "Content-Type": "application/json"})
        with http.open(req, timeout=30) as response:
            events = [json.loads(line) for line in response if line.strip()]
        answers = [e.get("reply", e.get("text")) for e in events if "reply" in e or e.get("type") == "reply"]
        return answers == ["Memory excerpt (unverified): " + marker] and events[-1]["type"] == "done"

    def snapshot(db):
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='learned_workflows'").fetchone():
            return []
        return db.execute("""
          SELECT s.instructions, l.first_id, l.second_id FROM learned_workflows l
          JOIN skills s ON s.name=l.name JOIN skill_versions v ON v.skill_id=s.id
          JOIN activity_note_receipts a ON a.memory_id=l.first_id
          JOIN activity_note_receipts b ON b.memory_id=l.second_id
          WHERE l.name='notebook_review' AND v.source='experience' AND v.version=1
          AND a.tick<>b.tick AND a.goal_id=b.goal_id AND a.goal_revision=b.goal_revision
          AND a.did=b.did""").fetchall()

    def brain():
        return service([app / "MacOS/noesis-brain"], 18570, env, profile)

    with service(["ollama", "serve"], 11591, dict(os.environ, OLLAMA_HOST=host, OLLAMA_NO_CLOUD="1"), root) as llm:
        with brain() as agent, contextlib.closing(sqlite3.connect(profile / "nous.db", timeout=10)) as db:
            with db:
                db.execute("INSERT INTO memories(memory_type,content,source_did,tick) VALUES('event',?,?,0)",
                           (marker, "did:noesis:nous:iris"))
            db.execute("PRAGMA query_only=ON")
            if not recall():
                raise RuntimeError("baseline recall failed")
            start = last = time.monotonic()
            wall = time.time()
            tick = worst = 0
            advanced = start
            learned = []
            hour = 1
            print(json.dumps(dict(start=wall, version=version, model=model)), flush=True)
            while True:
                time.sleep(45)
                clock = profile / "clock.json"
                current = json.loads(clock.read_text())["tick"] if clock.exists() else 0
                if current > tick:
                    advanced = time.monotonic()
                if current < tick or time.monotonic() - advanced > 300:
                    raise RuntimeError("clock stalled or reversed")
                tick = current
                if agent.poll() is not None or llm.poll() is not None:
                    raise RuntimeError("service stopped")
                if tick >= 2:
                    rows = snapshot(db)
                    if not learned and len(rows) == 1:
                        learned = rows
                    if rows != learned or (tick >= 30 and not learned):
                        raise RuntimeError("skill missing or changed")
                if time.monotonic() - start >= hour * 3600:
                    if not recall() or db.execute("pragma quick_check").fetchall() != [("ok",)]:
                        raise RuntimeError("hourly check failed")
                    hour += 1
                now = time.monotonic()
                elapsed = now - start
                worst = max(worst, now - last)
                last = now
                if worst > 120 or abs(time.time() - wall - elapsed) > 120:
                    raise RuntimeError("monitoring gap or clock drift")
                print(json.dumps(dict(elapsed=elapsed, tick=tick, learned=bool(learned),
                                      worst=worst, hourly=hour-1)), flush=True)
                if elapsed >= 86400 and hour > 24:
                    break
        with brain() as restarted, contextlib.closing(sqlite3.connect(profile / "nous.db")) as db:
            healthy = restarted.poll() is None and llm.poll() is None and tick > 0
            result = complete(elapsed, worst, healthy, recall(), bool(learned) and snapshot(db) == learned,
                              db.execute("pragma integrity_check").fetchall() == [("ok",)])
            if not result:
                raise RuntimeError("final checks failed")
            print(json.dumps(dict(passed=True, elapsed=elapsed, tick=tick, restarted=True)), flush=True)


if __name__ == "__main__":
    run(Path(sys.argv[1]).resolve())
