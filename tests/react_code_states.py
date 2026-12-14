"""Real-browser test of the Code screen states (wave 2): a block watch with its notes, the keyboard on the lines,
a line selected by another screen, the Values panel under the code at 1024 px, the view-only sentence, and
the words for values Lupa could not show whole. Uses the harness: a real server, the demo program, the React app.

    python3 tests/react_code_states.py            # needs LUPA_JAR (default /tmp/ws/cors/cors-server.jar)
"""
import os, re, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import harness
from harness import Stack, READER

PORT = 20000 + os.getpid() % 10000
failures = 0
ORIGINAL_SOURCES = harness.SOURCES


def watch(s, body):
    body.update({"app": "demo", "expr": [], "ttl": 600})
    return s.call("/probes", "POST", body)["id"]


def rects_overlap(a, b):
    return a["top"] < b["bottom"] - 1 and b["top"] < a["bottom"] - 1 and a["left"] < b["right"] and b["left"] < a["right"]


with Stack(server_port=PORT, web_port=PORT + 10000) as s:
    s.sign_in()
    pg = s.page
    # ---- D4: a block watch. The card of the values coming in stays above line 10, the notes stay inside the code, nothing drops to the left edge
    block = watch(s, {"kind": "line", "class": "demo.OrderService", "line": 9, "endLine": 19})
    pg.goto(s.web + "#/class/demo.OrderService/" + block)
    pg.wait_for_selector(".crow", timeout=15000)
    try:
        pg.wait_for_selector(".vals .vgrid", timeout=40000)
    except Exception:
        pass
    pg.wait_for_timeout(1500)
    s.check(pg.locator(".vals .lbl:text('Coming in, before this block ran')").count() == 1, "the card 'Coming in, before this block ran' is shown")
    card = pg.evaluate("(() => { const r = document.querySelector('.under .vals').getBoundingClientRect(); return {top: r.top, bottom: r.bottom, left: r.left, right: r.right}; })()")
    inner = pg.evaluate("(() => { const r = document.querySelector('.under .vals .vgrid.vtop').getBoundingClientRect(); return {top: r.top, bottom: r.bottom}; })()")
    s.check(inner["bottom"] <= card["bottom"] + 1, "the table of values is inside its card (%.0f <= %.0f)" % (inner["bottom"], card["bottom"]))
    row10 = pg.evaluate("(() => { const r = document.querySelector('.crow[data-n=\"10\"]').getBoundingClientRect(); return {top: r.top, bottom: r.bottom, left: r.left, right: r.right}; })()")
    s.check(not rects_overlap(card, row10) and card["bottom"] <= row10["top"] + 1, "the card does not cover line 10 (card bottom %.0f, line 10 top %.0f)" % (card["bottom"], row10["top"]))
    cut = pg.evaluate("""(() => { const box = document.querySelector('.codebox').getBoundingClientRect(); const bad = [];
        document.querySelectorAll('.crow > .chips, .under .chips').forEach((c) => { const r = c.getBoundingClientRect(); if (r.width && r.right > box.right + 1) bad.push(c.textContent.slice(0, 30)); });
        return bad; })()""")
    s.check(cut == [], "no note of a line is cut at the right edge: %s" % cut)
    left = pg.evaluate("""(() => { const box = document.querySelector('.codebox').getBoundingClientRect(); const bad = [];
        document.querySelectorAll('.under .body').forEach((c) => { const r = c.getBoundingClientRect(); if (r.width && r.left < box.left + 60) bad.push(Math.round(r.left - box.left)); });
        return bad; })()""")
    s.check(left == [], "no note drops to the left edge under a line: %s" % left)
    s.check(pg.locator(".focal").count() == 0 and "Changed twice" not in pg.inner_text(".codebox"), "the dark pill is gone")
    s.check(pg.locator(".crow .chip:has-text('discount =')").count() >= 1, "the change of discount is on its line as a note")

    # ---- D16: the keyboard. Tab reaches a line, arrows move, Space selects, Shift+Down extends, Enter goes to the watch bar
    pg.goto(s.web + "#/class/demo.OrderService")
    pg.wait_for_selector(".crow", timeout=15000)
    pg.evaluate("document.querySelector('.filehead').setAttribute('tabindex','-1'); document.querySelector('.filehead').focus()")
    got = None
    for count in range(1, 30):
        pg.keyboard.press("Tab")
        if pg.evaluate("document.activeElement.classList.contains('crow')"):
            got = count
            break
    s.check(got is not None, "Tab reaches a line of code (%s presses)" % got)
    s.check(pg.evaluate("document.activeElement.getAttribute('role')") == "option", "a line is an option of the list of lines")
    for _ in range(4):
        pg.keyboard.press("ArrowDown")
    s.check(pg.evaluate("document.activeElement.dataset.n") == "5", "Down moves the focus to line 5")
    pg.keyboard.press("ArrowUp")
    s.check(pg.evaluate("document.activeElement.dataset.n") == "4", "Up moves it back to line 4")
    pg.keyboard.press(" ")
    s.check(pg.locator(".crow.sel").count() == 1 and pg.locator(".crow[aria-selected=true]").count() == 1, "Space selects the line")
    pg.keyboard.press("Shift+ArrowDown")
    s.check(pg.locator(".crow.sel").count() == 2, "Shift+Down extends the block")
    pg.keyboard.press("Escape")
    s.check(pg.locator(".crow.sel").count() == 0, "Esc clears the selection")
    pg.keyboard.press("ArrowDown")
    pg.keyboard.press("Enter")
    pg.wait_for_timeout(500)
    s.check(pg.locator(".crow.sel").count() == 1 and "is selected" in pg.inner_text(".linectl"), "Enter on a line selects it")
    s.check((pg.evaluate("document.activeElement.placeholder") or "").endswith("x == 0"), "Enter moves the focus to the watch bar")
    pg.keyboard.press("Escape")
    pg.wait_for_timeout(300)
    s.check(pg.evaluate("document.activeElement.classList.contains('crow')") and pg.locator(".linectl").count() == 0, "Esc in the watch bar goes back to the line")
    shown = pg.evaluate("(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle + ' ' + s.outlineWidth; })()")
    s.check(shown == "solid 2px", "the line in focus has a 2px ring (%s)" % shown)

    # ---- D1 support: a line another screen asks for opens selected, and nothing is started
    before = len(s.call("/probes"))
    pg.goto(s.web + "#/")
    pg.wait_for_selector("header.top")
    pg.evaluate("import('/src/focus.ts').then((m) => m.askFocus('demo.OrderService', 12))")
    pg.goto(s.web + "#/class/demo.OrderService")
    pg.wait_for_selector(".crow", timeout=15000)
    pg.wait_for_timeout(800)
    s.check(pg.locator(".crow.sel").count() == 1 and pg.evaluate("document.querySelector('.crow.sel').dataset.n") == "12", "the class opens with line 12 selected")
    s.check("Line 12 is selected." in pg.inner_text(".linectl") and "What do you want to watch?" in pg.inner_text(".linectl"), "the question is asked: Line 12 is selected. What do you want to watch?")
    s.check(len(s.call("/probes")) == before, "no watch was started")

    # ---- D8: at 1024 x 768 the Values panel is under the code, in view
    line = watch(s, {"kind": "line", "class": "demo.OrderService", "line": 12})
    pg.set_viewport_size({"width": 1024, "height": 768})
    pg.goto(s.web + "#/class/demo.OrderService/" + line)
    pg.wait_for_selector(".crow", timeout=15000)
    try:
        pg.wait_for_selector(".stepper", timeout=40000)
    except Exception:
        pass
    pg.wait_for_timeout(1000)
    top = pg.evaluate("document.querySelector('aside.values .ptitle').getBoundingClientRect().top")
    rows = pg.evaluate("(() => { const r = document.querySelector('aside.values .tree .trow, aside.values .tree .thead'); return r ? r.getBoundingClientRect().top : 9999; })()")
    s.check(top < 560, "the Values heading starts at %.0f px of 768" % top)
    s.check(rows < 768, "the first value starts in view at 1024 x 768 (top %.0f)" % rows)
    pg.set_viewport_size({"width": 1440, "height": 900})

    # ---- the words for values Lupa could not show whole (Values-limits)
    from_names = pg.evaluate("""(async () => { const m = await import('/src/ValueTree.tsx'); return [
        m.flagOf('x', '***', ['password']).word, m.flagOf('password', '***', ['Password']).note,
        m.flagOf('lines', 'PersistentBag(not read)', []).word, m.flagOf('h', '<unreadable>', []).word, m.flagOf('c', '<changed while it was read>', []).word,
        m.flagOf('o', 'Order@3f2a', []).word, m.flagOf('t', '"' + 'a'.repeat(200) + '..."', []).word, m.flagOf('t', '"' + 'a'.repeat(50) + '..."', []) === null,
        m.guess('0.125'), m.guess('SHIPPED'), m.guess('B'), m.guess('2026-12-13T04:15:02+01:00'), m.guess('true'), m.guess('7')]; })()""")
    s.check(from_names == ["hidden", "The name password is on the hidden names list. ", "never read", "never read", "try the next run", "depth limit", "cut after 200 characters", True,
                           "decimal number", "one of a fixed set", "one character", "date, zone", "yes or no", "guess: number"], "words for hidden, never read, depth limit, cut text and kinds: %s" % from_names)

    # ---- D19: someone who can only look: the sentence under the hidden note, and no watch buttons
    pg.context.clear_cookies()
    pg.goto(s.web)
    pg.evaluate("localStorage.clear(); sessionStorage.clear(); localStorage.setItem('lupa.server', '%s')" % s.server)
    s.sign_in(READER)
    pg.goto(s.web + "#/class/demo.OrderService/" + line)
    pg.wait_for_selector(".crow", timeout=15000)
    pg.wait_for_timeout(1500)
    s.check("Opening values here is recorded in History." in pg.inner_text("aside.values"), "view-only: 'Opening values here is recorded in History.' is in the Values panel")
    s.check(pg.locator(".linectl").count() == 0, "view-only: no watch question")
    pg.context.clear_cookies()
    pg.goto(s.web)
    pg.evaluate("localStorage.clear(); sessionStorage.clear(); localStorage.setItem('lupa.server', '%s')" % s.server)
    s.sign_in()
    pg.goto(s.web + "#/class/demo.OrderService/" + line)
    pg.wait_for_selector(".crow", timeout=15000)
    pg.wait_for_timeout(1000)
    s.check("recorded in History" not in pg.inner_text("aside.values"), "a person who can change watches does not see that sentence")
    failures = s.finish()

