"""Real-browser test of the round-3 fixes: block runs never below the truth (D1), Select all counts only rows with a box (D2),
the question before stopping more than one watch (D3), Requests on the last 24 hours with the key line (D4), the Server address
block on the sign-in screen (D5), and the package header and the Packages line.

    LUPA_JAR=/tmp/ws/srvweb/lupa/build/lupa-server.jar LUPA_TEST_SERVER=7860 LUPA_TEST_WEB=8860 python3 tests/react_fix3.py
"""
import datetime, json, os, re, sys, time, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Stack

SHOTS = os.environ.get("LUPA_SHOTS", "")
KEY = "fix3-agent-key-0123456789"


def shot(pg, name):
    if SHOTS:
        pg.screenshot(path=os.path.join(SHOTS, name))


def watch(s, body):
    body.update({"app": "demo", "expr": [], "ttl": 900})
    return s.call("/probes", "POST", body)["id"]


def wait_done(s, ids, seconds=90):
    end = time.time() + seconds
    while time.time() < end:
        by = {p["id"]: p for p in s.call("/probes")}
        if all(by[i].get("ended") or by[i]["status"] == "EXPIRED" for i in ids):
            return by
        time.sleep(1)
    return {p["id"]: p for p in s.call("/probes")}


def row_text(pg, label):
    for t in pg.locator(".rt-row").all_inner_texts():
        if label in t:
            return t.replace("\n", " | ")
    return ""


def sync(s, requests):
    body = {"agent": "fix3-agent-1", "app": "demo", "host": "test-host", "pid": 4343, "requests": requests}
    req = urllib.request.Request(s.server + "/agent/sync", method="POST", data=json.dumps(body).encode(), headers={"X-Lupa-Agent-Key": KEY, "Content-Type": "application/json"})
    urllib.request.urlopen(req).read()


def traffic(n=40):
    now = datetime.datetime.now(datetime.timezone.utc)
    return [dict(id="g%03d" % i, time=(now - datetime.timedelta(seconds=i + 1)).strftime("%Y-%m-%dT%H:%M:%S.000Z"), method="GET", path="/orders/%d" % i, query="", status=200, ms=12 + i, headers={"host": "shop"}) for i in range(n)]


