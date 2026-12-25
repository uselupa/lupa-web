"""Real-server test of Home (hero, Pick up where you left off, How a watch works), the first-run Home and the sign-in screen.
Run: cd tests && python3 react_home.py   (server ports 7704/7705, web ports 8104/8105)"""
import sys, os
from harness import Stack
_n = os.getpid() % 300

def text(pg, sel): return pg.inner_text(sel)

with Stack(7704 + _n, 8104 + _n, demo=False) as s:
    pg = s.page
    # ---------- sign-in, first account ----------
    pg.goto(s.web); pg.wait_for_selector("text=Create the first account")
    s.check(pg.locator(".siterm").count() == 1 and "$ java -jar lupa-server.jar" in text(pg, ".siterm"), "first account: terminal box with the server line")
    s.check(pg.locator("input[aria-label='Lupa server address']").count() == 1, "server address stays reachable in a 'Server address' disclosure")
    s.check(pg.locator("summary").first.inner_text().startswith("Use an access token instead"), "the token link is the first disclosure")
    s.check(pg.evaluate("getComputedStyle(document.querySelector('.signin')).backgroundImage") == "none", "no glow background")
    s.check(pg.locator("main.signin").count() == 1, "sign-in is a <main> landmark")
    box = pg.locator(".sirow").bounding_box()
    s.check(abs(box["y"] + box["height"] / 2 - 450) < 12, "first account: the card row is centred vertically (centre %d of 900)" % (box["y"] + box["height"] / 2))
    s.check("the setup code" in text(pg, ".siterm") and "7K2M" not in text(pg, ".siterm") and "example" not in text(pg, ".siterm").lower(), "terminal box: the board's placeholder 'the setup code', no invented code")
    s.check("Your server prints its own code in this place." in text(pg, ".siterm") and text(pg, ".sitermhead") == "Terminal where you started the server", "terminal box: the board's heading and closing sentence")
    # a page served by Lupa itself (same address answers /session): no Server address field
    pg.route("**/session", lambda r: r.fulfill(status=200, content_type="application/json", body='{"firstAccountNeeded":true}') if r.request.method == "GET" else r.continue_())
    pg.add_init_script("if (sessionStorage.getItem('lupa.test.served')) localStorage.removeItem('lupa.server')")
    pg.evaluate("sessionStorage.setItem('lupa.test.served', '1'); localStorage.removeItem('lupa.server')")
    pg.reload(); pg.wait_for_selector("text=Create the first account"); pg.wait_for_timeout(600)
    s.check(pg.locator("details.siserver").count() == 0 and pg.locator("input[aria-label='Lupa server address']").count() == 0, "served by Lupa and reachable: no Server address field")
    pg.unroute("**/session")
    pg.evaluate("sessionStorage.removeItem('lupa.test.served'); localStorage.setItem('lupa.server', '%s')" % s.server)
    pg.reload(); pg.wait_for_selector("text=Create the first account")
    pg.fill("input[placeholder='Your name']", "admin"); pg.fill("input[placeholder='A password']", "x"); pg.fill("input[placeholder='From the server output']", "wrong-code")
    pg.click("button:has-text('Create account and sign in')"); pg.wait_for_selector("#si-err-code")
    s.check("the setup code is not right" in text(pg, "#si-err-code") and pg.locator("input[aria-invalid=true]").count() == 1, "wrong setup code: red text under the setup code field")
    pg.click(".siswitch .linkbtn")
    s.check(pg.locator("h1").inner_text() == "Sign in" and pg.locator(".siterm").count() == 0, "'Sign in' switches to the plain sign-in without terminal box")
    pg.click("summary >> nth=0"); pg.fill("input[autocomplete=off][type=password]", "nope"); pg.click("text=Sign in with the token")
    pg.wait_for_selector("#si-err-token")
    s.check("not accepted" in text(pg, "#si-err-token"), "wrong token: message under the token field")
    # unreachable server
    pg.fill("input[aria-label='Lupa server address']", "http://127.0.0.1:9")
    pg.fill("input[autocomplete=off][type=password]", "nope"); pg.click("text=Sign in with the token")
    pg.wait_for_selector("#si-err-token:has-text('Could not reach')", timeout=10000)
    s.check("http://127.0.0.1:9" in text(pg, "#si-err-token") and "server is running" in text(pg, "#si-err-token"), "unreachable server: says which address and to check it runs")
    pg.fill("input[aria-label='Lupa server address']", s.server)
    # wrong password: the server answers 401 (an account cannot be made here, the setup code goes to the server's own terminal), so the answer is simulated
    pg.reload(); pg.wait_for_selector("text=Create the first account")
    pg.route("**/session", lambda r: r.fulfill(status=401, content_type="application/json", body='{"error":"the name or the password is not right"}') if r.request.method == "POST" else r.continue_())
    pg.click(".siswitch .linkbtn"); pg.fill("input[placeholder='Your name']", "admin"); pg.fill("input[placeholder='A password']", "x"); pg.click("form >> button.primary >> nth=0")
    pg.wait_for_selector("#si-err-password")
    s.check("the name or the password is not right" == text(pg, "#si-err-password") and pg.locator("input[aria-invalid=true]").count() == 1, "wrong password: red text and outline on the password field")
    pg.unroute("**/session")
    s.errors.clear()
    s.sign_in()
    # ---------- first-run Home ----------
    pg.goto(s.web + "#/"); pg.wait_for_selector(".home.firstrun", timeout=10000)
    s.check("Connect a program to start" in text(pg, ".home h1"), "first run: heading 'Connect a program to start'")
    s.check(pg.locator(".home .finder").count() == 0, "first run: no search box in the hero")
    s.check("No program is connected yet" in text(pg, ".home .dashnote"), "first run: dashed note")
    rail = text(pg, ".rail")
    s.check("None yet." in rail and "The classes show here after you connect a program." in rail and "Classes in" not in rail, "first run: rail says 'None yet.' and the board's Classes sentence (%r)" % rail)
    s.check(pg.locator("main").count() == 1 and pg.locator("header.top").count() == 1 and pg.locator("nav.rail").count() == 1, "first run: <main>, <header> and rail <nav> landmarks")
    for path, word in (("requests", "Requests"), ("all", "All watches")):
        pg.goto(s.web + "#/" + path); pg.wait_for_selector("nav[aria-label=Places]"); pg.wait_for_timeout(800)
        body = text(pg, "main")
        s.check("No program" in body and "in :" not in body and "to  " not in body and "Loading" not in body, "first run: %s page prints no empty application name" % word)
    pg.goto(s.web + "#/")
    pg.click(".home button.primary"); pg.wait_for_function("location.hash.includes('connect')")
    s.check(True, "Connect a program goes to Apps and connect")
    sys.exit_code = s.finish()

