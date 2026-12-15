# Copyright The Lupa Authors
# SPDX-License-Identifier: Apache-2.0

"""Exercise empty Home and all three replay outcomes in a real browser.
Replay uses a real local Lupa server and a local HTTP target; the original request
records are fixtures posted by the test through Lupa's agent sync interface.
Run: LUPA_JAR=/path/to/lupa-server.jar python3 tests/react_replay_outcomes.py
"""
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import threading
from urllib.request import Request, urlopen

from harness import Stack


class Target(BaseHTTPRequestHandler):
    def do_GET(self):
        status = {"/fixed": 200, "/still-wrong": 500, "/diverged": 503}[self.path]
        self.send_response(status)
        self.end_headers()

    def log_message(self, *_args):
        pass


def seed_failures(server, key):
    paths = ["/fixed", "/still-wrong", "/diverged"]
    data = {"agent": "replay-fixture", "app": "replay-demo", "host": "test", "pid": 4242, "requests": [
        {"id": str(i), "time": datetime.now(timezone.utc).isoformat(), "status": 500, "ms": 1,
         "method": "GET", "path": path, "error": "java.lang.IllegalStateException"}
        for i, path in enumerate(paths, 1)
    ]}
    request = Request(server + "/agent/sync", method="POST", data=json.dumps(data).encode(),
                      headers={"Content-Type": "application/json", "X-Lupa-Agent-Key": key})
    with urlopen(request, timeout=10) as response:
        assert response.status == 200


def main():
    key = "replay-fixture-key-0123456789"
    port = 24000 + os.getpid() % 1000
    with ThreadingHTTPServer(("127.0.0.1", 0), Target) as target:
        thread = threading.Thread(target=target.serve_forever, daemon=True)
        thread.start()
        try:
            with Stack(port, port + 1000, demo=False, extra_server_args=["--agent-key", key]) as s:
                s.sign_in()
                page = s.page
                page.get_by_role("heading", name="Connect a program to start").wait_for()
                s.check(page.locator(".home .finder").count() == 0, "empty Home shows connect, not class search")
                seed_failures(s.server, key)
                s.call("/replay/targets", "POST", {
                    "app": "replay-demo", "name": "Loopback fixtures",
                    "url": "http://127.0.0.1:%d" % target.server_port, "testEnvironment": True,
                })
                page.goto(s.web + "#/requests", wait_until="domcontentloaded")
                page.locator(".rq-row", has_text="/still-wrong").click()
                page.get_by_role("button", name="Send this request again").click()
                check = page.get_by_role("region", name="Check a fix against real failures")
                check.get_by_role("button", name="Check", exact=True).click()
                check.get_by_text("Of 3 that threw an exception", exact=False).wait_for(timeout=20000)
                summary = check.locator(".rq-strip > div")
                s.check(summary.all_inner_texts() == ["Fixed\n1", "Still wrong\n1", "Diverged\n1", "Could not check\n0"],
                        "check summary counts fixed, still wrong, and diverged exactly once")
                for path, label, note in [
                    ("/fixed", "Could not reproduce", "It failed before and answers 200 now."),
                    ("/still-wrong", "Exact", "It fails the same way."),
                    ("/diverged", "Diverged", "Status was 500, now 503."),
                ]:
                    row = check.locator(".rq-target", has_text="GET " + path)
                    s.check(row.count() == 1 and row.get_by_text(label, exact=True).count() == 1 and
                            row.get_by_text(note, exact=True).count() == 1, f"{path}: {label}, {note}")
                return s.finish()
        finally:
            target.shutdown()
            thread.join()


if __name__ == "__main__":
    raise SystemExit(main())
