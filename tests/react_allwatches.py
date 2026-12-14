"""Real-server test of the React All watches page: the groups of the board, Mine and Everyone, Stop selected,
Done (Show, Watch again, Remove), the view-only reader, and the narrow widths.
Run: cd tests && python3 react_allwatches.py   (ports are taken from the process id, so two runs do not meet)"""
import sys, time
from harness import Stack, READER

DANA = "danatoken_0123456789"
DEMO = "demo.OrderService"


def watch(s, line, token=None, **more):
    body = {"app": "demo", "class": DEMO, "kind": "line", "line": line, "expr": []}
    body.update(more)
    return s.call("/probes", "POST", body, **({"token": token} if token else {}))["id"]


SERVER = 7800 + __import__("os").getpid() % 150
with Stack(server_port=SERVER, web_port=SERVER + 400, extra_server_args=["--user", "dana:" + DANA]) as s:
    pg = s.page
    # five kinds of watch: three that collect (two of admin, one of dana), one that cannot start, three that will be finished
    a1 = watch(s, 11)
    a2 = watch(s, 14, endLine=15)
    d1 = watch(s, 17, token=DANA)
    bad = watch(s, 9999)
    never = watch(s, 12, ttl=3, when="order.quantity > 1000000")
    asked = watch(s, 18, maxHits=2)
    short = watch(s, 10, ttl=3)
    pg.wait_for_timeout(1500)
    s.sign_in()
    pg.goto(s.web + "#/all")
    pg.wait_for_selector(".aw-row", timeout=20000)

    # ---- the page of the board
    s.check(pg.inner_text("h1").startswith("All watches"), "title is All watches: %r" % pg.inner_text("h1"))
    s.check("This app only: demo" in pg.inner_text(".pagetitle"), "pill says This app only: demo")
    s.check("What is being watched in demo right now, grouped by what each one is doing." in pg.inner_text(".pagetitle"), "the lead line of the board")
    s.check(pg.locator(".placeitem.now", has_text="All watches").count() == 1, "Places has All watches selected")
    s.check(pg.locator(".shellcrumbs").inner_text().replace("\n", "").endswith("All watches"), "breadcrumb ends with All watches")
    s.check(pg.locator(".aw-look").count() == 0, "no view-only banner for a person who can change watches")
    pg.wait_for_function("document.querySelectorAll('.aw-group.g-bad .aw-row').length === 1", timeout=20000)
    s.check(pg.locator(".aw-group.g-got .aw-gt b").inner_text() == "Got values" and "Open one to see its runs next to the code." in pg.inner_text(".aw-group.g-got .aw-gt"), "group Got values with the board's line")
    s.check(pg.locator(".aw-group.g-bad .aw-gt b").inner_text() == "Could not start" and "Lupa could not put the watch in the app." in pg.inner_text(".aw-group.g-bad .aw-gt"), "group Could not start with the board's line")
    s.check("There is no code on line 9999." in pg.inner_text(".aw-group.g-bad .aw-row"), "the Could not start row says why (from the server): %r" % pg.inner_text(".aw-group.g-bad .aw-row").replace("\n", " "))
    s.check(pg.locator(".aw-group.g-bad .aw-row button", has_text="Open OrderService").count() == 1, "Could not start row offers Open OrderService")
    s.check(pg.locator(".aw-head").inner_text().replace("\n", " ") == "Watch What it did Started by Stops in", "column heads: %r" % pg.locator(".aw-head").inner_text())
    got = pg.locator(".aw-group.g-got .aw-row")
    pg.wait_for_function("document.querySelector('.aw-group.g-got') && /runs?, newest/.test(document.querySelector('.aw-group.g-got').innerText)", timeout=20000)
    first = got.first.inner_text()
    s.check("Line 11 in process" in pg.inner_text(".aw-group.g-got"), "a row is named like the board, by line and method: %r" % first.replace("\n", " | "))
    s.check(pg.locator(".aw-group.g-got .aw-row", has_text="Lines 14 to 15").count() + pg.locator(".aw-group.g-got .aw-row", has_text="Lines 14 to 15 in process").count() >= 1, "a block is named by its lines")
    s.check(got.count() == 3, "three watches are in Got values (%d)" % got.count())
    s.check("demo.OrderService" in first and "admin" in first and " min" in first, "row has class, who started it and Stops in")
    s.check(got.first.locator("button", has_text="Open in code").count() == 1, "row has Open in code")
    s.check("admin" in pg.inner_text(".aw-group.g-got") and "dana" in pg.inner_text(".aw-group.g-got"), "Started by shows both people")
    order = [t.split("\n")[-1] for t in got.all_inner_texts()]
    s.check(pg.locator(".aw-group.g-got .aw-by").all_inner_texts() == ["admin", "admin", "dana"], "per person: yours first, then the others: %r" % pg.locator(".aw-group.g-got .aw-by").all_inner_texts())
    s.check(pg.locator(".aw-pick input[type=checkbox]").count() >= 4 and pg.locator(".aw-sel").count() == 0, "checkboxes on the rows, no Stop bar before a choice")
    s.check("Everyone's watches in demo: 3 collecting, 1 could not start." in pg.inner_text(".aw-summary"), "summary: %r" % pg.inner_text(".aw-summary"))
    s.check("A line can have only one watch of yours." in pg.inner_text(".aw-summary"), "the one-watch-per-line rule is stated")
    s.check(pg.locator(".aw-seg button[aria-pressed=true]").inner_text() == "Everyone", "Everyone is pressed first")

    # ---- Mine and Everyone
    pg.click(".aw-seg button:has-text('Mine')")
    pg.wait_for_function("document.querySelectorAll('.aw-group.g-got .aw-row').length === 2")
    s.check("Your watches in demo: 2 collecting" in pg.inner_text(".aw-summary"), "Mine: %r" % pg.inner_text(".aw-summary"))
    s.check("dana" not in pg.inner_text(".aw-group.g-got"), "Mine hides the watch of the other person")
    pg.click(".aw-seg button:has-text('Everyone')")
    pg.wait_for_function("document.querySelectorAll('.aw-group.g-got .aw-row').length === 3")

    # ---- open in code
    got.last.locator("button", has_text="Open in code").click()
    pg.wait_for_selector(".cls", timeout=10000)
    s.check("class" in pg.evaluate("location.hash"), "Open in code goes to the class: %s" % pg.evaluate("location.hash"))
    pg.go_back()
    pg.wait_for_selector(".aw-row", timeout=10000)

    # ---- select two, Stop selected
    boxes = pg.locator(".aw-group.g-got .aw-pick")
    boxes.nth(0).click(); boxes.nth(2).click()
    pg.wait_for_selector(".aw-sel")
    s.check(pg.locator(".aw-sel b").inner_text() == "2 selected", "bar says 2 selected: %r" % pg.inner_text(".aw-sel"))
    s.check(pg.locator(".aw-sel button.primary").inner_text() == "Stop 2 selected", "button says Stop 2 selected")
    s.check("A watch of another person stops too; they are not told, it is only in History." in pg.inner_text(".aw-sel"), "the bar says what stopping does")
    s.check(pg.locator(".aw-sel button", has_text="Clear").count() == 1, "Clear is offered")
    pg.click(".aw-sel button:has-text('Clear')")
    s.check(pg.locator(".aw-sel").count() == 0, "Clear empties the choice")
    boxes.nth(0).click(); boxes.nth(2).click()
    ids = {p["id"] for p in s.call("/probes")}
    pg.click(".aw-sel button.primary")
    pg.wait_for_function("document.querySelectorAll('.aw-group.g-got .aw-row').length === 1", timeout=15000)
    left = {p["id"] for p in s.call("/probes")}
    s.check(len(ids - left) == 2, "two watches are gone from the server (%d before, %d after)" % (len(ids), len(left)))
    s.check(pg.locator(".aw-sel").count() == 0, "the bar is gone after stopping")

    # ---- Done
    pg.wait_for_selector(".aw-donebar", timeout=20000)
    pg.wait_for_function("document.querySelector('.aw-donebar b') && document.querySelector('.aw-donebar b').innerText.startsWith('Done (')", timeout=20000)
    pg.wait_for_function("/Done \\(3\\)/.test(document.querySelector('.aw-donebar').innerText)", timeout=20000)
    bar = pg.inner_text(".aw-donebar").replace("\n", " ")
    s.check(bar.startswith("Done (3)") and "never ran a line." in bar, "Done bar: %r" % bar)
    pg.click(".aw-donebar button:has-text('Show')")
    pg.wait_for_selector(".aw-group.g-done .aw-row")
    s.check("Showing only the finished watches. Hide them to see the" in pg.inner_text(".aw-summary"), "summary while Done is shown: %r" % pg.inner_text(".aw-summary"))
    s.check(pg.locator(".aw-group.g-got").count() == 0, "only finished watches are shown")
    text = pg.inner_text(".aw-group.g-done")
    s.check(text.count("Never ran in") >= 1, "a watch that never ran says so: %r" % text.replace("\n", " | ")[:400])
    s.check("Nothing reached the line while the condition order.quantity > 1000000 was true." in text, "the never-ran watch with a condition says why")
    s.check("Collected 2 runs, as asked" in text, "the watch that reached its limit says so")
    s.check("Watch again starts a new watch on line 18 with its own runs. The 2 runs stay under this finished watch until you remove it." in text, "limit watch: the board's explanation, with real numbers")
    s.check("There are no runs to open." in text, "never-ran watch: there are no runs to open")
    s.check(pg.locator(".aw-group.g-done .aw-row", has_text="Collected").locator("button", has_text="Open in code").count() == 1, "a finished watch with runs has Open in code")
    s.check(pg.locator(".aw-group.g-done .aw-row", has_text="Never ran").first.locator("button", has_text="Open in code").count() == 0, "a watch with no runs has no Open in code")
    s.check(pg.locator(".aw-group.g-done .aw-end").first.inner_text().startswith("ended "), "ended time is shown: %r" % pg.locator(".aw-group.g-done .aw-end").first.inner_text())
    n0 = len(s.call("/probes"))
    row = pg.locator(".aw-group.g-done .aw-row", has_text="Collected")
    row.locator("button", has_text="Watch again").click()
    pg.wait_for_selector(".cls", timeout=15000)
    now = s.call("/probes")
    s.check(any(p["line"] == 18 and p["id"] != asked for p in now), "Watch again started a new watch on line 18 on the server: %r" % [(p["id"], p["line"], p["status"]) for p in now])
    s.check("class" in pg.evaluate("location.hash"), "and opened it in code")
    pg.go_back(); pg.wait_for_selector(".aw-row", timeout=10000)
    if pg.locator(".aw-donebar").count():
        pg.click(".aw-donebar button:has-text('Show')")
    pg.wait_for_selector(".aw-group.g-done .aw-row")
    before = len(s.call("/probes"))
    pg.locator(".aw-group.g-done .aw-row", has_text="Never ran").first.locator("button", has_text="Remove").click()
    pg.wait_for_function("document.querySelectorAll('.aw-group.g-done .aw-row').length === 2", timeout=15000)
    s.check(len(s.call("/probes")) == before - 1, "Remove deleted one finished watch on the server")
    pg.click("button:has-text('Hide done')")
    pg.wait_for_selector(".aw-group.g-got")
    s.check(pg.locator(".aw-donebar").count() == 1, "Hide done brings the groups back")

    # ---- many watches: Show the next 40
    for i in range(45):
        watch(s, 10 + (i % 8), token=DANA)
    pg.goto(s.web + "#/all"); pg.reload()
    pg.wait_for_selector(".aw-more button", timeout=20000)
    s.check("Showing 40 of" in pg.inner_text(".aw-more"), "first page shows 40: %r" % pg.inner_text(".aw-more"))
    s.check(pg.locator(".aw-search").count() == 1, "with many watches a search box shows")
    pg.click(".aw-more button")
    s.check(pg.locator(".aw-group.g-got .aw-row").count() > 40, "Show the next 40 adds rows (%d)" % pg.locator(".aw-group.g-got .aw-row").count())
    pg.fill(".aw-search", "line 17")
    pg.wait_for_function("document.querySelectorAll('.aw-group.g-got .aw-row').length < 20")
    s.check(True, "search by line narrows the list")
    pg.fill(".aw-search", "nothing-like-this")
    s.check("No watch matches." in pg.inner_text(".aw-empty"), "empty text when nothing matches")
    pg.fill(".aw-search", "")

    # ---- narrow screens: no sideways scroll, the buttons are still there
    for width, height in ((1024, 800), (320, 700)):
        pg.set_viewport_size({"width": width, "height": height})
        pg.wait_for_timeout(400)
        wide = pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        s.check(wide <= 1, "%d px: no sideways scroll (%d px too wide)" % (width, wide))
        s.check(pg.locator(".aw-group.g-got .aw-row button", has_text="Open in code").first.is_visible(), "%d px: Open in code is visible" % width)
    pg.set_viewport_size({"width": 1440, "height": 900})

    # ---- the person who can only look
    pg.evaluate("sessionStorage.clear()")
    s.sign_in(READER)
    pg.goto(s.web + "#/all"); pg.reload()
    pg.wait_for_selector(".aw-row", timeout=20000)
    s.check("You can only look." in pg.inner_text(".aw-look") and "You can open any watch and read its values." in pg.inner_text(".aw-look"), "banner: %r" % pg.inner_text(".aw-look"))
    s.check(pg.locator(".lookpill").inner_text() == "Can only look", "the top bar has the pill Can only look")
    s.check(pg.locator(".aw-pick input").first.is_disabled(), "reader: the row boxes are off")
    s.check(pg.locator(".aw-sel.look button").is_disabled() and pg.locator(".aw-sel.look button").inner_text() == "Stop selected", "reader: the Stop selected button is off")
    s.check("You can only look, so Stop and Remove are off. Ask an administrator for the role Can look and change watches." in pg.inner_text(".aw-sel.look"), "reader: the reason is written next to it")
    s.check(pg.locator(".aw-group.g-got .aw-row button:not([disabled])", has_text="Open in code").count() >= 1, "reader can still open a watch")
    pg.locator(".aw-donebar button", has_text="Show").click()
    pg.wait_for_selector(".aw-group.g-done .aw-row")
    s.check(pg.locator(".aw-group.g-done .aw-row button", has_text="Remove").first.is_disabled() and pg.locator(".aw-group.g-done .aw-row button", has_text="Watch again").first.is_disabled(), "reader: Watch again and Remove are off")
    pg.screenshot(path="/tmp/react-allwatches.png")
first = s.finish()

# no program connected: the page names no empty application
with Stack(server_port=SERVER + 150, web_port=SERVER + 550, demo=False) as t:
    t.sign_in()
    t.page.goto(t.web + "#/all"); t.page.reload(); t.page.wait_for_selector("h1")
    t.page.wait_for_timeout(1500)
    text = t.page.inner_text(".pagemain")
    t.check("No program is connected yet, so there are no watches to show." in text and t.page.locator("button:has-text('Connect a program')").count() == 1, "no program: a clear state with the way to connect")
    t.check(not any(x in text for x in ("in :", "in yet", "none collecting", "Nobody is watching", "This app only")), "no program: no empty name anywhere: %r" % text.replace("\n", " | ")[:120])
    second = t.finish()
sys.exit(first or second)