with Stack(7705 + _n, 8105 + _n) as s:
    pg = s.page
    s.sign_in()
    for line in (19, 26):
        s.call("/probes", "POST", {"kind": "line", "line": line, "expr": [], "app": "demo", "class": "demo.OrderService"})
    pg.goto(s.web + "#/"); pg.wait_for_selector(".home .hero h1", timeout=10000)
    s.check(pg.locator(".home.firstrun").count() == 0, "program connected: normal Home")
    s.check("Which class do you suspect?" in text(pg, ".home h1"), "hero question")
    s.check("Lupa opens the real source. You pick lines. No new build and no restart." in text(pg, ".herorow"), "hero hint line")
    s.check(pg.locator(".herorow button", has_text="+ Connect another program").count() == 1, "+ Connect another program button")
    s.check(pg.locator(".guide").count() == 0, "no coach card")
    s.check(pg.locator(".home h2", has_text="How a watch works").count() == 1 and pg.locator(".how li").count() == 3, "How a watch works: three steps")
    s.check("Open a class and click a line, or drag over a block." in text(pg, ".how"), "step 1 text from the board")
    s.check("Last opened" not in text(pg, ".pickup"), "Pick up where you left off: no 'Last opened' before a class is opened")
    # D7: a method name finds methods of classes whose own name does not match
    pg.fill("#home-find", "process"); pg.wait_for_selector("#home-palette button", timeout=15000)
    pg.wait_for_function("document.querySelectorAll('#home-palette button').length > 0 && [...document.querySelectorAll('#home-palette b')].some(b => b.textContent.includes('process('))", timeout=20000)
    labels = [b.text_content() for b in pg.locator("#home-palette b").all()]
    s.check(any(l.startswith("OrderService.process(") for l in labels), "typing 'process' lists OrderService.process(...) although the class name does not match (%r)" % labels)
    pg.keyboard.press("Enter"); pg.wait_for_function("location.hash.includes('class/demo.OrderService')")
    s.check(True, "Enter on a method opens its class")
    pg.goto(s.web + "#/"); pg.wait_for_selector(".homecards")
    pg.goto(s.web + "#/class/demo.OrderService"); pg.wait_for_selector(".crow", timeout=15000)
    pg.goto(s.web + "#/"); pg.wait_for_selector(".pickup .pick", timeout=10000)
    # the page asks for the watches every four seconds, so the newest one can be a moment late
    pg.wait_for_function("document.querySelector('.pickup .pick').innerText.includes('line 26')", timeout=10000)
    t = text(pg, ".pickup .pick")
    s.check("OrderService" in t and "Last opened." in t and "Your watch on line 26" in t, "pick-up row: class, last opened, own newest watch (%r)" % t)
    pg.click(".pickup .pick"); pg.wait_for_function("location.hash.includes('class/demo.OrderService')")
    s.check(True, "pick-up row opens the class")
    pg.goto(s.web + "#/"); pg.wait_for_selector(".homecards")
    pg.click(".herorow button"); pg.wait_for_function("location.hash.includes('connect')")
    s.check(True, "+ Connect another program opens Apps and connect")
    # 320 px: nothing wider than the screen
    pg.set_viewport_size({"width": 320, "height": 640}); pg.goto(s.web + "#/"); pg.wait_for_selector(".home .hero h1")
    s.check(pg.evaluate("document.documentElement.scrollWidth <= 320"), "320 px: no sideways scroll on Home")
    sys.exit(s.finish() or getattr(sys, "exit_code", 0))
