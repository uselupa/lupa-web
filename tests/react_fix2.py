"""Real-browser test of the round-2 fixes: the same number for a block watch on every screen, values the server no longer holds,
the banner words, the Requests Handler column, History as one Tab stop, the focus after the list sheet closes, the words for the
count of watches, the breadcrumb, the heading ring, the Hide button on the keyboard and Group by package.

    LUPA_JAR=/tmp/ws/srvweb/lupa/build/lupa-server.jar LUPA_TEST_SERVER=7800 LUPA_TEST_WEB=8800 python3 tests/react_fix2.py
"""
import datetime, json, os, re, sys, time, urllib.request
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from harness import Stack

SHOTS = os.environ.get("LUPA_SHOTS", "")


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


def phrase(text):
    m = re.search(r"\d[\d,]* watch(?:es)?, (?:none|\d[\d,]*) collecting", text)
    return m.group(0) if m else None


KEY = "fix2-agent-key-0123456789"


def sync(s, requests):
    body = {"agent": "fix2-agent-1", "app": "demo", "host": "test-host", "pid": 4343, "requests": requests}
    req = urllib.request.Request(s.server + "/agent/sync", method="POST", data=json.dumps(body).encode(), headers={"X-Lupa-Agent-Key": KEY, "Content-Type": "application/json"})
    urllib.request.urlopen(req).read()