# ---- D1 support, a class whose source file the server does not have: the line still opens selected
empty = tempfile.mkdtemp(prefix="lupa-nosrc-")
harness.SOURCES = empty
with Stack(server_port=PORT + 1, web_port=PORT + 10001) as s:
    s.sign_in()
    pg = s.page
    before = len(s.call("/probes"))
    pg.goto(s.web + "#/")
    pg.wait_for_selector("header.top")
    pg.evaluate("import('/src/focus.ts').then((m) => m.askFocus('demo.OrderService', 12))")
    pg.goto(s.web + "#/class/demo.OrderService")
    pg.wait_for_selector(".crow", timeout=20000)
    pg.wait_for_timeout(1500)
    s.check("source file was not found" in pg.inner_text(".filehead"), "this server has no source for the class")
    s.check(pg.locator(".crow.sel").count() == 1 and pg.evaluate("document.querySelector('.crow.sel').dataset.n") == "12", "without source the class opens with line 12 selected")
    s.check("Line 12 is selected." in pg.inner_text(".linectl"), "and asks what to watch")
    s.check(len(s.call("/probes")) == before, "no watch was started")
    failures += s.finish()

# ---- wave3 code: a program that runs the watched code every 0.7 s, the Values panel follows it, the block tables, the marks, the contrast
FAST = """package demo;
public class FastDemo {
    public static void main(String[] a) throws Exception {
        OrderService svc = new OrderService();
        String[] c = {"C-1001", "VIP-7", "C-1002", "VIP-9"};
        for (long id = 1; ; id++) {
            svc.process(new Order(id, c[(int) (id % 4)], 40.0, (int) (id % 4) + 1));
            LambdaDemo.resolve("abc", "zzz");
            try { new CouponService().apply(new Order(id, "C-1", 40.0, 1), 50.0, " spring1O "); } catch (RuntimeException e) { }
            Thread.sleep(700);
        }
    }
}
"""
fast_dir = tempfile.mkdtemp(prefix="lupa-fast-")
os.makedirs(fast_dir + "/src/demo"); os.makedirs(fast_dir + "/out")
open(fast_dir + "/src/demo/FastDemo.java", "w").write(FAST)
subprocess.run(["javac", "-cp", harness.BUILD + "/demo", "-d", fast_dir + "/out", fast_dir + "/src/demo/FastDemo.java"], check=True, capture_output=True)
harness.SOURCES = ORIGINAL_SOURCES
CAP = re.compile(r"(Capture|Run) ([\d,]+) of ([\d,]+)")


