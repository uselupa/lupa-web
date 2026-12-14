"""Real-server test of the React web app: keyboard selection, watch start, captured values.
Usage: python3 tests/react_keyboard.py <build-dir-with-lupa-server.jar-and-demo> [sources-dir]"""
import json, os, signal, subprocess, sys, time, shutil, tempfile, urllib.request
from playwright.sync_api import sync_playwright

BUILD = os.path.abspath(sys.argv[1])
JAR = os.environ.get("LUPA_JAR", BUILD + "/lupa-server.jar")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOKEN = "admintoken_0123456789"
SERVER_PORT = 20000 + os.getpid() % 10000
WEB_PORT = SERVER_PORT + 10000
SOURCES = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else BUILD + "/../../lupa-examples/plain-demo/src"
data = tempfile.mkdtemp(prefix="lupa-react-")
pids = []

def spawn(cmd, **kw):
    p = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, **kw)
    pids.append(p.pid)
    return p

def call(path, method="GET", body=None):
    req = urllib.request.Request("http://127.0.0.1:%d%s" % (SERVER_PORT, path), method=method,
                                 data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": "Bearer " + TOKEN, "Content-Type": "application/json"})
    with urllib.request.urlopen(req) as a:
        return json.loads(a.read().decode() or "null")

failures = []
def check(ok, what):
    print(("PASS " if ok else "FAIL ") + what)
    if not ok: failures.append(what)

try:
    spawn(["java", "-jar", JAR, "--port", str(SERVER_PORT), "--data", data, "--user", "admin:" + TOKEN, "--sources", SOURCES, "--allow-origin", "http://127.0.0.1:%d" % WEB_PORT])
    demo = spawn(["java", "-cp", BUILD + "/demo", "demo.DemoApp"])
    env = dict(os.environ, LUPA_SERVER="http://127.0.0.1:9")   # the page is NOT proxied: every call is cross-origin
    spawn(["npx", "vite", "--host", "127.0.0.1", "--port", str(WEB_PORT), "--strictPort"], cwd=ROOT + "/apps/web", env=env)
    time.sleep(6)
    found = call("/discover")
    mine = [x for x in found["processes"] if x["pid"] == demo.pid]
    check(bool(mine), "demo program found by the server")
    call("/discover", "POST", {"pid": demo.pid, "app": "demo", **({"host": mine[0]["host"]} if mine and mine[0].get("host") else {})})
    time.sleep(3)

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = browser.new_page(viewport={"width": 1440, "height": 900})
        pg.add_init_script("localStorage.setItem('lupa.server', 'http://127.0.0.1:%d')" % SERVER_PORT)   # the page and the server are on different addresses
        errors = []
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errors.append("pageerror " + str(e)))
        pg.goto("http://127.0.0.1:%d/" % WEB_PORT)
        pg.wait_for_selector("text=Use an access token instead")
        check(pg.locator("input[aria-label='Lupa server address']").count() == 1, "the sign-in asks for the server address")
        pg.click("summary")
        pg.fill("input[autocomplete=off][type=password]", TOKEN)
        pg.click("text=Sign in with the token")
        pg.wait_for_selector("header.top", timeout=10000)
        try: pg.wait_for_function("document.querySelector('.hostchip') && document.querySelector('.hostchip').innerText.includes('demo')", timeout=15000)
        except Exception: pass
        check(pg.inner_text(".hostchip").strip().startswith("demo") and pg.locator(".hostchip .hdot:not(.off)").count() == 1, "top bar names the running program (" + pg.inner_text(".hostchip").strip() + ")")
        pg.goto("http://127.0.0.1:%d/#/class/demo.OrderService" % WEB_PORT)
        pg.wait_for_selector(".crow", timeout=15000)
        # Tab alone must reach a line of code (board Accessibility-keyboard, section 3)
        reached = None
        pg.evaluate("document.querySelector('.filehead').setAttribute('tabindex','-1'); document.querySelector('.filehead').focus()")
        for count in range(1, 40):
            pg.keyboard.press("Tab")
            if pg.evaluate("document.activeElement.classList.contains('crow')"):
                reached = count; break
        check(reached is not None, "Tab reaches a line of code (after %s presses from the file name)" % reached)
        check(pg.locator(".crow[tabindex='0']").count() == 1 and pg.locator(".crow[tabindex='-1']").count() >= 20, "one line is in the Tab order, the others are reached with the arrows")
        ring = pg.evaluate("(() => { const s = getComputedStyle(document.activeElement); return [s.outlineStyle, s.outlineWidth]; })()")
        check(ring == ["solid", "2px"], "the focused line has the 2px ring: %s" % ring)
        for _ in range(8): pg.keyboard.press("ArrowDown")
        check(pg.evaluate("document.activeElement.dataset.n") == "9", "Down moves the focus from line 1 to line 9: %s" % pg.evaluate("document.activeElement.dataset.n"))
        name = pg.evaluate("document.activeElement.querySelector('.sr').innerText")
        check(name.startswith("Line 9"), "the focused line is named for a screen reader: %r" % name)
        pg.keyboard.press(" ")
        for _ in range(3): pg.keyboard.press("Shift+ArrowDown")
        selected = pg.eval_on_selector_all(".crow.sel", "els => els.map(e => Number(e.dataset.n))")
        check(selected == [9, 10, 11, 12], "lines 9 to 12 selected by keys: %s" % selected)
        check("Lines 9 to 12 are selected." in pg.inner_text(".linectl"), "watch question says Lines 9 to 12 are selected")
        pg.keyboard.press("Enter")
        pg.wait_for_timeout(300)
        check(pg.evaluate("document.activeElement.placeholder").endswith("e.g. x == 0"), "Enter moved focus to the Only when field")
        pg.keyboard.press("Enter")
        pg.wait_for_timeout(1500)
        check(pg.locator(".crow.watched").count() == 4, "4 rows tinted as watched: %d" % pg.locator(".crow.watched").count())
        check("/p" in pg.url.split("class/")[1] and (pg.locator(".watchbar").count() > 0 or pg.locator(".stepper").count() > 0), "the new watch is open (" + pg.url.split("#")[1] + ")")
        try:
            pg.wait_for_selector(".stepper b", timeout=30000)
            text = pg.inner_text(".stepper b")
            check(text.startswith("Run ") and " of " in text, "stepper says '%s'" % text)
            check(pg.locator(".panel.runs").count() == 1 and "Values" in pg.inner_text(".panel.runs") and "A run is one time your code went through this block" in pg.inner_text(".panel.runs"), "runs panel for the block is shown")
            check(pg.locator(".crow.ran").count() > 0, "lines that ran are marked: %d" % pg.locator(".crow.ran").count())
            pg.keyboard.press("Escape")
        except Exception as failure:
            check(False, "a capture arrived and was shown: %s" % str(failure)[:80])
        pg.screenshot(path="/tmp/react-shot.png")
        pg.goto("http://127.0.0.1:%d/#/class/demo.OrderService" % WEB_PORT)
        pg.wait_for_selector(".crow", timeout=15000)
        pg.evaluate("document.querySelector('.crow[tabindex=\"0\"]').focus()")
        for _ in range(16): pg.keyboard.press("ArrowDown")
        pg.keyboard.press("Enter"); pg.wait_for_timeout(300)
        check(pg.evaluate("document.activeElement.placeholder || ''").endswith("e.g. x == 0") and pg.locator(".crow.sel").count() == 1, "Enter on a line selects it and moves focus to the watch bar")
        pg.keyboard.press("Enter")
        pg.wait_for_timeout(1500)
        rows = pg.locator(".rail .wrow")
        check(rows.count() >= 2, "two watches are listed in the rail: %d" % rows.count())
        for i in range(rows.count()):
            rows.nth(i).click(); pg.wait_for_timeout(600)
        pg.wait_for_timeout(1500)
        check(pg.locator(".codebox").count() == 1, "page still shows the code after switching watches")
        check("Your watches" in pg.inner_text(".rail") and "Classes in demo" in pg.inner_text(".rail") and pg.locator(".rail button:text-is('Stop')").count() == 0, "rail has Your watches (no Stop buttons) and Classes in demo")
        check(pg.locator(".rail .treerow.method").count() >= 1 and "watch" in pg.inner_text(".rail .classtree"), "the class tree lists the methods with their watch counts: " + pg.inner_text(".rail .classtree").replace("\n", " | ")[:100])
        check("Got values." in pg.inner_text(".rail .railwatches") or "Waiting for your code to run." in pg.inner_text(".rail .railwatches"), "watch rows say how the watch is doing in words")
        check(pg.locator(".crumbline").count() == 1 and pg.inner_text(".crumbline").replace("\n", "").replace(" ", "").startswith("demo/demo/"), "breadcrumb app / package / file above the name: " + pg.inner_text(".crumbline").replace("\n", " "))
        n0 = pg.locator(".rail .wrow").count()
        pg.click(".watchbar button:has-text('Stop this watch')")
        pg.wait_for_function("document.querySelectorAll('.rail .wrow').length < %d" % n0, timeout=10000)
        check(True, "Stop this watch stops the open watch: the rail has one watch less")
        check(pg.locator(".badge").count() >= 1, "source note over the code: " + (pg.inner_text(".badge").strip()[:60] if pg.locator(".badge").count() else ""))
        check(not errors, "no console or page errors %s" % errors[:3])
        browser.close()
finally:
    for pid in pids:
        try: os.killpg(pid, signal.SIGTERM)
        except Exception: pass
    shutil.rmtree(data, ignore_errors=True)
sys.exit(1 if failures else 0)
