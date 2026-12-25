"""Chromium fixture regression (skip); run with a locally running Vite app.

Usage: python3 tests/react_skip_code.py http://localhost:8080
"""
import os, shutil, sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

base = sys.argv[1].rstrip("/")
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("LUPA_CHROME") or shutil.which("chromium") or shutil.which("google-chrome"),args=["--no-sandbox"])
    for w,h in [(1440,900),(1024,768),(320,760)]:
        page=browser.new_page(viewport={"width":w,"height":h})
        page.add_init_script("sessionStorage.setItem('lupa.session', 'test-reader')")
        api={"/me":{"name":"reader","write":False},"/apps":[{"app":"demo","agents":[{"online":True}]}],"/probes":[],"/source":{"found":True,"file":"Order.java","lines":["// text","class Order {","  int cost = 12;","}"]},"/describe":{"methods":[]},"/settings/masking":{"names":[],"bodyNames":[],"shapes":{},"defaults":{"names":[],"bodyNames":[],"shapes":{}}},"/requests":[],"/classes":[],"/discover":{"processes":[]}}
        def respond(route):
            path = urlparse(route.request.url).path
            if path in api: route.fulfill(json=api[path])
            else: route.continue_()
        page.route("**/*",respond)
        errors=[]
        page.on("pageerror",lambda e: errors.append(str(e)))
        page.goto(base + "/#/class/demo.Order")
        page.locator(".crow").first.wait_for()
        page.wait_for_url("**/*app=demo")  # the page adds the application to the address
        url=page.url
        before = page.get_by_role("link", name="Skip to the code").bounding_box()
        assert before and before["y"] + before["height"] <= 0
        page.keyboard.press("Tab")
        assert page.evaluate("document.activeElement.textContent")=="Skip to the code"
        focused = page.get_by_role("link", name="Skip to the code").bounding_box()
        assert focused and focused["y"] >= 0
        page.keyboard.press("Enter")
        assert page.evaluate("document.activeElement.matches('.codebox [role=option]')")
        assert page.url==url
        page.keyboard.press("ArrowDown")
        page.wait_for_function("document.activeElement.dataset.n === '2'", timeout=3000)
        page.goto(base+"/#/")
        page.locator(".home").first.wait_for()
        assert page.get_by_text("Skip to the code",exact=True).count()==0
        assert not errors,errors
        print(f"PASS skip {w}x{h}",flush=True)
        page.close()