def where(pg):
    m = CAP.search(pg.inner_text(".stepper .capline"))
    return (int(m.group(2).replace(",", "")), int(m.group(3).replace(",", ""))) if m else (0, 0)


def follow_for(s, pg, seconds, what):
    """Samples the stepper every second: the run on screen has to be the newest one every time, and the count has to grow."""
    seen, behind = [], []
    for _ in range(seconds):
        pg.wait_for_timeout(1000)
        at, of = where(pg)
        seen.append(of)
        if at != of:
            behind.append((at, of))
    s.check(not behind, "%s: the capture on screen was the newest one in all %d samples (behind: %s)" % (what, seconds, behind[:4]))
    s.check(seen[-1] - seen[0] >= seconds // 2, "%s: new runs kept arriving (%d to %d)" % (what, seen[0], seen[-1]))


with Stack(server_port=PORT + 2, web_port=PORT + 10002, demo=False) as s:
    drv = s._spawn(["java", "-cp", harness.BUILD + "/demo:" + fast_dir + "/out", "demo.FastDemo"])
    time.sleep(3)
    mine = [x for x in s.call("/discover")["processes"] if x["pid"] == drv.pid]
    body = {"pid": drv.pid, "app": "demo"}
    if mine and mine[0].get("host"):
        body["host"] = mine[0]["host"]
    s.call("/discover", "POST", body)
    time.sleep(3)
    s.sign_in()
    pg = s.page
    JS_CONTRAST = """(el) => { const lum = (c) => { const v = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
        const rgba = (t) => { const m = t.match(/[\\d.]+/g).map(Number); return { c: m.slice(0, 3), a: m.length > 3 ? m[3] : 1 }; };
        let bg = [255, 255, 255], stack = []; for (let n = el; n; n = n.parentElement) stack.push(getComputedStyle(n).backgroundColor);
        for (const t of stack.reverse()) { const q = rgba(t); if (q.a > 0) bg = bg.map((b, i) => Math.round(q.c[i] * q.a + b * (1 - q.a))); }
        const cs = getComputedStyle(el); const f = rgba(cs.color); const op = parseFloat(cs.opacity) * (f.a);
        const fg = f.c.map((x, i) => Math.round(x * op + bg[i] * (1 - op)));
        const a = lum(fg), b = lum(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }"""

    # (1) a line watch: the panel keeps following for 16 s while a run arrives every 0.7 s, until the person steps back by hand
    line = watch(s, {"kind": "line", "class": "demo.OrderService", "line": 12})
    pg.goto(s.web + "#/class/demo.OrderService/" + line)
    pg.wait_for_selector(".stepper .capline", timeout=40000)
    follow_for(s, pg, 16, "line watch every 0.7 s")
    s.check("Following the newest capture." in pg.inner_text(".stepper") and "Not following" not in pg.inner_text(".stepper"), "the panel says it is following the newest capture")
    pg.click(".stepbtns button:has-text('Earlier')")
    at0, of0 = where(pg)
    s.check(at0 == of0 - 1 or at0 < of0, "Earlier steps back by hand (capture %d of %d)" % (at0, of0))
    pg.wait_for_timeout(5000)
    at1, of1 = where(pg)
    s.check(at1 == at0 and of1 > of0 and "Not following the newest capture" in pg.inner_text(".stepper"), "after Earlier the panel stays on capture %d while runs arrive (%d of %d) and says it is not following" % (at0, at1, of1))
    pg.click(".stepbtns button:has-text('Newest')")
    s.check(where(pg)[0] == where(pg)[1], "Newest goes to the newest capture")
    follow_for(s, pg, 5, "after Newest")
    # a reload of the page opens on the newest again
    pg.reload()
    pg.wait_for_selector(".stepper .capline", timeout=40000)
    follow_for(s, pg, 4, "after a reload")
    # a run that arrives while the person looks at the oldest does not move them
    pg.click(".stepbtns button:has-text('Earlier')")
    for _ in range(3):
        if pg.locator(".stepbtns button:has-text('Earlier')").is_enabled():
            pg.click(".stepbtns button:has-text('Earlier')")
    kept = where(pg)[0]
    pg.wait_for_timeout(4000)
    s.check(where(pg)[0] == kept, "a person who stepped back to capture %d stays there" % kept)
    # (6) object identity hashes are not changes
    s.check(pg.evaluate("import('/src/describe.ts').then((m) => [m.canon('Node@3f2a'), m.canon('Node@91bc'), m.canon('Item@1a2b3c4d{qty=2}'), m.canon('a@b.c')])") == ["Node@", "Node@", "Item@{qty=2}", "a@b.c"], "identity hashes are the same value, an address like a@b.c is untouched")
    # (5) the switch is not on a line watch whose objects hold no objects
    s.check(pg.locator("button[role=switch][aria-label='Show only what changed']").count() == 0, "no 'Show only what changed' on a plain line watch")
    # (3) no '?' on the lines of the method that Lupa cannot judge, only the + with the hover
    marks = pg.evaluate("[...document.querySelectorAll('.crow.unsure')].filter((r) => { const g = r.querySelector('.gut'); return g && g.children.length === 0 && /[?]/.test(getComputedStyle(g, '::after').content); }).length")
    s.check(pg.locator(".crow.unsure").count() >= 5 and marks == 0, "%d lines of the method have no mark and none shows a '?' (found %d)" % (pg.locator(".crow.unsure").count(), marks))
    row = pg.locator(".crow.unsure").first
    row.hover()
    pg.wait_for_timeout(300)
    s.check(pg.evaluate("(r) => getComputedStyle(r.querySelector('.gut'), '::after').content", row.element_handle()) == '"+"', "hovering a line Lupa cannot judge shows the + mark")

    # (1, lambda) a block watch over the lambdas: the same, and the two tables of the board
    blk = watch(s, {"kind": "line", "class": "demo.LambdaDemo", "line": 12, "endLine": 24})
    pg.goto(s.web + "#/class/demo.LambdaDemo/" + blk)
    pg.wait_for_selector(".stepper .capline", timeout=40000)
    follow_for(s, pg, 16, "lambda block watch every 0.7 s")
    s.check("This is the newest run" in pg.inner_text(".stepper") and "Not following" not in pg.inner_text("aside.values"), "block panel: this is the newest run")
    text = pg.inner_text("aside.values")
    s.check(pg.locator("aside.values section.runtimes h3:text-is('Ran how many times')").count() == 1 and re.search(r"Line \d+ ran (once|\d+ times) in this run\.", text) is not None and re.search(r"Lines? [\d, and]+ never ran\.", text) is not None, "'Ran how many times' says how often the lambda lines ran and which never ran: %s" % re.sub(r"\s+", " ", pg.inner_text("section.runtimes"))[:160])
    heads = pg.eval_on_selector_all(".vtab [role=columnheader]", "els => els.map(e => e.textContent)")
    s.check(heads == ["Name", "Value", "Line it was read at"], "Values by line has the columns of the board: %s" % heads)
    rows = pg.eval_on_selector_all(".vtab .vrow:not(.vhead)", "els => els.map(e => [...e.children].map(c => c.textContent))")
    s.check(len(rows) >= 4 and all(re.match(r"^(before )?line \d+$", r[2]) for r in rows) and rows[0][0] == "hit", "rows are real values with the line each was read at: %s" % rows[:3])
    pg.wait_for_timeout(500)
    # the Values panel of a block watch of a whole method (OrderService 9 to 19), the other table
    blk2 = watch(s, {"kind": "line", "class": "demo.OrderService", "line": 9, "endLine": 19})
    pg.goto(s.web + "#/class/demo.OrderService/" + blk2)
    pg.wait_for_selector(".vtab .vrow", timeout=40000)
    rows = pg.eval_on_selector_all(".vtab .vrow:not(.vhead)", "els => els.map(e => [...e.children].map(c => c.textContent))")
    names = [r[0] for r in rows]
    s.check("subtotal" in names and "discount" in names and "total" in names and all(r[2].startswith("before line") for r in rows), "the block of OrderService lists subtotal, discount and total with 'before line N': %s" % rows[:4])
    s.check("Each value is what it was before that line ran." in pg.inner_text("aside.values") and pg.locator("section.runtimes").count() == 0, "no lambdas there, so no 'Ran how many times'")
    follow_for(s, pg, 6, "whole-method block watch")

    # (4) the note of an error on a long line is in view without scrolling the code sideways
    exc = watch(s, {"kind": "exception", "class": "demo.CouponService"})
    pg.set_viewport_size({"width": 1440, "height": 900})
    pg.goto(s.web + "#/class/demo.CouponService/" + exc)
    try:
        pg.wait_for_selector(".thrownote", timeout=40000)
    except Exception:
        pass
    pg.wait_for_timeout(1000)
    note = pg.evaluate("""(() => { const box = document.querySelector('.codebox'); const b = box.getBoundingClientRect(); const n = document.querySelector('.thrownote'); if (!n) return null;
        const r = n.getBoundingClientRect(); return { left: r.left - b.left, right: r.right - b.right, scroll: box.scrollLeft, text: n.textContent, wide: box.scrollWidth > box.clientWidth }; })()""")
    s.check(note is not None and note["right"] <= 0 and note["left"] >= 0 and "thrown here" in note["text"], "the error note is inside the code box without scrolling sideways (%s)" % note)

    # (7) contrast, dark and light, at 1440 and 1024
    pg.evaluate("document.querySelector('button.menubtn') && 0")
    for width in (1440, 1024):
        pg.set_viewport_size({"width": width, "height": 900})
        for theme in ("dark", "light"):
            pg.evaluate("document.documentElement.dataset.theme = '%s'" % theme)
            pg.goto(s.web + "#/class/demo.OrderService/" + blk2)
            pg.wait_for_selector(".crow", timeout=15000)
            pg.evaluate("document.documentElement.dataset.theme = '%s'" % theme)
            if pg.locator(".filehead button:has-text('Watch every error in this class')").count() and pg.locator(".filehead button:has-text('Watch every error in this class')").is_enabled():
                pg.click(".filehead button:has-text('Watch every error in this class')")
                pg.wait_for_selector(".filehead button:has-text('Errors are being caught')", timeout=15000)
            btn = pg.locator(".filehead button:has-text('Errors are being caught')").element_handle()
            ratio = pg.evaluate("[" + JS_CONTRAST + "][0]", btn)
            s.check(ratio >= 4.5, "'Errors are being caught' at %d px, %s: %.2f to 1" % (width, theme, ratio))
            pg.goto(s.web + "#/class/demo.OrderService/" + blk2)
            pg.wait_for_selector(".crow.skipped, .crow.ran", timeout=30000)
            pg.evaluate("document.documentElement.dataset.theme = '%s'" % theme)
            dim = pg.locator(".crow.skipped .src").count()
            worst = pg.evaluate("[(els) => Math.min(...els.map(" + JS_CONTRAST + "))][0]", pg.locator(".crow .src, .crow .src i").element_handles()[:400]) if pg.locator(".crow .src").count() else 99
            s.check(worst >= 4.5, "every piece of code, %d dimmed lines, at %d px, %s: lowest %.2f to 1" % (dim, width, theme, worst))
    failures += s.finish()
shutil_ok = __import__("shutil").rmtree(fast_dir, ignore_errors=True)
sys.exit(1 if failures else 0)
