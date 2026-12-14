"""A real Lupa server, the demo program and the React web app on its own address, for browser tests.

    from harness import Stack
    with Stack(server_port=7621, web_port=8082) as s:
        s.sign_in()                 # page is signed in as admin
        s.page.goto(s.web + "#/requests")
        s.check(cond, "what is true")
    sys.exit(s.finish())

The page and the server are on different addresses, so every call is cross-origin (the server is
started with --allow-origin). Everything started here is stopped by its process id on exit.
"""
import json, os, signal, shutil, subprocess, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.environ.get("LUPA_BUILD", "/tmp/ws/real/lupa/build")
JAR = os.environ.get("LUPA_JAR", "/tmp/ws/cors/cors-server.jar")
SOURCES = os.environ.get("LUPA_SOURCES", "/tmp/ws/real/lupa-examples/plain-demo/src")
TOKEN = "admintoken_0123456789"
READER = "readertoken_0123456789"


class Stack:
    def __init__(self, server_port, web_port, demo=True, extra_server_args=(), demo_agent=None):
        self.sp, self.wp, self.demo, self.extra = server_port, web_port, demo, list(extra_server_args)
        self.demo_agent = demo_agent
        self.server = "http://127.0.0.1:%d" % server_port
        self.web = "http://127.0.0.1:%d/" % web_port
        self.pids, self.failures, self.errors = [], [], []
        self.data = tempfile.mkdtemp(prefix="lupa-stack-")

    def _spawn(self, cmd, **kw):
        p = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, **kw)
        self.pids.append(p.pid)
        return p

    def call(self, path, method="GET", body=None, token=TOKEN):
        req = urllib.request.Request(self.server + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                     headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
        with urllib.request.urlopen(req) as a:
            return json.loads(a.read().decode() or "null")

    def __enter__(self):
        agent_key = "test-agent-key-0123456789"
        premain_args = ["--agent-key", agent_key] if self.demo_agent else []
        self._spawn(["java", "-jar", JAR, "--port", str(self.sp), "--data", self.data, "--user", "admin:" + TOKEN,
                     "--user", "reader:%s:*:read" % READER, "--sources", SOURCES,
                     "--allow-origin", "http://127.0.0.1:%d" % self.wp] + premain_args + self.extra)
        if self.demo:
            self.demo_proc = self._spawn(["java"] + (["-javaagent:%s=server=%s,app=demo,key=%s"
                                         % (self.demo_agent, self.server, agent_key)] if self.demo_agent else [])
                                         + ["-cp", BUILD + "/demo", "demo.DemoApp"])
        self._spawn(["npx", "vite", "--host", "127.0.0.1", "--port", str(self.wp), "--strictPort"], cwd=ROOT + "/apps/web",
                    env=dict(os.environ, LUPA_SERVER="http://127.0.0.1:9"))
        time.sleep(6)
        if self.demo and not self.demo_agent:
            found = self.call("/discover")
            mine = [x for x in found["processes"] if x["pid"] == self.demo_proc.pid]
            body = {"pid": self.demo_proc.pid, "app": "demo"}
            if mine and mine[0].get("host"):
                body["host"] = mine[0]["host"]
            self.call("/discover", "POST", body)
            time.sleep(3)
        self.pw = sync_playwright().start()
        chrome_path = os.environ.get("CHROME_PATH", "/usr/bin/google-chrome")
        self.browser = self.pw.chromium.launch(executable_path=chrome_path, args=["--no-sandbox"])
        self.page = self.browser.new_page(viewport={"width": 1440, "height": 900})
        self.page.add_init_script("localStorage.setItem('lupa.server', '%s')" % self.server)
        self.page.on("console", lambda m: self.errors.append(m.text) if m.type == "error" else None)
        self.page.on("pageerror", lambda e: self.errors.append("pageerror " + str(e)))
        return self

    def sign_in(self, token=TOKEN):
        pg = self.page
        pg.goto(self.web)
        try:
            pg.wait_for_selector("text=Use an access token instead", timeout=6000)
        except Exception:
            pg.click("button.menubtn")
            pg.click("text=Sign out")
            pg.wait_for_selector("text=Use an access token instead", timeout=15000)
        for attempt in range(4):
            try:
                pg.click("summary:has-text(\"access token\")", timeout=8000)
                break
            except Exception:
                if attempt == 3:
                    raise
                pg.goto(self.web)
                pg.wait_for_selector("text=Use an access token instead", timeout=15000)
        pg.fill("input[autocomplete=off][type=password]", token)
        pg.click("text=Sign in with the token")
        pg.wait_for_selector("header.top", timeout=10000)

    def check(self, ok, what):
        print(("PASS " if ok else "FAIL ") + what)
        if not ok:
            self.failures.append(what)

    def finish(self):
        self.check(not self.errors, "no console or page errors %s" % self.errors[:3])
        return 1 if self.failures else 0

    def __exit__(self, *exc):
        try:
            self.browser.close(); self.pw.stop()
        except Exception:
            pass
        for pid in self.pids:
            try: os.killpg(pid, signal.SIGTERM)
            except Exception: pass
        shutil.rmtree(self.data, ignore_errors=True)