with Stack(server_port=7860, web_port=8860, extra_server_args=["--agent-key", KEY]) as s:
    s.sign_in()
    sync(s, traffic())
    pg = s.page
    block = watch(s, {"kind": "line", "class": "demo.OrderService", "line": 10, "endLine": 16, "maxHits": 60})
    ended = [watch(s, {"kind": "line", "class": "demo.OrderService", "line": 9 + i % 3, "maxHits": 2}) for i in range(3)]
    by = wait_done(s, [block] + ended)
    hits = by[block]["hits"]
    s.check(hits >= 40, "the block watch ended with line hits: %s" % hits)
    live = [watch(s, {"kind": "line", "class": "demo.OrderService", "line": 12 + i}) for i in range(3)]

    # ---- D1: only part of the events are held -> line hits, never a run count ----
    held = max(10, hits // 3)
    state = {"cut": True}

    def partial(route):
        if not state["cut"] or ("probe=%s" % block) not in route.request.url:
            route.continue_(); return
        got = route.fetch()
        rows = got.json()
        route.fulfill(response=got, body=json.dumps(rows[-held:]))
    pg.route(re.compile(r".*/events\?.*"), partial)

    def uncounted(route):
        # a server that holds only part of the captures does not say how many runs there were
        if route.request.method != "GET" or not state["cut"]:
            route.continue_(); return
        got = route.fetch()
        route.fulfill(response=got, body=json.dumps([{k: v for k, v in p.items() if k != "runs"} for p in got.json()]))
    pg.route(re.compile(r".*/probes$"), uncounted)
    pg.goto(s.web); pg.wait_for_selector(".rt-row", timeout=20000)
    pg.locator(".rt-row", has_text="Lines 10 to 16").first.click()
    pg.wait_for_selector(".stepper .capline", timeout=30000)
    pg.wait_for_timeout(500)
    panel = pg.inner_text("aside.values")
    sentence = "The server holds %d of the %d line hits, so only part of the runs can be shown." % (held, hits)
    s.check(sentence in panel and panel.count("only part of the runs") == 1, "panel says once: %s" % sentence)
    s.check(" runs" not in pg.inner_text(".watchbar") and ("%d line hits" % hits) in pg.inner_text(".watchbar"), "banner says line hits: %r" % pg.inner_text(".watchbar"))
    s.check("It captured what it was asked to: %d line hits." % hits in pg.inner_text(".watchbar"), "banner: Done. It captured what it was asked to: N line hits.")
    row = row_text(pg, "Lines 10 to 16")
    s.check(("%d line hits" % hits) in row and not re.search(r"\d runs", row), "rail row says line hits: %r" % row)
    pg.evaluate("location.hash = '#/all'"); pg.wait_for_selector(".aw-row", timeout=15000)
    mine = [t for t in pg.locator(".aw-row").all_inner_texts() if "Lines 10 to 16" in t][0]
    s.check(("%d line hits" % hits) in mine and not re.search(r"\d runs", mine), "All watches says line hits after opening")
    pg.evaluate("location.hash = '#/class/demo.OrderService/%s'" % block); pg.wait_for_selector(".stepper .capline", timeout=30000)
    shot(pg, "partial-1440.png")
    # every event held -> runs, and no sentence
    state["cut"] = False
    pg.reload(); pg.wait_for_selector(".stepper .capline", timeout=30000); pg.wait_for_timeout(500)
    panel = pg.inner_text("aside.values")
    s.check("only part of the runs" not in panel and re.search(r"Run \d+ of \d+", panel) is not None, "all events held: runs, no sentence")
    s.check(re.search(r"\d+ runs", pg.inner_text(".watchbar")) is not None, "banner says runs when all events are held: %r" % pg.inner_text(".watchbar"))
    pg.unroute(re.compile(r".*/events\?.*"))

    # ---- D2 and D3: Select all, the question before stopping several ----
    pg.evaluate("location.hash = '#/all'"); pg.wait_for_selector(".aw-row", timeout=15000)
    boxes = pg.locator(".aw-pick input[type=checkbox]").count()
    total_rows = pg.locator(".aw-row").count()
    s.check(total_rows > boxes, "finished rows have no box (%d rows, %d boxes)" % (total_rows, boxes))
    pg.click(".aw-foot button:has-text('Select all')")
    label = pg.locator(".aw-foot button:has-text('Select all')").inner_text()
    s.check(label == "Select all %d" % boxes, "label counts the rows with a box: %r" % label)
    s.check(pg.locator(".aw-selected").inner_text() == "%d selected" % boxes, "selected equals the boxes: %r" % pg.locator(".aw-selected").inner_text())
    s.check(pg.locator(".aw-pick input:checked").count() == boxes, "every box is ticked")
    pg.locator(".aw-pick input").nth(0).uncheck()
    n = boxes - 1
    s.check(pg.locator(".aw-foot button.primary").inner_text() == "Stop %d selected" % n, "Stop N selected counts the ticked ones: %r" % pg.locator(".aw-foot button.primary").inner_text())
    before = {p["id"] for p in s.call("/probes")}
    pg.click(".aw-foot button.primary")
    pg.wait_for_selector(".confirmbox")
    s.check(pg.locator(".confirmbox b").inner_text() == "Stop %d watches?" % n, "title: %r" % pg.locator(".confirmbox b").inner_text())
    s.check(pg.locator(".confirmbox p").first.inner_text() == "They stop collecting now and are removed. You cannot undo this.", "body words")
    btns = pg.locator(".confirmrow button").all_inner_texts()
    s.check(btns == ["Keep them running", "Stop %d watches" % n], "buttons: %r" % btns)
    s.check(pg.evaluate("document.activeElement.textContent") == "Keep them running", "focus is on the safe button")
    shot(pg, "stop-dialog-1440.png")
    pg.keyboard.press("Escape"); pg.wait_for_selector(".confirmbox", state="detached")
    s.check({p["id"] for p in s.call("/probes")} == before, "Esc stops nothing")
    # a failing server: the dialog stays and says so
    pg.route(re.compile(r".*/probes/.*"), lambda r: r.fulfill(status=500, content_type="application/json", body="{}", headers={"Access-Control-Allow-Origin": "*"}) if r.request.method == "DELETE" else r.continue_())
    pg.click(".aw-foot button.primary"); pg.wait_for_selector(".confirmbox")
    pg.click(".confirmrow button.primary"); pg.wait_for_selector(".confirmerr")
    s.check("Could not stop" in pg.inner_text(".confirmerr") and {p["id"] for p in s.call("/probes")} == before, "failure state: %r" % pg.inner_text(".confirmerr"))
    s.check("Nothing was stopped" in pg.inner_text(".confirmerr"), "when all fail it says nothing was stopped")
    s.check(pg.locator(".confirmrow button.primary").inner_text() == "Try again", "main button says Try again")
    pg.unroute(re.compile(r".*/probes/.*"))
    pg.click(".confirmrow button.primary"); pg.wait_for_selector(".confirmbox", state="detached", timeout=20000)
    left = {p["id"] for p in s.call("/probes")}
    s.check(len(before - left) == n, "exactly the ticked ones were stopped (%d of %d)" % (len(before - left), n))
    # one watch: no question
    pg.wait_for_selector(".aw-pick input", timeout=10000)
    pg.locator(".aw-pick input").first.check()
    pg.click(".aw-foot button.primary")
    pg.wait_for_function("document.querySelectorAll('.aw-pick input').length === 0", timeout=15000)
    s.check(pg.locator(".confirmbox").count() == 0, "one watch stops at once, no question")

    # ---- the package header and the Packages line ----
    pg.evaluate("location.hash = '#/all'")
    pg.select_option("select[aria-label=Group]", "did")
    s.check(pg.locator(".aw-root").count() == 0, "no Packages line when grouped by what it did")
    pg.select_option("select[aria-label=Group]", "package")
    pg.wait_for_selector(".aw-gt")
    s.check(pg.locator(".aw-root").count() in (0, 1), "the Packages line shows only when there is a shared root: %d" % pg.locator(".aw-root").count())
    ff = pg.evaluate("getComputedStyle(document.querySelector('.aw-gt b .midname')).fontFamily")
    s.check("Lupa Code" in ff, "package header is in the code font: %s" % ff)
    pg.select_option("select[aria-label=Group]", "did")
    pg.locator(".aw-chips button", has_text="Done").click()
    pg.wait_for_selector(".aw-row.done")
    cell = pg.locator(".aw-row.done .aw-did").first
    wide = cell.evaluate("""e => { const t = document.createElement('span'); t.textContent = 'Collected 1,000 line hits, as asked'; t.style.cssText = 'position:absolute;white-space:nowrap;visibility:hidden'; e.appendChild(t); const w = t.getBoundingClientRect().width; const c = e.clientWidth; t.remove(); return [w, c]; }""")
    s.check(wide[0] <= wide[1], "'Collected 1,000 line hits, as asked' fits one line: text %d px in a column of %d px" % (wide[0], wide[1]))
    pg.locator(".aw-chips button", has_text="All").first.click()

    # ---- D4: Requests on the last 24 hours, the key line ----
    pg.evaluate("location.hash = '#/requests'"); pg.wait_for_selector(".lr-row", timeout=15000)
    s.check(pg.input_value("select[aria-label=Time]") == "86400000", "the time defaults to Last 24 hours")
    opts = pg.locator("select[aria-label=Time] option").all_inner_texts()
    s.check("Everything kept" in opts and "Last 24 hours" in opts and "Last hour" in opts, "options kept: %r" % opts)
    s.check(pg.locator("button:has-text('Clear filters')").count() == 0, "the default window is not a filter to clear")
    keys = pg.locator(".lr-keys")
    s.check(keys.count() == 1 and keys.inner_text() == "j and k move, Enter opens, f shows only failures", "key line words: %r" % keys.inner_text())
    fs = keys.evaluate("e => parseFloat(getComputedStyle(e).fontSize)")
    s.check(fs == 14, "key line is 14 px (%s)" % fs)
    box = keys.bounding_box()
    s.check(box is not None and box["y"] + box["height"] <= 900 + 1, "key line is on the screen without scrolling the page: bottom %d" % (box["y"] + box["height"]))
    shot(pg, "requests-1440.png")
    pg.select_option("select[aria-label=Time]", "")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length > 0")
    s.check(pg.locator(".lr-keys").count() == 1, "the key line stays with Everything kept")
    pg.set_viewport_size({"width": 390, "height": 844}); pg.wait_for_timeout(300)
    s.check(pg.locator(".lr-keys").is_visible() and s.page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "390: key line visible, no sideways scroll")
    shot(pg, "requests-390.png")
    pg.set_viewport_size({"width": 1440, "height": 900})

    # ---- D5: Server address ----
    pg.evaluate("sessionStorage.clear()")
    pg.evaluate("localStorage.clear()")
    pg.route("**/session", lambda r: r.fulfill(status=200, content_type="application/json", body='{"firstAccountNeeded":false}', headers={"Access-Control-Allow-Origin": "*"}) if r.request.method == "GET" else r.continue_())
    pg.add_init_script("if (sessionStorage.getItem('lupa.test.mode') === 'served') localStorage.removeItem('lupa.server'); if (sessionStorage.getItem('lupa.test.mode') === 'native') window.__TAURI_INTERNALS__ = {};")
    pg.evaluate("sessionStorage.setItem('lupa.test.mode', 'served')")
    pg.reload(); pg.wait_for_selector("main.signin"); pg.wait_for_timeout(600)
    s.check(pg.locator("details.siserver").count() == 0, "served by Lupa and reachable: no Server address block")
    pg.evaluate("localStorage.setItem('lupa.server', '%s'); sessionStorage.setItem('lupa.test.mode', 'none')" % s.server)
    pg.reload(); pg.wait_for_selector("main.signin"); pg.wait_for_timeout(600)
    s.check(pg.locator("details.siserver").count() == 1, "lupa.server is set: the block is shown")
    pg.evaluate("localStorage.removeItem('lupa.server'); sessionStorage.setItem('lupa.test.mode', 'native')")
    pg.reload(); pg.wait_for_selector("main.signin"); pg.wait_for_timeout(600)
    s.check(pg.locator("details.siserver").count() == 1, "the app is native: the block is shown")
    pg.unroute("**/session")
    pg.route("**/session", lambda r: r.abort() if r.request.method == "GET" else r.continue_())
    pg.evaluate("sessionStorage.setItem('lupa.test.mode', 'served')")
    pg.reload(); pg.wait_for_selector("main.signin"); pg.wait_for_timeout(600)
    s.check(pg.locator("details.siserver").count() == 1, "the server did not answer: the block is shown")
    pg.unroute("**/session")

s.errors[:] = [e for e in s.errors if "500" not in e and "ERR_FAILED" not in e]   # the two faults this test makes on purpose
sys.exit(s.finish())
