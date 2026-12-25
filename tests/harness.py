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
import json, os, re, signal, shutil, subprocess, tempfile, time, urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUILD = os.environ.get("LUPA_BUILD", "/tmp/ws/real/lupa/build")
JAR = os.environ.get("LUPA_JAR", "/tmp/ws/cors/cors-server.jar")
SOURCES = os.environ.get("LUPA_SOURCES", "/tmp/ws/real/lupa-examples/plain-demo/src")
TOKEN = "admintoken_0123456789"
READER = "readertoken_0123456789"


class Stack:
    _made = 0

    def __init__(self, server_port, web_port, demo=True, extra_server_args=(), password_account=False):
        # LUPA_TEST_SERVER and LUPA_TEST_WEB give the first ports; each stack of one run takes the next pair.
        if "LUPA_TEST_SERVER" in os.environ and "LUPA_TEST_WEB" in os.environ:
            server_port = int(os.environ["LUPA_TEST_SERVER"]) + Stack._made
            web_port = int(os.environ["LUPA_TEST_WEB"]) + Stack._made
            Stack._made += 1
        self.sp, self.wp, self.demo, self.extra = server_port, web_port, demo, list(extra_server_args)
        self.password_account = password_account
        self.server = "http://127.0.0.1:%d" % server_port
        self.web = "http://127.0.0.1:%d/" % web_port
        self.pids, self.failures, self.errors = [], [], []
        self.browser = self.pw = None
        self.data = tempfile.mkdtemp(prefix="lupa-stack-")

    def _spawn(self, cmd, **kw):
        kw.setdefault("stdout", subprocess.DEVNULL)
        p = subprocess.Popen(cmd, stderr=subprocess.DEVNULL, start_new_session=True, **kw)
        self.pids.append(p.pid)
        return p

    def call(self, path, method="GET", body=None, token=TOKEN):
        req = urllib.request.Request(self.server + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                     headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
        with urllib.request.urlopen(req) as a:
            return json.loads(a.read().decode() or "null")

    def __enter__(self):
        try:
            return self._start()
        except BaseException:
            self.__exit__()
            raise

    def _start(self):
        # Capture the setup line only when a test needs a pre-existing password account.
        # Keep it in the disposable data directory and never print the setup code.
        startup_path = os.path.join(self.data, "server-startup.log")
        with open(startup_path if self.password_account else os.devnull, "w") as startup:
            self._spawn(["java", "-jar", JAR, "--port", str(self.sp), "--data", self.data, "--user", "admin:" + TOKEN,
                         "--user", "reader:%s:*:read" % READER, "--sources", SOURCES,
                         "--allow-origin", "http://127.0.0.1:%d" % self.wp] + self.extra, stdout=startup)
        if self.demo:
            self.demo_proc = self._spawn(["java", "-cp", BUILD + "/demo", "demo.DemoApp"])
        self._spawn(["npx", "vite", "--bypass-lock", "--host", "127.0.0.1", "--port", str(self.wp), "--strictPort"], cwd=ROOT + "/apps/web",
                    env=dict(os.environ, LUPA_SERVER="http://127.0.0.1:9"))
        time.sleep(6)
        if self.password_account:
            with open(startup_path) as startup:
                setup = re.search(r"with this setup code: (\S+)", startup.read())
            os.remove(startup_path)
            if setup is None:
                raise RuntimeError("The disposable server did not print a first-account setup code.")
            self.call("/session", "POST", {
                "name": "browser-test", "password": "browser-test-password", "setupCode": setup.group(1),
            })
        if self.demo:
            found = self.call("/discover")
            mine = [x for x in found["processes"] if x["pid"] == self.demo_proc.pid]
            body = {"pid": self.demo_proc.pid, "app": "demo"}
            if mine and mine[0].get("host"):
                body["host"] = mine[0]["host"]
            self.call("/discover", "POST", body)
            time.sleep(3)
        self.pw = sync_playwright().start()
        self.browser = self.pw.chromium.launch(executable_path=os.environ.get("LUPA_CHROME") or shutil.which("google-chrome"), args=["--no-sandbox"])
        self.page = self.browser.new_page(viewport={"width": 1440, "height": 900})
        self.page.add_init_script("localStorage.setItem('lupa.server', '%s')" % self.server)
        self.page.on("console", lambda m: self.errors.append(m.text + " " + (m.location or {}).get("url", "")) if m.type == "error" else None)
        self.page.on("pageerror", lambda e: self.errors.append("pageerror " + str(e)))
        return self

    def sign_in(self, token=TOKEN):
        pg = self.page
        # Unload React before clearing the saved session. A hash-only navigation
        # can leave an older App instance (and its pending /me request) running.
        reset = self.web + "__lupa_test_reset__"
        pg.route(reset, lambda route: route.fulfill(content_type="text/html", body="<!doctype html>"))
        try:
            pg.goto(reset)
            pg.evaluate("sessionStorage.clear()")
        finally:
            pg.unroute(reset)
        pg.goto(self.web)
        pg.get_by_text("Use an access token instead", exact=True).wait_for(timeout=15000)
        pg.locator("details.sitoken:not([open]) summary").click()
        pg.get_by_label("Access token", exact=True).fill(token)
        pg.get_by_role("button", name="Sign in with the token", exact=True).click()
        pg.wait_for_selector("header.top", timeout=10000)

    def check(self, ok, what):
        print(("PASS " if ok else "FAIL ") + what)
        if not ok:
            self.failures.append(what)

    def finish(self):
        self.check(not self.errors, "no console or page errors %s" % self.errors[:3])
        return 1 if self.failures else 0

    def __exit__(self, *exc):
        for cleanup in (self.browser and self.browser.close, self.pw and self.pw.stop):
            if cleanup:
                try: cleanup()
                except Exception: pass
        for pid in self.pids:
            try: os.killpg(pid, signal.SIGTERM)
            except Exception: pass
        shutil.rmtree(self.data, ignore_errors=True)
