import sys
from harness import Stack
import os
_n = os.getpid() % 400
with Stack(7625 + _n, 8085 + _n) as s:
    s.sign_in()
    s.check(s.page.locator("button.menubtn").count() == 1, "top bar has Menu")
    s.check(s.page.locator("#find").count() == 1, "top bar has search")
    s.page.wait_for_selector(".home .how", timeout=10000)
    s.check(s.page.locator(".home .hero h1").count() == 1 and s.page.locator(".home h2", has_text="How a watch works").count() == 1, "Home shows the hero and 'How a watch works'")
    s.check(s.page.locator("main").count() == 1 and s.page.locator("header.top").count() == 1 and s.page.locator("nav.rail").count() == 1, "landmarks: one <main>, the top bar is a <header>, the rail is a <nav>")
    s.page.set_viewport_size({"width": 720, "height": 900}); s.page.goto(s.web + "#/class/demo.OrderService"); s.page.wait_for_selector(".crow", timeout=15000)
    s.check(s.page.evaluate("document.documentElement.scrollWidth <= 720"), "720 px (200 percent zoom): the Code top bar does not scroll sideways")
    # ---- the chosen application survives a reload, and a link to a watch opens the application that owns it
    import subprocess, time
    from harness import BUILD
    second = subprocess.Popen(["java", "-cp", BUILD + "/demo", "demo.DemoApp"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    s.pids.append(second.pid)
    time.sleep(3)
    mine = [x for x in s.call("/discover")["processes"] if x["pid"] == second.pid]
    s.call("/discover", "POST", dict({"pid": second.pid, "app": "hjava"}, **({"host": mine[0]["host"]} if mine and mine[0].get("host") else {})))
    time.sleep(5)
    pg = s.page
    pg.set_viewport_size({"width": 1440, "height": 900}); pg.goto(s.web + "#/"); pg.wait_for_selector(".hostchip"); pg.wait_for_timeout(1500)
    chip = lambda: pg.inner_text(".hostchip").replace("\n", " ")
    s.check(chip().startswith("demo"), "first load: the first application, %r" % chip())
    pg.click(".hostchip"); pg.click(".hostmenu button:has-text('hjava')"); pg.wait_for_timeout(500)
    pg.reload(); pg.wait_for_selector(".hostchip"); pg.wait_for_timeout(1500)
    s.check(chip().startswith("hjava"), "a reload keeps the chosen application, %r" % chip())
    mine_demo = s.call("/probes", "POST", {"kind": "line", "line": 19, "expr": [], "app": "demo", "class": "demo.OrderService"})
    time.sleep(3)
    pg.goto(s.web + "#/class/demo.OrderService/" + mine_demo["id"]); pg.reload(); pg.wait_for_selector(".hostchip"); pg.wait_for_timeout(3500)
    s.check(chip().startswith("demo") and mine_demo["id"] in pg.evaluate("location.hash"), "a link to a demo watch opens demo, the chip says so, %r" % chip())
    other = s.call("/probes", "POST", {"kind": "line", "line": 26, "expr": [], "app": "hjava", "class": "demo.OrderService"})
    time.sleep(3)
    pg.evaluate("location.hash = '#/class/demo.OrderService/" + other["id"] + "'"); pg.wait_for_timeout(5000)
    s.check(chip().startswith("hjava"), "following a link to a hjava watch switches to hjava, %r" % chip())
    pg.evaluate("location.hash = '#/class/demo.OrderService/zzz999'"); pg.wait_for_timeout(5000)
    note = pg.inner_text("p.problem.bar")
    s.check("zzz999" in note and "There is no watch with the id" in note, "an unknown watch id is said in plain words: %r" % note)
    s.check(chip().startswith("hjava"), "and the chip does not change for it")
sys.exit(s.finish())
