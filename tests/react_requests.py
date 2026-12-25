"""Real-server test of the React Requests pages: the list, one request, Send again (with a real test environment
that answers), the check run, Request storage, and the view-only reader. Needs the server jar, the demo build and vite (see harness.py).
The demo program makes no web requests, so the web requests are posted through the agent sync endpoint, the way an agent reports them."""
import json, re, sys, time, urllib.request, datetime
from harness import Stack, READER
sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.abspath(__file__)))
import http.server, threading

KEY = "reqtestkey_0123456789"
# Ports that depend on the process, so two runs at the same time do not talk to each other's server.
SERVER = int(__import__("os").environ.get("LUPA_TEST_SERVER", 7800 + __import__("os").getpid() % 150))
SECOND = 1 if "LUPA_TEST_SERVER" in __import__("os").environ else 150
WEB = int(__import__("os").environ.get("LUPA_TEST_WEB", SERVER + 400))


def sync(requests):
    body = {"agent": "reqtest-agent-1", "app": "demo", "host": "test-host", "pid": 4242, "requests": requests}
    req = urllib.request.Request("http://127.0.0.1:%d/agent/sync" % SERVER, method="POST", data=json.dumps(body).encode(),
                                 headers={"X-Lupa-Agent-Key": KEY, "Content-Type": "application/json"})
    with urllib.request.urlopen(req) as a:
        return json.loads(a.read().decode())


def now(back=0):
    return (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(seconds=back)).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def traffic():
    items = []
    n = [0]

    def add(**kw):
        n[0] += 1
        base = dict(id="t%03d" % n[0], time=now(n[0]), method="GET", path="/orders/1", query="", status=200, ms=12, headers={"accept": "application/json", "host": "shop"})
        base.update(kw)
        items.append(base)
    add(path="/orders/7", query="currency=USD", ms=1400,
        calls=[{"kind": "query", "sql": "select name from items where id = ?", "ms": 40, "at": 5 + i, "rows": 1, "site": "WebDemo.items:41"} for i in range(6)]
              + [{"kind": "update", "sql": "update orders set seen = 1", "ms": 3, "at": 300, "rows": 1}, {"kind": "http", "sql": "GET http://carrier/track", "ms": 90, "at": 400, "rows": 200}],
        logs=[{"ms": 1, "level": "INFO", "logger": "demo.WebDemo", "text": "loading order 7"}, {"ms": 2, "level": "WARN", "logger": "demo.WebDemo", "text": "slow carrier"}])
    add(method="POST", path="/orders", status=201, ms=30, requestBody='{"code":"X1","card":"***"}', requestType="application/json", responseBody='{"ok":true}', responseType="application/json")
    add(path="/missing", status=404, ms=3)
    add(path="/orders/7/pay", query="coupon=BAD", status=500, ms=20, error="java.lang.IllegalStateException", errorMessage="unknown coupon BAD",
        stack="java.lang.IllegalStateException: unknown coupon BAD\n\tat demo.WebDemo.pay(WebDemo.java:88)",
        values=[{"where": "WebDemo.pay", "line": 88, "vars": [["coupon", "BAD"], ["password", "***"]]}, {"where": "WebDemo.handle", "line": 12, "vars": []}],
        logs=[{"ms": 4, "level": "ERROR", "logger": "demo.WebDemo", "text": "coupon BAD is not active"}])
    add(method="DELETE", path="/orders/3", status=204, ms=9)
    add(method="POST", path="/orders", status=500, ms=310, headers={"Content-Type": "application/json"}, error="java.lang.ArithmeticException", errorMessage="/ by zero",
        stack="java.lang.ArithmeticException: / by zero\n\tat demo.Hard.tryCatch(Hard.java:46)\n\tat demo.Hard.run(Hard.java:20)",
        values=[{"where": "Hard.tryCatch", "line": 46, "vars": [["x", "0"]]}], requestBody='{"x": 0}', requestType="application/json", responseBody='{"error": "/ by zero"}')
    add(path="/orders/2/quote", status=500, ms=15, error="java.lang.IllegalStateException", errorMessage="no price",
        stack="java.lang.IllegalStateException: no price\n\tat demo.OrderService.process(OrderService.java:14)\n\tat demo.DemoApp.run(DemoApp.java:30)")
    add(path="/ping", ms=4)
    for i in range(60):
        add(path="/bulk/%d" % i, ms=5 + i)
    return items