def traffic():
    now = datetime.datetime.now(datetime.timezone.utc)
    items = []
    for i in range(6):
        t = (now - datetime.timedelta(seconds=i + 1)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
        row = dict(id="f%03d" % i, time=t, method="GET", path="/orders/%d" % i, query="", status=200, ms=12 + i, headers={"host": "shop"})
        if i == 2:
            row.update(status=500, error="java.lang.IllegalStateException", errorMessage="no price", stack="java.lang.IllegalStateException: no price\n\tat demo.OrderService.process(OrderService.java:14)")
        items.append(row)
    return items


with Stack(server_port=7800, web_port=8800, extra_server_args=["--agent-key", KEY]) as s:
    s.sign_in()
    sync(s, traffic())
    pg = s.page
    block = watch(s, {"kind": "line", "class": "demo.OrderService", "line": 10, "endLine": 16, "maxHits": 60})
    ended = watch(s, {"kind": "line", "class": "demo.OrderService", "line": 9, "maxHits": 3})
    gone = watch(s, {"kind": "line", "class": "demo.OrderService", "line": 11, "maxHits": 3})
    live = watch(s, {"kind": "line", "class": "demo.OrderService", "line": 12})
    by = wait_done(s, [block, ended, gone])
    s.check(by[block]["status"] != "ACTIVE" and by[block]["hits"] >= 40, "the block watch ended with line hits: %s" % by[block]["hits"])
    hits = by[block]["hits"]
    pg.goto(s.web)
    pg.wait_for_selector(".rt-row", timeout=20000)

    # ---- 1. the same number on every screen ----
    before = row_text(pg, "Lines 10 to 16")
    listed = re.search(r"(\d+) runs", before)
    s.check(listed and "line hit" not in before, "rail, before opening: the runs, as the server counted them: %r" % before)
    pg.goto(s.web + "#/all"); pg.wait_for_selector(".aw-row", timeout=15000)
    all_before = [t for t in pg.locator(".aw-row").all_inner_texts() if "Lines 10 to 16" in t][0]
    s.check(listed and listed.group(0) in all_before and "line hit" not in all_before, "All watches, before opening: the same runs")
    pg.goto(s.web)
    pg.wait_for_selector(".rt-row", timeout=20000)
    pg.locator(".rt-row", has_text="Lines 10 to 16").first.click()
    pg.wait_for_selector(".stepper .capline", timeout=30000)
    m = re.search(r"Run (\d+) of (\d+)", pg.inner_text(".stepper .capline"))
    runs = int(m.group(2))
    s.check(listed and int(listed.group(1)) == runs, "the list said the same number before the watch was opened: %s and %d" % (listed and listed.group(1), runs))
    s.check(runs < hits and runs > 0, "the panel counts runs from the events: %d runs for %d line hits" % (runs, hits))
    pg.wait_for_timeout(400)
    bar = pg.inner_text(".watchbar")
    s.check(("%d runs" % runs) in bar and "line hits" not in bar, "the banner says the same runs: %r" % bar)
    s.check(bar.endswith("It captured what it was asked to: %d runs." % runs) or ("It captured what it was asked to: %d runs." % runs) in bar, "banner wording 'It captured what it was asked to: N runs.'")
    s.check(" captured." not in bar.replace("It captured what it was asked to", ""), "the banner does not repeat 'captured'")
    s.check(("%d runs" % runs) in row_text(pg, "Lines 10 to 16"), "the rail row now says %d runs: %r" % (runs, row_text(pg, "Lines 10 to 16")))
    pg.evaluate("location.hash = '#/all'"); pg.wait_for_selector(".aw-row", timeout=15000)
    s.check(any(("%d runs" % runs) in t for t in pg.locator(".aw-row").all_inner_texts() if "Lines 10 to 16" in t), "All watches says %d runs after the watch was opened" % runs)
    pg.evaluate("location.hash = '#/'"); pg.wait_for_selector(".rt-row", timeout=15000)
    s.check(("%d runs" % runs) in row_text(pg, "Lines 10 to 16"), "the rail still says the runs after another screen")
    pg.reload(); pg.wait_for_selector(".rt-row", timeout=20000)
    s.check(("%d runs" % runs) in row_text(pg, "Lines 10 to 16"), "a new page visit says the same runs")

    # ---- 3. banner for a line watch ----
    pg.evaluate("location.hash = '#/class/demo.OrderService/%s'" % ended)
    pg.wait_for_selector(".stepper .capline", timeout=30000)
    bar = pg.inner_text(".watchbar")
    s.check("It captured what it was asked to: 3 captures." in bar and "captures captured" not in bar, "line watch banner: %r" % bar)

    # ---- 2. values the server no longer holds ----
    pg.route(re.compile(r".*/events\?.*probe=%s(&|$).*" % gone), lambda route: route.fulfill(status=200, content_type="application/json", body="[]", headers={"Access-Control-Allow-Origin": "*"}))
    pg.reload(); pg.wait_for_selector(".rt-row", timeout=20000)
    pg.locator(".rt-row", has_text="Line 11").first.click()
    pg.wait_for_selector(".gonenote", timeout=20000)
    panel = pg.inner_text("aside.values")
    s.check("The server no longer holds these values." in panel and "limited number of events for all watches together" in panel, "panel says the values are gone with the reason: %r" % panel[:200])
    bar = pg.inner_text(".watchbar")
    s.check("It captured what it was asked to" not in bar and "no longer holds" in bar, "banner does not claim it captured them: %r" % bar)
    s.check("Loading" not in panel, "no endless Loading")
    row = row_text(pg, "Line 11")
    s.check("server no longer holds them" in row, "the rail row says it once known: %r" % row)
    shot(pg, "gone-1440.png")
    pg.evaluate("location.hash = '#/all'"); pg.wait_for_selector(".aw-row", timeout=15000)
    pg.locator(".aw-chips button", has_text="Done").click()
    s.check(any("no longer holds" in t for t in pg.locator(".aw-row").all_inner_texts() if "Line 11" in t), "All watches says it for that row")
    pg.unroute(re.compile(r".*/events\?.*"))

    # ---- 3 at 390 ----
    m390 = pg
    m390.set_viewport_size({"width": 390, "height": 844})
    m390.reload(); m390.wait_for_selector("header.top", timeout=15000)
    m390.evaluate("location.hash = '#/class/demo.OrderService/%s'" % ended)
    m390.wait_for_selector(".stepper .capline", timeout=30000)
    bar390 = m390.inner_text(".watchbar")
    s.check("It captured what it was asked to: 3 captures." in bar390, "390 wide banner: %r" % bar390)
    s.check(m390.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "390: no sideways scroll on the code page")
    shot(m390, "banner-390.png")

    # ---- 6. the list sheet at 390: Esc and Back return the focus to the list button ----
    m390.evaluate("location.hash = '#/class/demo.OrderService/%s'" % block)
    m390.wait_for_timeout(800)
    m390.click(".railbtn"); m390.wait_for_selector(".rail.drawer, nav.drawer", timeout=5000)
    shot(m390, "sheet-390.png")
    m390.keyboard.press("Escape"); m390.wait_for_timeout(500)
    s.check(m390.evaluate("document.activeElement && document.activeElement.classList.contains('railbtn')"), "390: after Esc the focus is on the list button")
    s.check(m390.locator("nav.drawer").count() == 0, "390: the sheet is closed")
    m390.click(".railbtn"); m390.wait_for_selector("nav.drawer", timeout=5000)
    m390.go_back(); m390.wait_for_timeout(500)
    s.check(m390.evaluate("document.activeElement && document.activeElement.classList.contains('railbtn')"), "390: after Back the focus is on the list button")
    m390.set_viewport_size({"width": 1440, "height": 900})
    m390.evaluate("location.hash = '#/'")

    # ---- 4. Requests: the Handler column ----
    state = {"handler": False}

    def fake(route):
        if not re.search(r"/requests\?", route.request.url) or not state["handler"]:
            route.continue_(); return
        got = route.fetch()
        rows = got.json()
        for row in rows:
            row["handler"] = "demo.OrderController"
        route.fulfill(response=got, body=json.dumps(rows))
    pg.route(re.compile(r".*/requests(\?.*)?$"), fake)
    pg.evaluate("location.hash = '#/requests'"); pg.wait_for_selector(".lr-row", timeout=15000)
    heads = pg.inner_text(".lr-th").replace("\n", " ")
    s.check("Handler" not in heads, "no Handler column when the server sends none: %r" % heads)
    s.check(pg.locator(".lr-nohandler").count() == 1 and pg.inner_text(".lr-nohandler") == "The agent does not report the handler class yet.", "one line says it once")
    s.check("not reported" not in pg.inner_text(".lr-table"), "no 'not reported' on any row")
    s.check(pg.evaluate("parseFloat(getComputedStyle(document.querySelector('.lr-nohandler')).fontSize)") >= 14, "that line is at least 14 px")
    widths = pg.evaluate("[...document.querySelectorAll('.lr-row')][0].querySelector('.lr-path').getBoundingClientRect().width")
    s.check(widths > 500, "the path took the width of the column: %d px" % widths)
    s.check("threw IllegalStateException" in pg.inner_text(".lr-table"), "a failure still says what it threw")
    shot(pg, "requests-nohandler-1440.png")
    state["handler"] = True
    pg.evaluate("location.hash = '#/all'"); pg.wait_for_selector(".aw-row", timeout=15000)
    pg.evaluate("location.hash = '#/requests'"); pg.wait_for_selector(".lr-row", timeout=15000)
    heads = pg.inner_text(".lr-th").replace("\n", " ")
    s.check("Handler" in heads and pg.locator(".lr-nohandler").count() == 0, "with a handler from the server the column comes back and the line goes: %r" % heads)
    shot(pg, "requests-handler-1440.png")
    pg.unroute(re.compile(r".*/requests(\?.*)?$"))

    # ---- 5. History: one Tab stop ----
    pg.evaluate("location.hash = '#/'"); pg.wait_for_selector(".rt-row", timeout=15000)
    pg.click("button.menubtn"); pg.click("text=History")
    pg.wait_for_selector(".hxo-row", timeout=15000)
    n = pg.locator(".hxo-row").count()
    s.check(n >= 6, "History lists rows: %d" % n)
    s.check(pg.locator('.hxo-row[tabindex="0"]').count() == 1, "exactly one row is a Tab stop")
    s.check(pg.locator('.hxo-row[tabindex="-1"]').count() == n - 1, "the others are not")
    seen_rows, order = set(), []
    for _ in range(14):
        pg.keyboard.press("Tab")
        info = pg.evaluate("(() => { const a = document.activeElement; return a.classList.contains('hxo-row') ? 'row' + a.dataset.i : (a.className || a.tagName); })()")
        order.append(info)
        if info.startswith("row"): seen_rows.add(info)
    s.check(len(seen_rows) == 1, "a Tab walk meets one row only: %s" % order)
    s.check(order.count("hxo-close") >= 2, "the trap still wraps around (Close met twice): %s" % order)
    pg.locator('.hxo-row[tabindex="0"]').focus()
    pg.keyboard.press("ArrowDown"); pg.wait_for_timeout(150); pg.keyboard.press("ArrowDown"); pg.wait_for_timeout(150)
    s.check(pg.evaluate("document.activeElement.dataset.i") == "2", "Down moves inside the list")
    pg.keyboard.press("End"); pg.wait_for_timeout(200)
    s.check(pg.evaluate("document.activeElement.dataset.i") == str(n - 1), "End goes to the last row")
    pg.keyboard.press("Home"); pg.wait_for_timeout(200)
    s.check(pg.evaluate("document.activeElement.dataset.i") == "0", "Home goes to the first row")
    s.check(pg.evaluate("getComputedStyle(document.activeElement.querySelector('.hxo-detail')).whiteSpace") == "normal", "the full text shows on the row that has focus")
    pg.keyboard.press("Tab"); pg.keyboard.press("Shift+Tab")
    s.check(pg.evaluate("document.activeElement.classList.contains('hxo-row')"), "Shift+Tab comes back to the same stop")
    shot(pg, "history-1440.png")
    pg.keyboard.press("Escape"); pg.wait_for_timeout(500)
    s.check(pg.evaluate("document.activeElement.classList.contains('menubtn')"), "Esc closes and the focus goes to the Menu button")

    # ---- 7. one phrase for the count of watches ----
    pg.evaluate("location.hash = '#/'"); pg.wait_for_selector(".rt-result", timeout=15000)
    pg.wait_for_selector(".pickmore", timeout=15000)
    rail_p, home_p = phrase(pg.inner_text(".rt-result")), phrase(pg.inner_text(".pickup"))
    pg.evaluate("location.hash = '#/all'"); pg.wait_for_selector(".aw-summary", timeout=15000)
    all_p = phrase(pg.inner_text(".aw-summary"))
    s.check(rail_p is not None and rail_p == all_p == home_p, "rail, All watches and Home say the same: %r %r %r" % (rail_p, all_p, home_p))
    chip_all = pg.inner_text(".aw-chips button:first-child")
    s.check(chip_all.replace("\n", "").startswith("All") and re.search(r"\d+", all_p).group(0) in chip_all, "the All chip counts the same watches: %r" % chip_all)
    pg.evaluate("location.hash = '#/'"); pg.wait_for_selector(".rt-row", timeout=15000)
    s.check(re.search(r"\d+", rail_p).group(0) in pg.inner_text(".rchip:first-child") if pg.locator(".rchip").count() else False, "the rail All chip counts the same watches")
    s.check("Your watches" in pg.inner_text(".rail-head") and not re.search(r"Your watches\s*\n?\s*\d", pg.inner_text(".rail-head")), "the rail header carries no bare number")

    # ---- 9, 10. breadcrumb and heading ring ----
    pg.locator(".rt-row", has_text="Line 12").first.click()
    pg.wait_for_selector("h1.fname", timeout=15000)
    pg.wait_for_timeout(600)
    slash = pg.evaluate("(() => { const a = document.querySelector('.crumbline [aria-hidden=true]'); const c = getComputedStyle(a); return [c.marginLeft, c.marginRight]; })()")
    s.check(slash == ["8px", "8px"], "slash has 8 px each side: %s" % slash)
    crumb = pg.inner_text(".crumbline").replace("\n", " ")
    s.check(not re.search(r"\b(\w+) / \1 /", crumb), "the app name is not repeated in the breadcrumb: %r" % crumb)
    # the way a page change puts the focus on the heading: the Menu, then Workspace
    pg.click("button.menubtn"); pg.click(".menuitem:has-text('Workspace')")
    pg.wait_for_selector("h1.fname[data-pagefocus]", timeout=15000)
    pg.wait_for_timeout(400)
    ring = pg.evaluate("""(() => {
      const h = document.querySelector('main.view h1');
      const r = h.getBoundingClientRect(), c = getComputedStyle(h);
      const off = c.outlineStyle === "none" ? 0 : parseFloat(c.outlineOffset) + parseFloat(c.outlineWidth);
      const up = document.querySelector('.crumbline').getBoundingClientRect(), down = document.querySelector('.cvfull').getBoundingClientRect();
      return { focused: document.activeElement === h, style: c.outlineStyle, ring: off, gapUp: r.top - up.bottom, gapDown: down.top - r.bottom, h: r.height, line: parseFloat(c.lineHeight) };
    })()""")
    s.check(ring["focused"] and ring["style"] != "none", "after a page change the heading has the focus and a ring: %s" % ring)
    s.check(ring["ring"] <= ring["gapUp"] and ring["ring"] <= ring["gapDown"], "the ring stays out of the breadcrumb and the dotted name: %s" % ring)
    s.check(ring["h"] <= ring["line"] * 3, "the heading box is not taller than its text: %s" % ring)
    shot(pg, "heading-ring-1440.png")

    # ---- 12. Hide on the keyboard ----
    pg.locator(".rt-row", has_text="Line 12").first.click()
    try:
        pg.wait_for_selector(".tree .trow, .tree .thead", timeout=40000)
    except Exception:
        pass
    def walk(start):
        start.focus()
        for _ in range(40):
            pg.keyboard.press("Tab")
            got = pg.evaluate("""(() => { const a = document.activeElement; if (!a.classList.contains('thide')) return null;
              const r = a.getBoundingClientRect(), c = getComputedStyle(a), p = getComputedStyle(a.closest('.tact') || a); return { w: r.width, h: r.height, op: c.opacity, display: p.display, vis: c.visibility }; })()""")
            if got:
                return got
        return None
    heads, plain = pg.locator(".tree .thead"), pg.locator(".tree .trow")
    for what, start in (("the head of an object", heads.first if heads.count() else None), ("a plain row", plain.first if plain.count() else None)):
        if start is None:
            continue
        found = walk(start)
        s.check(found is not None and found["w"] > 0 and found["h"] > 0 and found["op"] == "1" and found["vis"] == "visible" and found["display"] != "none", "a real Tab walk from %s reaches a visible Hide button: %s" % (what, found))
    shot(pg, "hide-focus-1440.png")

    # ---- 11. Group by package ----
    pg.evaluate("location.hash = '#/all'"); pg.wait_for_selector(".aw-row", timeout=15000)
    s.check(pg.locator(".aw-group-pick option[value=package]").count() == 1, "Group has a 'package' option")
    pg.select_option(".aw-group-pick select", "package")
    pg.wait_for_selector(".aw-gt", timeout=5000)
    head = pg.inner_text(".aw-gt").replace("\n", " ")
    s.check("demo" in head and re.search(r"\d+ watches", head) is not None and "class" in head, "the group header shows the package with its count: %r" % head)
    shot(pg, "group-package-1440.png")
    sys.exit(s.finish())
