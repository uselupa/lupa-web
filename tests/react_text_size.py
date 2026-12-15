"""Chromium fixture regression (size); run with a locally running Vite app.

Usage: python3 tests/react_text_size.py http://localhost:8080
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
        inspect="""() => Array.from(document.querySelectorAll('body *')).filter(e => e instanceof HTMLElement && e.getClientRects().length && (e.matches('input,textarea,select') || [...e.childNodes].some(n => n.nodeType===Node.TEXT_NODE && n.textContent.trim())) && !e.closest('.sr-only, .sr, [aria-hidden=true]')).map(e => [e.className, e.innerText?.slice(0,50), parseFloat(getComputedStyle(e).fontSize)]).filter(e => e[2]<13.99)"""
        for target in ["class","home","all","settings","connect"]:
            if target!="class":
                page.goto(base+{"home":"/#/","all":"/#/all","settings":"/#/settings","connect":"/#/connect"}[target])
                page.locator({"home":".home","all":".aw","settings":"#settings-page","connect":".ac-page"}[target]).wait_for()
            l=page.evaluate(inspect)
            assert not l,(w,target,l)
        assert not errors,errors
        print(f"PASS size {w}x{h}",flush=True)
        page.close()