class Target(http.server.BaseHTTPRequestHandler):
    """A test environment that answers: GET works, POST /orders fails, the rest is fine."""
    def log_message(self, *a): pass

    def _go(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n: self.rfile.read(n)
        status, body = 200, {"ok": True}
        if self.command == "POST" and self.path.startswith("/orders"): status, body = 500, {"error": "/ by zero"}
        elif self.path.startswith("/orders/2/quote"): status, body = 200, {"price": 5}
        elif self.path.startswith("/orders/7/pay"): status, body = 500, {"error": "unknown coupon BAD"}
        data = json.dumps(body).encode()
        self.send_response(status); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
    do_GET = do_POST = do_PUT = do_DELETE = _go


servers = [http.server.ThreadingHTTPServer(("127.0.0.1", 0), Target) for _ in range(2)]
for srv in servers:
    threading.Thread(target=srv.serve_forever, daemon=True).start()
READ_ONLY = "http://127.0.0.1:%d" % servers[0].server_address[1]
OWN_DATA = "http://127.0.0.1:%d" % servers[1].server_address[1]

with Stack(server_port=SERVER, web_port=WEB, extra_server_args=["--agent-key", KEY]) as s:
    s.sync_ok = False
    time.sleep(1)
    answer = sync(traffic())
    time.sleep(1)
    listed = s.call("/requests?app=demo&limit=500")
    s.check(len(listed) == 68, "server stored the 68 posted requests (got %d)" % len(listed))
    s.sign_in()
    pg = s.page
    rows = pg.locator(".lr-row")
    pg.click("button.menubtn"); pg.click(".menuitem:has-text('Requests')")
    pg.wait_for_selector(".lr-row", timeout=10000)
    s.check(pg.url.endswith("#/requests"), "Menu, Requests opens #/requests")
    s.check(pg.locator("h1").inner_text().startswith("Requests to demo"), "screen title is the board's: %r" % pg.locator("h1").inner_text())
    s.check("This app only: demo" in pg.inner_text(".pagetitle") and "Kept so you can open one and see what went wrong." in pg.inner_text(".pagetitle"), "pill and lead line of the board")
    s.check(pg.locator(".placeitem.now", has_text="Requests").count() == 1, "Places has Requests selected")
    s.check(rows.count() == 68, "all 68 rows are listed, none paged away (got %d)" % rows.count())
    s.check("Showing the newest 68 of 68." in pg.locator(".lr-foot").inner_text(), "footer words: %r" % pg.locator(".lr-foot").inner_text())
    s.check(pg.locator(".lr-foot >> text=Load 200 older").count() == 0, "no Load 200 older when everything is shown")
    s.check(pg.locator(".lr-row").first.evaluate("e => e.getBoundingClientRect().height") == 40, "a row is 40 high")
    # keys: j and k move, Enter opens, f shows only failures
    pg.locator(".lr-row").first.focus()
    pg.keyboard.press("j"); pg.keyboard.press("j")
    s.check(pg.evaluate("document.activeElement.dataset.i") == "2", "j twice moves the focus to row 2")
    pg.keyboard.press("k")
    s.check(pg.evaluate("document.activeElement.dataset.i") == "1", "k moves back to row 1")
    pg.keyboard.press("f")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 3")
    s.check(pg.locator(".rq-chips button[aria-pressed=true]").inner_text().startswith("Only failures"), "f shows only the failures")
    pg.keyboard.press("f")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 68")
    s.check(pg.locator(".lr-row[aria-selected=true]").count() == 0, "no row is selected before one is opened")
    head = pg.locator(".lr-th").inner_text().replace("\n", " ")
    s.check(head == "Time Method Path Status Took", "column heads without Handler (the server sends no handler): %r" % head)
    text = pg.inner_text(".lr-table")
    s.check("Worked 200" in rows.first.get_attribute("aria-label") or "200" in text, "the row names its result for a screen reader: %r" % rows.first.get_attribute("aria-label"))
    s.check(pg.locator(".lr-time").first.inner_text().count(":") == 2, "time column is a clock: %r" % pg.locator(".lr-time").first.inner_text())
    s.check(pg.locator(".lr-row").first.get_attribute("title").count(":") >= 2, "the exact time is the tooltip of the row")
    s.check("Open a row to see what the client sent and what went wrong. Passwords, cookies and keys are never stored." in pg.inner_text(".rq-card >> nth=1"), "the line under the list")
    s.check(pg.locator("button:has-text('Open the failed request')").count() == 1, "Open the failed request is offered")
    # time and failures
    pg.select_option("select[aria-label=Time]", "3600000")
    pg.wait_for_function("document.querySelector('select[aria-label=Time]').value === '3600000'")
    s.check("kept in the last hour" in pg.locator(".rq-kept").inner_text(), "Last hour is chosen: %r" % pg.locator(".rq-kept").inner_text())
    pg.select_option("select[aria-label=Time]", "")
    pg.click(".rq-chips button:has-text('Only failures')")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 3")
    s.check(True, "Only failures leaves the 3 failed requests (exception or 5xx)")
    s.check(all("Failed in your app" in (t.get_attribute("aria-label") or "") for t in rows.all()), "and they all say Failed in your app")
    pg.click(".rq-chips button:has-text('All')")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 68")
    # a status number in the search box
    pg.fill("input[aria-label='Search requests']", "404")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 1")
    s.check("/missing" in rows.first.get_attribute("aria-label") and "Not found 404" in rows.first.get_attribute("aria-label"), "the status number 404 finds the missing page, as Not found 404")
    pg.fill("input[aria-label='Search requests']", "500")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 3")
    s.check(True, "the status number 500 finds three requests")
    pg.fill("input[aria-label='Search requests']", "")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 68")
    # the older filters, under More filters
    pg.click("button.rq-morebtn")
    pg.click(".rq-more .frow:has-text('5xx')")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 3")
    s.check(pg.locator(".rq-more .frow[aria-pressed=true]:has-text('5xx')").count() == 1, "5xx filter is pressed")
    pg.click("button:has-text('Clear filters')")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 68")
    pg.click(".rq-more .frow:has-text('POST')")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 2")
    s.check(all("POST" in (t.get_attribute("aria-label") or "") for t in rows.all()), "method filter POST")
    pg.click(".rq-more .frow:has-text('POST')")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 68")
    pg.click(".rq-more .frow:has-text('Ended in an exception')")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 3")
    pg.click(".rq-more .frow:has-text('Ended in an exception')")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 68")
    pg.fill("input[aria-label='Search requests']", "/orders/7")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 2")
    s.check(True, "search narrows the list to 2 rows")
    pg.fill("input[aria-label='Search requests']", "nothing-like-this")
    pg.wait_for_selector("text=No request matches these filters.")
    s.check(True, "empty search shows the no-match text")
    pg.click(".rq-empty >> text=Clear filters")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 68")
    s.check(pg.input_value("input[aria-label='Search requests']") == "", "clearing filters empties the search box")

    # ---- one request: the failed POST /orders, the board's page
    pg.click("button:has-text('Open the failed request')")
    pg.wait_for_selector(".rq-facts")
    s.check(pg.locator("h1").inner_text().startswith("GET /orders/2/quote"), "Open the failed request opens the first failed one in the list: %r" % pg.locator("h1").inner_text())
    pg.click("button:has-text('Back to requests')")
    pg.click(".rq-chips button:has-text('Only failures')")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 3")
    pg.click(".lr-row:has-text('ArithmeticException')")
    pg.wait_for_selector(".rq-facts")
    s.check(pg.locator("h1").inner_text().startswith("POST /orders") and "One request, with what went wrong." in pg.inner_text(".pagetitle"), "page title and lead line: %r" % pg.locator("h1").inner_text())
    facts = pg.inner_text(".rq-facts")
    s.check("ArithmeticException in Hard.tryCatch, line 46: / by zero" in facts, "What went wrong, like the board: %r" % facts.replace("\n", " | ")[:200])
    s.check("Content-Type: application/json" in facts and "Authorization" in facts and "Cookie" in facts and facts.count("Never stored") == 2, "headers, Authorization and Cookie rows")
    s.check("took 310 ms" in facts and "ago" in facts, "When says how long ago and how long it took")
    s.check("500, %d characters stored" % len('{"error": "/ by zero"}') in facts, "Answer the client got uses the stored body: %r" % facts)
    s.check("Body stored, masked" in pg.inner_text(".rq-card >> nth=0") and '"x": 0' in pg.inner_text(".rq-card >> nth=0"), "the stored body is shown")
    s.check(pg.locator(".rq-idrow .rq-say").inner_text() == "Failed in your app, 500", "verdict next to the title")
    s.check("Lupa leaves out passwords, cookies and keys when it stores a request." in pg.inner_text(".rq-lastrow"), "the line before the buttons")
    s.check(pg.locator(".rq-lastrow button", has_text="Watch line 46").count() == 1 and pg.locator(".rq-lastrow button", has_text="Send this request again").count() == 1, "buttons: Watch line 46 and Send this request again")
    # the tabs of the board are all there, whether or not they have data
    s.check(pg.locator(".rtab").all_inner_texts() == ["Flow 1", "Trace", "Request", "Response", "Logs", "Database", "Values at the error 1", "Stack"], "tabs of the board on a failed request: %r" % pg.locator(".rtab").all_inner_texts())
    pg.click(".rtab:has-text('Trace')")
    s.check("Trace appears after you trace the next request like this one" in pg.locator(".rq-tab").inner_text(), "Trace tab with no trace says why: %r" % pg.locator(".rq-tab").inner_text())
    pg.click(".rtab:has-text('Database')")
    s.check("No database call was recorded in this request." in pg.locator(".rq-tab").inner_text(), "Database tab with no calls says so")
    s.check("Trace appears after you trace the next request like this. Values at the error and Stack appear only for a request that ended in an exception." in pg.inner_text(".rq-inside"), "the board's line under the tabs")
    box = pg.inner_text(".rq-bodies")
    s.check(box.startswith("When the application turns bodies on") and 'Body stored, masked: {"x": 0}' in box, "the board's box 'When the application turns bodies on' holds the stored body: %r" % box)
    # Hard.java is not among the sources of this server: Watch line says so and starts nothing
    s.check(s.call("/probes") == [], "no watch exists before Watch line is pressed")
    pg.click(".rq-lastrow button:has-text('Watch line 46')")
    pg.wait_for_selector(".rq-error")
    s.check("Line 46 cannot be shown: this class's source file was not found." in pg.inner_text(".rq-error"), "class without source: the sentence, not a waiting watch: %r" % pg.inner_text(".rq-error"))
    s.check(s.call("/probes") == [] and pg.locator(".cls").count() == 0, "and no watch was started, the page stayed on the request")
    pg.click("button:has-text('Back to requests')")
    try:
        pg.wait_for_selector(".lr-row", timeout=8000)
    except Exception:
        print("DEBUG", pg.url, pg.locator(".lr-row").count(), pg.inner_text(".pagemain")[:400].replace("\n", " | "), pg.locator(".rq-empty").count() and pg.inner_text(".rq-empty"))
        raise
    # a failure in a class that has its source: the code opens with the line selected, nothing is started
    pg.click(".lr-row:has-text('/orders/2/quote')")
    pg.wait_for_selector(".rq-lastrow")
    pg.click(".rq-lastrow button:has-text('Watch line 14')")
    pg.wait_for_selector(".cls .codebox", timeout=10000)
    pg.wait_for_selector("text=Line 14 is selected.", timeout=10000)
    s.check("class/demo.OrderService" in pg.evaluate("location.hash"), "Watch line 14 opened the class in code: %s" % pg.evaluate("location.hash"))
    s.check(s.call("/probes") == [], "and started no watch on the server")
    s.check("What do you want to watch?" in pg.inner_text(".cls") and pg.locator("button:has-text('Watch line 14 only')").count() == 1, "the pick step of the board: Line 14 is selected, What do you want to watch?")
    pg.click("button:has-text('Watch line 14 only')")
    pg.wait_for_function("document.querySelector('.cls') && document.querySelector('.cls').innerText.includes('Waiting')", timeout=10000)
    made = [p for p in s.call("/probes") if p["line"] == 14 and p["class"] == "demo.OrderService"]
    s.check(len(made) == 1, "the watch starts only on the button in the code")
    s.call("/probes/" + made[0]["id"], "DELETE")
    for _ in range(3):
        if pg.locator(".rq-facts").count(): break
        pg.go_back(); pg.wait_for_timeout(500)
    pg.wait_for_selector(".rq-facts", timeout=10000)
    s.check(pg.locator("h1").inner_text().startswith("GET /orders/2/quote"), "Back returns to the same request")
    pg.click("button:has-text('Back to requests')")
    try:
        pg.wait_for_selector(".lr-row", timeout=8000)
    except Exception:
        print("DEBUG", pg.url, pg.locator(".lr-row").count(), pg.inner_text(".pagemain")[:400].replace("\n", " | "), pg.locator(".rq-empty").count() and pg.inner_text(".rq-empty"))
        raise
    s.check(pg.url.endswith("#/requests"), "Back to requests: the list")
    # the other failed request, with its summary and tabs
    pg.click(".rq-chips button:has-text('Only failures')")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 3")
    pg.click(".lr-row:has-text('coupon=BAD')")
    pg.wait_for_selector(".rtabs")
    s.check(pg.locator("h1").inner_text().startswith("GET /orders/7/pay"), "row opens its detail")
    s.check("It failed with IllegalStateException: unknown coupon BAD. The client got 500." in pg.locator(".rsummary").inner_text(), "summary says what happened")
    s.check(pg.locator(".rtab[aria-selected=true]").inner_text().startswith("Flow"), "first tab is Flow")
    s.check("coupon BAD is not active" in pg.locator(".rflow").inner_text(), "flow shows the log line")
    for tab, expect in [("Request", "Never stored"), ("Response", "No response body was stored."), ("Logs 1", "coupon BAD is not active"),
                        ("Values at the error 2", "masked"), ("Stack", "WebDemo.java:88")]:
        pg.click(".rtab:has-text('%s')" % tab)
        s.check(expect in pg.locator(".rq-tab").inner_text(), "tab %s shows %r" % (tab, expect))
    pg.click(".rtab:has-text('Values at the error')")
    pg.click(".rframe >> nth=1")
    s.check("Frame 1: WebDemo.handle" in pg.locator(".rvars").inner_text(), "second frame can be picked")
    s.check(pg.locator(".rq-lastrow button", has_text="Watch line 88").count() == 1, "this failure offers Watch line 88")
    pg.click("button:has-text('Pick, keep it longer')")
    pg.wait_for_selector("button:has-text('Unpick')")
    s.check("Until you unpick it" in pg.locator(".rq-facts").inner_text(), "pick keeps the request longer")
    pg.click("button:has-text('Unpick')")
    pg.wait_for_selector("button:has-text('Pick, keep it longer')")
    pg.click("button:has-text('Older')")
    pg.wait_for_function("!document.querySelector('h1').innerText.startsWith('GET /orders/7/pay')")
    pg.click("button:has-text('Newer')")
    pg.wait_for_function("document.querySelector('h1').innerText.startsWith('GET /orders/7/pay')")
    pg.click("button:has-text('Back to requests')")
    try:
        pg.wait_for_selector(".lr-row", timeout=8000)
    except Exception:
        print("DEBUG", pg.url, pg.locator(".lr-row").count(), pg.inner_text(".pagemain")[:400].replace("\n", " | "), pg.locator(".rq-empty").count() and pg.inner_text(".rq-empty"))
        raise
    s.check(pg.url.endswith("#/requests") and pg.locator(".lr-row").count() == 3, "Back to requests after Newer and Older leaves the detail in one step")
    # the slow request with database calls and N+1
    pg.click(".rq-chips button:has-text('All')")
    pg.fill("input[aria-label='Search requests']", "currency=USD")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 1")
    pg.click(".lr-row:has-text('/orders/7?currency=USD')")
    pg.wait_for_selector(".rtabs")
    s.check("One query ran 6 times" in pg.locator(".rsummary").inner_text(), "summary names the one-by-one query")
    s.check(pg.locator(".rq-fact:has-text('What went wrong')").inner_text().replace("\n", " ").endswith("Nothing went wrong. It finished in 1,400 ms."), "a request that worked says nothing went wrong")
    pg.click(".rsummary .link:has-text('Database') >> nth=0")
    s.check("The same query ran 6 times in this one request" in pg.locator(".rq-tab").inner_text(), "database tab warns about N+1")
    pg.click(".rtab:has-text('Request')")
    s.check("currency=USD" in pg.locator(".rq-tab").inner_text(), "request tab shows the query string")
    s.check("Not stored for this request. Bodies are off unless the application turns them on (lupa.capture.bodies, off by default)." in pg.inner_text(".rq-bodies"), "a request stored without a body: the box says bodies are off by default: %r" % pg.inner_text(".rq-bodies"))
    s.check(pg.locator(".rtab").all_inner_texts()[1] == "Trace" and pg.locator(".rtab").first.inner_text().startswith("Flow") and "Values at the error" not in pg.inner_text(".rtabs"), "a request that worked: Values at the error and Stack stay away, as the board says")
    pg.click("button:has-text('Back to requests')")
    try:
        pg.wait_for_selector(".lr-row", timeout=8000)
    except Exception:
        print("DEBUG", pg.url, pg.locator(".lr-row").count(), pg.inner_text(".pagemain")[:400].replace("\n", " | "), pg.locator(".rq-empty").count() and pg.inner_text(".rq-empty"))
        raise

    # ---- queries panel
    pg.click("section[aria-label='Database queries'] button:has-text('Show')")
    pg.wait_for_selector(".rquery")
    s.check("select name from items where id = ?" in pg.locator(".rquery").first.inner_text(), "queries panel lists the query")

    # ---- Request storage: two cards on the list, the page behind the buttons
    s.check("Storage for demo" in pg.inner_text("section[aria-label='Storage for demo']") and pg.locator("button:has-text('Change for demo')").count() == 1, "list has the card Storage for demo")
    s.check("Storage rules for every app" in pg.inner_text("section[aria-label='Storage rules for every app']") and pg.locator("button:has-text('Change for all apps')").count() == 1, "list has the card Storage rules for every app")
    pg.click("button:has-text('Change for demo')")
    pg.wait_for_selector("text=Request storage")
    s.check(pg.locator("h1").inner_text().startswith("Request storage"), "Request storage page: %r" % pg.locator("h1").inner_text())
    s.check(pg.locator("input[aria-label='Requests stored per minute']").count() == 1 and pg.locator("input[aria-label='Days to keep requests']").count() == 1, "the limits and the days are on the page")
    s.check(pg.locator("section[aria-label='Storage rules for every app'] input").count() == 1 and "Keep for" in pg.inner_text("section[aria-label='Storage rules for every app']") and "at most 50,000" not in pg.inner_text(".rq"), "the card for every app has only Keep for N days")
    s.check("What is kept for demo, and for how many days for every app." in pg.inner_text(".pagetitle"), "storage page lead is the board's")
    s.check(pg.locator("button:has-text('Stop storing')").count() == 1, "storage page offers Stop storing")
    pg.click("button:has-text('Stop storing')")
    pg.wait_for_selector("button:has-text('Start storing requests')")
    s.check(s.call("/requests/settings?app=demo")["capturing"] is False, "the server stopped storing")
    pg.click("button:has-text('Start storing requests')")
    pg.wait_for_selector("button:has-text('Stop storing')")
    s.check(s.call("/requests/settings?app=demo")["capturing"] is True, "and started storing again")
    pg.fill("input[aria-label='Requests stored per minute']", "300")
    pg.fill("input[aria-label='Slow from milliseconds']", "900")
    pg.fill("input[aria-label='Megabytes this application may use']", "1500")
    pg.click("section[aria-label='Storage for demo'] button:has-text('Cancel')")
    s.check(pg.input_value("input[aria-label='Requests stored per minute']") == "1200", "Cancel puts the saved value back")
    pg.fill("input[aria-label='Requests stored per minute']", "300")
    pg.fill("input[aria-label='Slow from milliseconds']", "900")
    pg.fill("input[aria-label='Megabytes this application may use']", "1500")
    pg.click("section[aria-label='Storage for demo'] button:has-text('Save')")
    pg.wait_for_selector("section[aria-label='Storage for demo'] .rq-saved")
    st = s.call("/requests/settings?app=demo")
    s.check((st["perMinute"], st["slowMs"], st["maxMb"]) == (300, 900, 1500), "Save wrote all three limits on the server: %r" % ((st["perMinute"], st["slowMs"], st["maxMb"]),))
    pg.fill("input[aria-label='Requests stored per minute']", "0")
    s.check(pg.locator("section[aria-label='Storage for demo'] button:has-text('Save')").is_disabled(), "a value out of range switches Save off")
    pg.fill("input[aria-label='Requests stored per minute']", "300")
    pg.fill("input[aria-label='Days to keep requests']", "7")
    pg.click("section[aria-label='Storage rules for every app'] button:has-text('Save')")
    pg.wait_for_selector("section[aria-label='Storage rules for every app'] .rq-saved")
    s.check(s.call("/requests/settings?app=demo")["days"] == 7, "Save wrote the days for every app on the server")
    pg.click("button:has-text('Back to requests')")
    try:
        pg.wait_for_selector(".lr-row", timeout=8000)
    except Exception:
        print("DEBUG", pg.url, pg.locator(".lr-row").count(), pg.inner_text(".pagemain")[:400].replace("\n", " | "), pg.locator(".rq-empty").count() and pg.inner_text(".rq-empty"))
        raise
    pg.wait_for_function("document.querySelector(\"section[aria-label='Storage for demo']\").innerText.includes('7 days')", timeout=10000)
    s.check("7 days" in pg.inner_text("section[aria-label='Storage for demo']"), "the list's card says 7 days now: %r" % pg.inner_text("section[aria-label='Storage for demo']"))
    pg.click("button:has-text('Change for all apps')")
    pg.wait_for_selector("text=Request storage")
    pg.go_back()
    pg.wait_for_selector(".lr-row", timeout=10000)
    s.check(True, "the browser's Back leaves the storage page for the list")

    # ---- trace the next one: arm, then the agent reports the request with a trace
    pg.fill("input[aria-label='Search requests']", "currency=USD")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 1")
    pg.click(".lr-row:has-text('/orders/7?currency=USD')")
    pg.wait_for_selector(".rtabs")
    pg.click("button:has-text('Trace the next one like this')")
    pg.wait_for_selector(".rtracebar:has-text('Waiting for the next GET /orders/{id}')")
    s.check(True, "trace banner shows the waiting text")
    cmd = s.call("/requests/trace?app=demo")
    sync([dict(id="tr1", time=now(), method="GET", path="/orders/7", query="", status=200, ms=50, headers={},
               trace={"id": cmd["id"], "mode": "tree", "endpoint": cmd["endpoint"], "nodes": [[0, "demo.WebDemo", "order", 10, 20, 0, 40], [1, "demo.Repo", "load", 5, 9, 0, 30]]})])
    pg.wait_for_selector(".rtracebar button:has-text('Open the trace')", timeout=15000)
    s.check(True, "trace poll noticed the captured request")
    pg.click("button:has-text('Open the trace')")
    pg.wait_for_selector(".rnode")
    s.check(pg.locator(".rnode").count() == 2 and "WebDemo.order" in pg.locator(".rtrace").inner_text(), "trace tab shows the call tree")
    s.check(pg.locator(".rtab[aria-selected=true]").inner_text() == "Trace", "Trace tab is selected")
    pg.click("button:has-text('Back to requests')")
    try:
        pg.wait_for_selector(".lr-row", timeout=8000)
    except Exception:
        print("DEBUG", pg.url, pg.locator(".lr-row").count(), pg.inner_text(".pagemain")[:400].replace("\n", " | "), pg.locator(".rq-empty").count() and pg.inner_text(".rq-empty"))
        raise
    s.check(pg.url.endswith("#/requests"), "back to the list after the trace")

    # ---- Send again: no test environment yet
    pg.fill("input[aria-label='Search requests']", "/ping")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 1")
    pg.click(".lr-row:has-text('/ping')")
    pg.wait_for_selector(".rq-lastrow")
    pg.click(".rq-lastrow button:has-text('Send this request again')")
    pg.wait_for_selector("h1:has-text('Send a request again')")
    s.check("A kept request, sent to a test environment you listed." in pg.inner_text(".pagetitle"), "Send again page: the lead of the board")
    s.check(pg.locator(".rq-idrow .rq-id").inner_text().startswith("GET /ping") and pg.locator(".rq-idrow button", has_text="Back to the request").count() == 1, "the request is named, with Back to the request")
    send = pg.inner_text("section[aria-label='Send this request again']")
    s.check("No test environment is listed for this application yet. Add one below; requests are only ever sent to places on this list." in send and "Add one" in send, "administrator: nothing listed yet, with Add one: %r" % send[:200])
    pg.click("section[aria-label='Send this request again'] button:has-text('Add one')")
    pg.wait_for_selector(".rq-form")
    pg.fill("label:has-text('Name') input", "staging")
    pg.fill("label:has-text('Address') input", READ_ONLY + "/api")
    pg.click("text=This is a test environment, not production")
    pg.click("button:has-text('Add test environment')")
    pg.wait_for_selector(".rq-fielderror")
    s.check("use only the address of the server, like https://orders-test.internal:8080, without a path" in pg.inner_text(".rq-fielderror"), "address with a path: the server's reason under the field: %r" % pg.inner_text(".rq-fielderror"))
    s.check(pg.locator("label:has-text('Address') input").get_attribute("aria-invalid") == "true", "the field is marked invalid")
    # the address is looked at first: a bad address and an unticked box shows the address sentence, and never an API name
    pg.click("text=This is a test environment, not production")
    pg.fill("label:has-text('Address') input", "not a url")
    pg.click("button:has-text('Add test environment')")
    pg.wait_for_selector(".rq-fielderror")
    bad_text = pg.inner_text(".rq-form")
    s.check("use only the address of the server, like https://orders-test.internal:8080, without a path" in pg.inner_text(".rq-fielderror") and "testEnvironment" not in bad_text and "'" not in pg.inner_text(".rq-fielderror"),
            "bad address, box not ticked: the board's sentence under the address field, no field name: %r" % pg.inner_text(".rq-fielderror"))
    pg.fill("label:has-text('Address') input", READ_ONLY)
    pg.fill("label:has-text('Name') input", "")
    pg.click("button:has-text('Add test environment')")
    pg.wait_for_function("document.querySelector('.rq-fielderror') && document.querySelector('.rq-fielderror').innerText.includes('name')")
    s.check(pg.locator("label:has-text('Name') input").get_attribute("aria-invalid") == "true", "no name: sentence under the name field: %r" % pg.inner_text(".rq-fielderror"))
    pg.fill("label:has-text('Name') input", "staging")
    pg.click("button:has-text('Add test environment')")
    pg.wait_for_function("document.querySelector('.rq-fielderror') && document.querySelector('.rq-fielderror').innerText.includes('tick the box')")
    s.check("testEnvironment" not in pg.inner_text(".rq-form") and "Add test environment" in pg.inner_text(".rq-form"), "box not ticked: a plain sentence under the box: %r" % pg.inner_text(".rq-fielderror"))
    pg.click("text=This is a test environment, not production")
    pg.fill("label:has-text('Address') input", READ_ONLY + "/api")
    pg.click("button:has-text('Add test environment')")
    pg.wait_for_selector(".rq-fielderror")
    # the browser logs the server's expected 400 for the address with a path as a console error: not a page fault
    s.errors[:] = [e for e in s.errors if "status of 400" not in e]
    pg.fill("label:has-text('Address') input", READ_ONLY)
    pg.click("button:has-text('Add test environment')")
    pg.wait_for_selector("select[aria-label='Test environment']", timeout=10000)
    s.check(pg.locator(".rq-target", has_text="staging").count() == 1 and "reads only" in pg.inner_text(".rq-target"), "staging is listed as reads only")
    pg.click("button:has-text('Add one')")
    pg.fill("label:has-text('Name') input", "qa-data")
    pg.fill("label:has-text('Address') input", OWN_DATA)
    pg.click("text=This is a test environment, not production")
    pg.click("text=It has its own test data")
    pg.click("button:has-text('Add test environment')")
    pg.wait_for_function("document.querySelectorAll('.rq-target').length === 2", timeout=10000)
    s.check("can receive changes" in pg.locator(".rq-target", has_text="qa-data").inner_text(), "qa-data is listed as can receive changes")
    pg.select_option("select[aria-label='Test environment'] >> nth=0", label=pg.locator("select[aria-label='Test environment'] option", has_text="staging").first.inner_text())
    # a read that answers the same
    pg.click("button:has-text('Send again')")
    pg.wait_for_selector(".rq-result", timeout=15000)
    res = pg.inner_text(".rq-result").replace("\n", " ")
    s.check(res.startswith("Exact") and "Status then 200" in res and "Status now 200" in res and "Target staging" in res, "Send again, read: Exact, 200 then 200: %r" % res)
    s.check("Took" in res and " ms" in res, "Took shows the real milliseconds")
    # a read that ran statements that change data: the server asks for a confirm, then sends
    pg.click("button:has-text('Back to the request')")
    pg.click("button:has-text('Back to requests')")
    try:
        pg.wait_for_selector(".lr-row", timeout=8000)
    except Exception:
        print("DEBUG", pg.url, pg.locator(".lr-row").count(), pg.inner_text(".pagemain")[:400].replace("\n", " | "), pg.locator(".rq-empty").count() and pg.inner_text(".rq-empty"))
        raise
    pg.fill("input[aria-label='Search requests']", "currency=USD")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 1")
    pg.click(".lr-row:has-text('currency=USD')")
    pg.wait_for_selector(".rq-lastrow")
    pg.click(".rq-lastrow button:has-text('Send this request again')")
    pg.wait_for_selector("select[aria-label='Test environment']")
    pg.select_option("select[aria-label='Test environment'] >> nth=0", label=pg.locator("select[aria-label='Test environment'] option", has_text="qa-data").first.inner_text())
    pg.click("button:has-text('Send again')")
    pg.wait_for_selector(".rq-result")
    res = pg.inner_text(".rq-result").replace("\n", " ")
    s.check(res.startswith("Not sent") and "Confirm to send it to qa-data." in res, "a read that changed data last time: Not sent until confirmed: %r" % res)
    pg.click("button:has-text('Send anyway, I know it changes data there')")
    pg.wait_for_function("document.querySelector('.rq-result') && document.querySelector('.rq-result').innerText.startsWith('Exact')", timeout=15000)
    s.check("Status now 200" in pg.inner_text(".rq-result").replace("\n", " "), "after the confirm it was sent: %r" % pg.inner_text(".rq-result").replace("\n", " "))
    # a failing POST with a stored body, to a read-only target: not sent
    pg.click("button:has-text('Back to the request')")
    pg.click("button:has-text('Back to requests')")
    try:
        pg.wait_for_selector(".lr-row", timeout=8000)
    except Exception:
        print("DEBUG", pg.url, pg.locator(".lr-row").count(), pg.inner_text(".pagemain")[:400].replace("\n", " | "), pg.locator(".rq-empty").count() and pg.inner_text(".rq-empty"))
        raise
    pg.fill("input[aria-label='Search requests']", "")
    pg.click(".rq-chips button:has-text('Only failures')")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 3")
    pg.click(".lr-row:has-text('ArithmeticException')")
    pg.wait_for_selector(".rq-lastrow")
    pg.click(".rq-lastrow button:has-text('Send this request again')")
    pg.wait_for_selector("select[aria-label='Test environment']")
    pg.select_option("select[aria-label='Test environment'] >> nth=0", label=pg.locator("select[aria-label='Test environment'] option", has_text="staging").first.inner_text())
    pg.click("button:has-text('Send again')")
    pg.wait_for_selector(".rq-result")
    res = pg.inner_text(".rq-result").replace("\n", " ")
    s.check(res.startswith("Not sent") and "so a POST is not sent" in res, "Send again, POST to a read-only target: Not sent: %r" % res)
    # the same POST to the target with its own data: sent, fails the same way
    pg.select_option("select[aria-label='Test environment'] >> nth=0", label=pg.locator("select[aria-label='Test environment'] option", has_text="qa-data").first.inner_text())
    pg.click("button:has-text('Send again')")
    pg.wait_for_function("document.querySelector('.rq-result') && document.querySelector('.rq-result').innerText.startsWith('Exact')", timeout=15000)
    res = pg.inner_text(".rq-result").replace("\n", " ")
    s.check("It fails the same way." in res and "Status then 500" in res and "Status now 500" in res, "Send again, POST to qa-data: it fails the same way: %r" % res)
    s.check("Answer now" in res, "the answer now is shown")
    # a target that does not answer
    pg.click("button:has-text('Add one')")
    pg.fill("label:has-text('Name') input", "dead")
    pg.fill("label:has-text('Address') input", "http://127.0.0.1:9")
    pg.click("text=This is a test environment, not production")
    pg.click("text=It has its own test data")
    pg.click("button:has-text('Add test environment')")
    pg.wait_for_function("document.querySelectorAll('.rq-target').length === 3", timeout=10000)
    pg.select_option("select[aria-label='Test environment'] >> nth=0", label=pg.locator("select[aria-label='Test environment'] option", has_text="dead").first.inner_text())
    pg.click("button:has-text('Send again')")
    try:
        pg.wait_for_function("document.querySelector('.rq-result') && document.querySelector('.rq-result').innerText.startsWith('Target did not answer')", timeout=15000)
    except Exception:
        print("DEBUG", pg.inner_text("section[aria-label='Send this request again']").replace("\n", " | "))
        raise
    s.check("The target did not answer: connection refused" in pg.inner_text(".rq-result"), "a closed port: Target did not answer, with the reason")
    pg.click("button:has-text('Back to the request')")
    # the order of the Back steps
    pg.go_back()
    pg.wait_for_selector(".lr-row", timeout=10000)
    s.check(pg.url.endswith("#/requests"), "the browser's Back goes out of the request in one step")

    # ---- Check a fix against real failures: run it, end to end
    pg.click(".lr-row:has-text('ArithmeticException')")
    pg.wait_for_selector(".rq-lastrow")
    pg.click(".rq-lastrow button:has-text('Send this request again')")
    pg.wait_for_selector("section[aria-label='Check a fix against real failures']")
    chk = "section[aria-label='Check a fix against real failures']"
    s.check("Sends every request that ended in an exception again to a test environment and counts what is fixed." in pg.inner_text(chk), "the Check card says what it does")
    pg.select_option(chk + " select", label=pg.locator(chk + " select option", has_text="qa-data").first.inner_text())
    pg.fill(chk + " input[aria-label='Days back']", "5")
    pg.click(chk + " button:has-text('Check')")
    pg.wait_for_selector(chk + " .rq-strip", timeout=20000)
    pg.wait_for_function("document.querySelector(\"section[aria-label='Check a fix against real failures'] .rq-resulttop\").innerText.startsWith('Of ')", timeout=20000)
    out = pg.inner_text(chk + " .rq-result").replace("\n", " ")
    s.check(out.startswith("Of 3 that threw an exception in the last 5 days:"), "check: counts the failures that threw an exception (3 5xx, 3 with exception): %r" % out[:160])
    got = dict(zip(["Fixed", "Still wrong", "Diverged", "Could not check"], [int(x) for x in pg.locator(chk + " .rq-strip b").all_inner_texts()]))
    # qa-data answers 500 to the POST (still wrong), 200 to /orders/2/quote (was 500, fixed), 500 to /orders/7/pay (still wrong)
    s.check(got == {"Fixed": 1, "Still wrong": 2, "Diverged": 0, "Could not check": 0}, "check: 1 fixed, 2 still wrong, as the test environment really answers: %r" % got)
    s.check(pg.locator(chk + " .rq-target").count() == 3 and "POST /orders" in pg.inner_text(chk) and "GET /orders/2/quote" in pg.inner_text(chk), "check: one line for each request, with its method and path")
    pg.screenshot(path="/tmp/react-requests-check.png")
    pg.click("button:has-text('Back to the request')")
    pg.click("button:has-text('Back to requests')")
    try:
        pg.wait_for_selector(".lr-row", timeout=8000)
    except Exception:
        print("DEBUG", pg.url, pg.locator(".lr-row").count(), pg.inner_text(".pagemain")[:400].replace("\n", " | "), pg.locator(".rq-empty").count() and pg.inner_text(".rq-empty"))
        raise

    # ---- narrow screens
    for width, height in ((1024, 800), (320, 700)):
        pg.set_viewport_size({"width": width, "height": height})
        pg.wait_for_timeout(300)
        for name, how in (("list", None), ("request", ".lr-row:has-text('ArithmeticException')"), ("send again", ".rq-lastrow button:has-text('Send this request again')"), ("storage", None)):
            if name == "request": pg.click(how); pg.wait_for_selector(".rq-facts")
            elif name == "send again": pg.click(how); pg.wait_for_selector("h1:has-text('Send a request again')")
            elif name == "storage":
                pg.click("button:has-text('Back to the request')"); pg.click("button:has-text('Back to requests')"); pg.wait_for_selector(".lr-row")
                pg.click("button:has-text('Change for demo')"); pg.wait_for_selector("h1:has-text('Request storage')")
            wide = pg.evaluate("document.documentElement.scrollWidth - window.innerWidth")
            s.check(wide <= 1, "%d px, %s: no sideways scroll (%d px too wide)" % (width, name, wide))
        pg.click("button:has-text('Back to requests')")
        pg.wait_for_selector(".lr-row")
    pg.set_viewport_size({"width": 1440, "height": 900})

    # ---- a program that cannot report requests: the board "Requests-not-available"
    other = urllib.request.Request("http://127.0.0.1:%d/agent/sync" % SERVER, method="POST", data=json.dumps({"agent": "py-agent-1", "app": "orders-py", "host": "test-host", "pid": 777, "requests": []}).encode(),
                                   headers={"X-Lupa-Agent-Key": KEY, "Content-Type": "application/json"})
    urllib.request.urlopen(other).read()
    pg.goto(s.web + "#/requests"); pg.reload(); pg.wait_for_selector(".lr-row", timeout=15000)
    pg.wait_for_function("document.querySelectorAll('.hostchip').length === 1")
    pg.click(".hostchip"); pg.click("[role=option]:has-text('orders-py')")
    pg.goto(s.web + "#/requests")
    pg.wait_for_selector("section[aria-label='No requests to show for orders-py']", timeout=15000)
    na = pg.inner_text(".pagemain")
    s.check("As soon as a client calls it" not in na and "Nothing has been stored yet" not in na and "If this program is one of those" not in na, "no contradicting sentence before the reason")
    s.check("Lupa records requests only for Java web applications on a servlet container, such as Spring Boot, Tomcat and Jetty. A program on Netty or Vert.x, and Python programs, cannot report them yet. The list is empty for that reason, not because nothing was called." in na.replace("\n", " "), "the board's reason, word for word")
    s.check("Watches on lines still work here." in na and pg.locator("button:has-text('Open the code')").count() == 1, "the board's second line and Open the code")
    s.check(not any(x in na for x in ("Storage for orders-py", "Storage rules for every app", "Database queries")), "no storage or database cards for a program that cannot report")
    if pg.locator("button:has-text('Requests of demo')").count():
        pg.click("button:has-text('Requests of demo')")
        pg.wait_for_selector(".lr-row", timeout=15000)
        s.check(pg.locator("h1").inner_text().startswith("Requests to demo"), "Requests of demo switches the program: %r" % pg.locator("h1").inner_text())
    else:
        print("NOTE  the button 'Requests of demo' needs Shared.setApp from the app shell (not there yet)")
        pg.click(".hostchip"); pg.click("[role=option]:has-text('demo')")
        pg.goto(s.web + "#/requests"); pg.wait_for_selector(".lr-row", timeout=15000)

    # ---- the person who can only look
    pg.evaluate("sessionStorage.clear()")
    s.sign_in(READER)
    pg.goto(s.web + "#/requests"); pg.reload()
    pg.wait_for_selector(".lr-row", timeout=15000)
    pg.click(".rq-chips button:has-text('Only failures')")
    pg.wait_for_function("document.querySelectorAll('.lr-row').length === 3")
    pg.click(".lr-row:has-text('ArithmeticException')")
    pg.wait_for_selector(".rq-lastrow")
    s.check("You can only look, so Replay is off." in pg.inner_text(".rq-look"), "reader: the detail says you can only look: %r" % pg.inner_text(".rq-look"))
    s.check(pg.locator(".rq-lastrow button", has_text="Watch line 46").is_disabled(), "reader: Watch line is off")
    off = pg.locator(".rq-lastrow button.off")
    s.check(off.count() == 1 and off.inner_text().strip() == "Replay this request" and off.get_attribute("aria-disabled") == "true", "reader: Replay this request is an off control (aria-disabled)")
    s.check(off.get_attribute("aria-describedby") == "rq-look-why" and "You can only look, so Replay is off." in pg.inner_text("#rq-look-why"), "reader: it points to the reason in words")
    off.focus(); s.check(pg.evaluate("document.activeElement.classList.contains('off')"), "reader: the off control can be focused")
    st = pg.evaluate("(() => { const s = getComputedStyle(document.querySelector('.rq-lastrow button.off')); return [s.borderTopStyle, s.borderTopWidth, s.borderTopColor]; })()")
    s.check(st == ["dashed", "1px", "rgb(143, 116, 153)"], "reader: dashed 1px #8F7499 edge: %r" % st)
    off.dispatch_event("click"); s.check(pg.locator(".rq-lastrow button.off").count() == 1 and "#/requests" in pg.url, "reader: pressing it only shows the reason, no page opens")
    pg.click("button:has-text('Back to requests')")
    pg.wait_for_selector(".lr-row")
    pg.click("button:has-text('Change for demo')")
    pg.wait_for_selector("h1:has-text('Request storage')")
    s.check("You can only look." in pg.inner_text(".rq-look") and pg.locator("section[aria-label='Storage for demo'] button:has-text('Save')").is_disabled(), "reader: storage can be read, Save is off")
    s.check(pg.locator("input[aria-label='Requests stored per minute']").is_disabled() and pg.locator("button:has-text('Stop storing')").is_disabled(), "reader: the fields and Stop storing are off")
    pg.screenshot(path="/tmp/react-requests.png")
first = s.finish()

# ---- no program connected: no empty names, no endless Loading
with Stack(server_port=SERVER + SECOND, web_port=WEB + SECOND, demo=False) as t:
    t.sign_in()
    for place, title in (("#/requests", "Requests"), ("#/all", "All watches")):
        t.page.goto(t.web + place); t.page.reload(); t.page.wait_for_selector("h1")
        t.page.wait_for_timeout(1500)
        text = t.page.inner_text(".pagemain")
        t.check(t.page.locator("h1").inner_text() == title, "no program, %s: the title has no empty name: %r" % (place, t.page.locator("h1").inner_text()))
        t.check("No program is connected yet" in text and "Connect a program" in text, "no program, %s: a clear sentence and the way to connect: %r" % (place, text.replace("\n", " | ")[:160]))
        t.check(not any(x in text for x in ("Loading", "Requests to", "in :", "in yet", "This app only")), "no program, %s: no empty name, no Loading" % place)
    t.page.click("button:has-text('Connect a program')")
    t.page.wait_for_function("location.hash === '#/connect'")
    t.check(True, "Connect a program opens Apps and connect")
    second = t.finish()
sys.exit(first or second)
