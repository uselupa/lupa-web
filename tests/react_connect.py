"""Real-server test of the React Apps and connect page (Connect, Disconnect, the key, the reader view).
Run: cd tests && python3 react_connect.py   (server port 7623, web port 8084)"""
import os, signal, subprocess, sys, time
from harness import Stack, BUILD, TOKEN, READER
import os as _os
SHOTS = _os.path.join(_os.path.dirname(_os.path.dirname(_os.path.dirname(_os.path.abspath(__file__)))), "po-visual", "wave2", "apps") + _os.sep
_os.makedirs(SHOTS, exist_ok=True)

with Stack(server_port=7623, web_port=8084, demo=False) as s:
    pg = s.page
    demo = subprocess.Popen(["java", "-cp", BUILD + "/demo", "demo.DemoApp"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    s.pids.append(demo.pid)   # stopped by pid with the rest
    try:
        # ---------- Apps and connect ----------
        s.sign_in()
        pg.context.grant_permissions(["clipboard-read", "clipboard-write"])
        pg.goto(s.web + "#/connect")
        pg.wait_for_selector("h1", timeout=10000)
        s.check(pg.inner_text("h1").startswith("Apps and connect") and "All apps" in pg.inner_text("h1"), "title is the board's: %r" % pg.inner_text("h1"))
        s.check("Nothing is connected yet." in pg.inner_text(".pagetitle") and "No program is connected" in pg.inner_text(".ac-page"), "nothing connected: the empty words of the board")
        pg.wait_for_selector(".ac-pick1", timeout=20000)
        mine_row = pg.locator(".ac-pick1", has_text="process %d" % demo.pid)
        s.check(mine_row.count() == 1, "the demo program appears in the list (pid %d)" % demo.pid)
        s.check(mine_row.locator("button.primary", has_text="Connect").count() == 1, "it has a Connect button")
        s.check("On this machine" in pg.inner_text(".ac-where.first") and "On another machine" in pg.inner_text(".ac-page"), "two cards: On this machine, On another machine")
        s.check(pg.locator(".ac-page button", has_text="Back").count() == 0, "no Back button inside the page (the top bar has its own)")
        # the key is never in the page until Show key is pressed
        found = s.call("/discover")
        key = found["key"]
        s.check(key and key not in pg.content() and key not in pg.inner_text("body"), "the agent key is not in the page (neither text nor markup)")
        s.check("--key ••••••••••••" in pg.inner_text(".ac-where >> nth=-1"), "the agent line shows the key as dots: %r" % pg.inner_text(".ac-where >> nth=-1 >> pre"))
        pg.get_by_role("button", name="Copy command").click()
        pg.wait_for_timeout(300)
        copied = pg.evaluate("navigator.clipboard.readText()")
        s.check(key in copied and copied.startswith("./lupa-agent/lupa agent --server " + s.server + " --key "), "Copy command gives the real key on one line: %r" % copied[:70])
        pg.get_by_role("button", name="Show key").click()
        s.check(key in pg.inner_text(".ac-where >> nth=-1 >> pre") and pg.get_by_role("button", name="Hide key").count() == 1, "Show key shows the key")
        pg.get_by_role("button", name="Hide key").click()
        s.check(key not in pg.inner_text("body"), "Hide key hides it again")
        # choose and copy
        pg.get_by_role("button", name="Choose and copy").click()
        pg.wait_for_selector("select.waypick")
        s.check(pg.inner_text("h1").startswith("Start a program connected"), "Choose and copy opens the board's page: %r" % pg.inner_text("h1"))
        s.check(key not in pg.content() and "--key ••••••••" in pg.inner_text(".ac-line pre"), "choose page hides the key: %r" % pg.inner_text(".ac-line pre")[:90])
        pg.get_by_role("button", name="Copy", exact=True).click(); pg.wait_for_timeout(300)
        s.check(key in pg.evaluate("navigator.clipboard.readText()"), "Copy on the choose page gives the real key")
        pg.select_option("select.waypick >> nth=0", "1")
        s.check("python app.py" in pg.inner_text(".ac-line pre"), "choosing Python changes the command: %r" % pg.inner_text(".ac-line pre")[:60])
        pg.select_option("select.waypick >> nth=0", "0")
        pg.select_option("select.waypick >> nth=2", "docker")
        s.check("ENTRYPOINT" in pg.inner_text(".ac-line pre") and "/app/my-app.jar" in pg.inner_text(".ac-line pre"), "Docker place shows an ENTRYPOINT line")
        s.check(pg.locator("a", has_text="lupa-agent.zip").get_attribute("href").endswith("/lupa-agent.zip"), "the lupa-agent.zip link is shown")
        pg.select_option("select.waypick >> nth=1", "starter")
        s.check(pg.locator("select.waypick").count() == 2 and "<dependency>" in pg.inner_text(".ac-line pre") and key not in pg.inner_text(".ac-line pre"), "starter hides Where it runs, shows the dependency, not the key")
        s.check(pg.locator("a", has_text="lupa-agent.zip").count() == 0, "starter has no download link")
        pg.select_option("select.waypick >> nth=1", "jar")
        s.check(pg.locator("select.waypick").count() == 3, "back to jar: the place choice is back")
        pg.get_by_role("button", name="See one line for each place").click()
        pg.wait_for_selector(".ac-places")
        s.check(pg.locator(".ac-places .ac-card").count() == 4 and key not in pg.content(), "one line for each place: four cards, no key in the page")
        s.check(pg.inner_text("h1").startswith("Where it runs: one line for each place"), "the places page has the board's title")
        pg.get_by_role("button", name="Back to the choice").click()
        pg.wait_for_selector("select.waypick")
        pg.get_by_role("button", name="Back to Apps and connect").click()
        pg.wait_for_selector(".ac-pick1")
        # the typed name survives the 4 second reload of the list
        mine_row = pg.locator(".ac-pick1", has_text="process %d" % demo.pid)
        mine_row.get_by_role("button", name="Change it", exact=False).click()
        field = mine_row.locator("input")
        s.check(field.get_attribute("aria-label").startswith("Name for "), "name field has the legacy aria-label")
        field.fill("demo")
        pg.wait_for_timeout(5000)
        s.check(field.input_value() == "demo", "typed name kept across the list refresh")
        # connect: the in-progress row, then the program is connected
        mine_row.locator("button.primary").click()
        try:
            pg.wait_for_function("document.querySelector('.hostchip') && document.querySelector('.hostchip').innerText.includes('demo')", timeout=40000)
            pg.wait_for_selector(".hostchip .hdot:not(.off)", timeout=20000)
        except Exception:
            print("DEBUG", pg.inner_text(".view")[:600].replace("\n", " | "), "| status:", pg.inner_text(".bar"), "| apps", s.call("/apps"), s.call("/discover")["processes"][:3])
            raise
        s.check(pg.inner_text(".hostchip").strip().startswith("demo"), "top bar says: %s" % pg.inner_text(".hostchip").strip())
        try: pg.wait_for_function("location.hash === '' || location.hash === '#/'", timeout=10000)
        except Exception: pass
        s.check("#/" == pg.evaluate("location.hash") or pg.evaluate("location.hash") in ("", "#/"), "after connecting the page went home (%r)" % pg.evaluate("location.hash"))
        # connected program is in Connected now, with Disconnect
        pg.goto(s.web + "#/connect")
        row = pg.locator(".ac-row", has_text="process %d" % demo.pid)
        row.wait_for(timeout=20000)
        pg.wait_for_function("document.querySelector('.ac-row .mono').innerText.includes('started')", timeout=15000)
        s.check("Connected as demo" in row.inner_text(), "Connected now says: %s" % row.inner_text().replace("\n", " | "))
        s.check("Java" in row.inner_text() and "started" in row.inner_text(), "the row has the board's words: kind, process, started")
        s.check(pg.locator(".ac-pick1", has_text="process %d" % demo.pid).count() == 0, "a connected program is not offered to connect again")
        s.check(row.locator("button", has_text="Disconnect").count() == 1, "Disconnect is offered")
        # Disconnect, end to end: ask in the page, keep, then really disconnect
        handled = []
        pg.on("dialog", lambda d: (handled.append(d.message), d.dismiss()))
        s.call("/probes", "POST", {"app": "demo", "class": "demo.OrderService", "kind": "line", "line": 9, "expr": []})
        pg.wait_for_timeout(4500)   # the page reads the watches again every 4 seconds
        pg.goto(s.web + "#/connect")
        row = pg.locator(".ac-row", has_text="process %d" % demo.pid)
        row.wait_for(timeout=20000)
        row.get_by_role("button", name="Disconnect").click()
        pg.wait_for_selector(".confirmbox")
        s.check(not handled, "Disconnect asks in the page, not with the browser's box")
        box = pg.locator(".confirmbox").inner_text()
        s.check("Disconnect demo on" in box and "Keep it connected" in box and "Esc cancels" in box and "The program keeps running" in box and "1 watch" in box, "the question has the board's words: " + box.replace("\n", " | ")[:170])
        s.check(pg.evaluate("document.activeElement && document.activeElement.textContent") == "Keep it connected", "the safe button has the focus")
        pg.keyboard.press("Escape")
        s.check(pg.locator(".confirmbox").count() == 0 and pg.inner_text("h1").startswith("Apps and connect"), "Esc cancels the question and stays on the page")
        before = [a for a in s.call("/apps") if a["app"] == "demo"][0]["agents"]
        s.check(any(g["online"] for g in before), "before: the instance is online on the server")
        row.get_by_role("button", name="Disconnect").click()
        pg.wait_for_selector(".confirmbox")
        pg.locator(".confirmbox button.primary").click()
        pg.wait_for_function("document.body.innerText.includes('is disconnected')", timeout=10000)
        s.check(True, "status says it is disconnected: %s" % pg.inner_text(".bar"))
        try:
            pg.wait_for_function("!document.querySelector('.ac-row .ac-state.badge')", timeout=20000)
            gone = True
        except Exception:
            gone = False
        after = [a for a in s.call("/apps") if a["app"] == "demo"]
        online = [g for a in after for g in a["agents"] if g["online"]]
        print("DISCONNECT RESULT: row gone from page=%s, server online instances after=%d, probes still on server=%d, program running=%s" % (gone, len(online), len([p for p in s.call("/probes") if p["app"] == "demo"]), demo.poll() is None))
        s.check(gone and len(online) == 0, "after Disconnect the instance is gone from the page and offline on the server")
        s.check(demo.poll() is None, "the program itself keeps running")
        pg.wait_for_function("document.querySelectorAll('.ac-pick1').length > 0", timeout=20000)
        s.check(pg.locator(".ac-pick1", has_text="process %d" % demo.pid).count() == 1, "it is offered again under On this machine")
        pg.locator(".ac-pick1", has_text="process %d" % demo.pid).locator("button.primary").click()
        pg.wait_for_function("document.querySelector('.hostchip') && document.querySelector('.hostchip').innerText.includes('demo')", timeout=40000)
        pg.wait_for_function("location.hash === '' || location.hash === '#/'", timeout=10000)
        s.check(True, "connected again from the same page")

        # polling is cleaned up: leaving the screen stops /discover calls
        pg.goto(s.web + "#/connect")
        pg.wait_for_selector(".ac-card", timeout=15000)
        hits = []
        pg.on("request", lambda r: hits.append(r.url) if "/discover" in r.url and r.method == "GET" else None)
        pg.wait_for_timeout(9000)   # not time.sleep: the page's events are delivered only while playwright waits
        s.check(len(hits) >= 1, "Connect polls /discover while open (%d calls in 9 s)" % len(hits))
        pg.goto(s.web + "#/all")
        pg.wait_for_timeout(1000)
        hits.clear()
        pg.wait_for_timeout(9000)
        s.check(len(hits) == 0, "no /discover calls after leaving Connect (%d)" % len(hits))

        # ---------- Apps-connecting: the row that is joining (the page asks the real server slowly, so the state can be read) ----------
        other = subprocess.Popen(["java", "-cp", BUILD + "/demo", "demo.DemoApp"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        s.pids.append(other.pid)
        pg.goto(s.web + "#/connect")
        row2 = pg.locator(".ac-pick1", has_text="process %d" % other.pid)
        row2.wait_for(timeout=30000)
        def slow(route):
            if route.request.method == "POST": time.sleep(3)
            route.continue_()
        pg.route("**/discover", slow)
        row2.locator("button.primary").click()
        pg.wait_for_selector(".ac-row.connecting", timeout=10000)
        mid = pg.inner_text(".ac-page")
        s.check("Connected now" in mid and "Connecting. This takes a few seconds." in mid and "Connecting..." in mid, "connecting: the row says Connecting. This takes a few seconds., its button reads Connecting...")
        s.check("Every running copy that has the Lupa agent." in mid and "These are programs, not watches." not in mid and "Connect another program" not in mid, "connecting: the page is the board's short one (no Connect another program)")
        s.check(pg.locator(".ac-row.connecting button").is_disabled() and pg.locator(".ac-row.connecting .ac-dot.wait").count() == 1, "connecting: the button is off, the dot is the waiting one")
        s.check("If this takes more than 30 seconds," in mid, "connecting: the 30 seconds line is there")
        pg.get_by_role("button", name="see what Lupa shows").click()
        s.check(pg.get_by_role("button", name="see what Lupa shows").get_attribute("aria-expanded") == "true" and "Lupa asked process %d to join as" % other.pid in pg.inner_text(".ac-ask") and "is waiting for it to report back" in pg.inner_text(".ac-ask"),
                "connecting: see what Lupa shows says what Lupa asked and waits for: %r" % pg.inner_text(".ac-ask"))
        pg.screenshot(path=SHOTS + "test-apps-connecting.png")
        pg.wait_for_function("location.hash === '' || location.hash === '#/'", timeout=40000)
        pg.unroute("**/discover")
        s.check(True, "connecting ends at Home when the program reports back")

        # ---------- Apps-failed: the program is gone before Connect is pressed ----------
        gone = subprocess.Popen(["java", "-cp", BUILD + "/demo", "demo.DemoApp"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        s.pids.append(gone.pid)
        pg.goto(s.web + "#/connect")
        row3 = pg.locator(".ac-pick1", has_text="process %d" % gone.pid)
        row3.wait_for(timeout=30000)
        os.killpg(gone.pid, signal.SIGKILL)
        row3.locator("button.primary").click()
        pg.wait_for_selector(".ac-fail", timeout=40000)
        bad = pg.inner_text(".ac-fail")
        s.check(bad.startswith("!") and "Could not connect" in bad and "Lupa could not reach the program on process %d. It may have stopped, or it runs as a different user than the agent." % gone.pid in bad and "Nothing was changed in" in bad, "failed: the board's sentences: %r" % bad[:200].replace("\n", " | "))
        s.check(pg.locator(".ac-fail").get_attribute("role") == "alert" and pg.locator(".ac-fail button.primary", has_text="Try again").count() == 1 and pg.get_by_role("button", name="Run the agent as the same user").count() == 1, "failed: it is announced as an alert; Try again and Run the agent as the same user are offered")
        s.check("Connect another program" not in pg.inner_text(".ac-page"), "failed: the page shows only Connected now, like the board")
        said = pg.locator(".ac-fail details.ac-said")
        s.check(said.count() == 1 and said.evaluate("e => e.open") is False and said.locator("summary").inner_text() == "What the server said", "failed: the server's line is inside a closed 'What the server said'")
        s.check(pg.locator(".ac-fail .ac-detail").count() == 0 and pg.locator(".ac-fail .mono").count() == 0, "failed: no raw monospace error line outside it")
        said.locator("summary").click()
        s.check(said.locator("p").is_visible() and "monospace" not in said.locator("p").evaluate("e => getComputedStyle(e).fontFamily").lower() and len(said.locator("p").inner_text()) > 3,
                "failed: opened, the server's words are normal text: %r" % said.locator("p").inner_text()[:80])
        pg.screenshot(path=SHOTS + "test-apps-failed.png")
        pg.get_by_role("button", name="Run the agent as the same user").click()
        pg.wait_for_selector(".ac-where", timeout=10000)
        s.check(pg.locator(".ac-fail").count() == 0 and "On another machine" in pg.inner_text(".ac-page"), "failed: Run the agent as the same user takes back to the agent card")
        # the browser logs the server's expected 409 (a program that is gone cannot be joined) as a console error: not a page fault
        s.errors[:] = [e for e in s.errors if "409" not in e]

        # ---------- programs that stopped reporting: their own small group ----------
        import json, urllib.request
        agent_key = open(s.data + "/agent-key").read().strip()
        for i in range(4):
            req = urllib.request.Request(s.server + "/agent/sync", method="POST", data=json.dumps({"agent": "ghost-%d" % i, "app": "old-app-%d" % i, "host": "gone-host", "pid": 9000 + i, "requests": []}).encode(),
                                         headers={"X-Lupa-Agent-Key": agent_key, "Content-Type": "application/json"})
            urllib.request.urlopen(req).read()
        time.sleep(13)   # a program that has not reported for 10 seconds is not responding
        pg.goto(s.web + "#/connect"); pg.wait_for_selector(".ac-stale", timeout=15000)
        grp = pg.locator(".ac-stale")
        s.check(grp.locator("summary").inner_text().startswith("Not responding (4)") and grp.evaluate("e => e.open") is False, "stale: 4 programs, group 'Not responding (4)' is closed by default: %r" % grp.locator("summary").inner_text().replace("\n", " "))
        s.check(pg.locator(".ac-rows > div .ac-state", has_text="Not responding").count() == 0, "stale: they are no longer mixed into Connected now")
        pg.screenshot(path=SHOTS + "test-apps-stale-closed.png")
        grp.locator("summary").click()
        rows = grp.locator(".ac-row").all_inner_texts()
        s.check(len(rows) == 4 and all("Last seen " in r and "gone-host" in r for r in rows), "stale: opened, each row says when it was last seen: %r" % rows[0].replace("\n", " | "))
        pg.wait_for_timeout(4500)
        s.check(grp.evaluate("e => e.open") is True, "stale: stays open across the 4 second refresh")
        # three or fewer: open by default (answered by a made-up list so the count can be chosen)
        two = json.dumps([{"app": "a1", "agents": [{"agent": "x1", "host": "h", "pid": 1, "online": False, "lastSeen": "2020-01-02T03:04:05Z"}]}, {"app": "a2", "agents": [{"agent": "x2", "host": "h", "pid": 2, "online": False}]}])
        pg.route("**/apps", lambda r: r.fulfill(status=200, content_type="application/json", body=two, headers={"Access-Control-Allow-Origin": "*"}) if r.request.method == "GET" else r.continue_())
        pg.goto(s.web + "#/connect"); pg.reload(); pg.wait_for_selector(".ac-stale", timeout=15000)
        s.check(pg.locator(".ac-stale").evaluate("e => e.open") is True and "No program is responding now." in pg.inner_text(".ac-stale summary"), "stale: 2 programs, group is open, and says no program is responding")
        r = pg.locator(".ac-stale .ac-row").all_inner_texts()
        s.check("Last seen 2 Jan, " in r[0] and r[1].rstrip().endswith("Not responding"), "stale: a day other than today shows the date; without data it says only 'Not responding': %r" % r)
        pg.unroute("**/apps")

        # ---------- reader (can look, cannot change) ----------
        pg.evaluate("sessionStorage.clear()")
        s.sign_in(READER)
        pg.goto(s.web + "#/connect")
        pg.wait_for_selector(".ap-look", timeout=10000)
        pg.wait_for_selector(".ac-row", timeout=10000)
        s.check("You can only look." in pg.inner_text(".ap-look") and "needs the role Can look and change watches" in pg.inner_text(".ap-look"), "reader Apps page says: " + pg.inner_text(".ap-look"))
        s.check(pg.locator(".ac-row button", has_text="Disconnect").first.is_disabled(), "reader: Disconnect is off")
        s.check("You can only look, so Disconnect is off." in pg.inner_text(".ac-page"), "reader: the reason is written next to it")
        s.check(pg.get_by_role("button", name="Show key").is_disabled() and pg.get_by_role("button", name="Copy command").is_disabled(), "reader: Show key and Copy command are off")
        s.check("You can only look, so the key is not shown." in pg.inner_text(".ac-page") and "--key ••••••••••••" in pg.inner_text(".ac-page") and key not in pg.content(), "reader: the key is not in the page")
        # the server does not give a reader the list of programs: the card is one line, not a large empty box (D19)
        first = pg.locator(".ac-where.first")
        s.check(first.locator(".ac-none").count() == 0 and first.locator(".wo-lookonly").count() == 1, "reader: On this machine has no dashed empty box")
        s.check("Pick a program that is already running. Nothing restarts." in first.inner_text() and "You can only look, so connecting is off. Ask an administrator for the role Can look and change watches." in first.inner_text(), "reader: On this machine says what is off, in the board's words: %r" % first.inner_text().replace("\n", " | "))
        s.check(first.bounding_box()["height"] < 230, "reader: the card is a few lines, not a large box (%d px high)" % first.bounding_box()["height"])
        pg.screenshot(path=SHOTS + "test-viewonly-apps.png")
        asked = []
        pg.on("request", lambda r: asked.append(r.url) if "/discover" in r.url else None)
        pg.wait_for_timeout(5000)
        s.check(not asked and not [e for e in s.errors if "403" in e], "reader: the page does not ask for the list of programs")
    finally:
        try: os.killpg(demo.pid, signal.SIGTERM)
        except Exception: pass
    pg.screenshot(path="/tmp/react-connect.png")
    sys.exit(s.finish())
