"""Chromium regression for History navigation; uses a running Vite app and stubbed HTTP.
Run: LUPA_SERVER=http://127.0.0.1:7500 npm run dev, then
python3 tests/react_history_route.py http://localhost:8080
Set PLAYWRIGHT_CHROMIUM to use a system Chromium instead of Playwright's build.
"""
import os
import sys
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

base = sys.argv[1].rstrip("/")
class_hash = "#/class/demo.OrderService"
responses = {
    "/me": {"name": "tester", "write": True, "allApplications": True},
    "/apps": [{"app": "demo", "agents": [{"online": True}]}],
    "/probes": [],
    "/source": {"found": True, "connected": True, "lines": ["class OrderService {", "    int count = 2;", "}"]},
    "/describe": {"found": True, "methods": []},
    "/classes": [],
    "/audit": [],
    "/settings/masking": {"names": [], "bodyNames": []},
}

with sync_playwright() as p:
    launch = {"executable_path": os.environ["PLAYWRIGHT_CHROMIUM"]} if "PLAYWRIGHT_CHROMIUM" in os.environ else {}
    browser = p.chromium.launch(**launch)
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.add_init_script("sessionStorage.setItem('lupa.session', 'history-fixture')")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def mock(route):
        path = urlparse(route.request.url).path
        if path in responses:
            route.fulfill(json=responses[path])
        else:
            route.continue_()

    page.route("**/*", mock)
    page.goto(base + class_hash)
    selected = page.locator(".crow[data-n='2']")
    selected.click()
    expect(page.locator(".crow.sel")).to_have_count(1)

    def open_history():
        page.get_by_role("button", name="Menu", exact=True).click()
        page.get_by_role("dialog", name="Menu").get_by_role("button", name="History").click()
        expect(page.locator(".hx-over")).to_be_visible()

    open_history()
    history_url = page.url
    assert "#/history" in history_url and history_url != base + class_hash, history_url
    page.keyboard.press("Escape")
    expect(page.locator(".hx-over")).to_have_count(0)
    expect(page.locator(".crow.sel")).to_have_count(1)
    assert page.url.endswith(class_hash)
    page.keyboard.press("Escape")
    expect(page.locator(".crow.sel")).to_have_count(0)

    open_history()
    page.go_back()
    expect(page.locator(".hx-over")).to_have_count(0)
    assert page.url.endswith(class_hash)
    page.go_forward()
    expect(page.locator(".hx-over")).to_be_visible()
    expect(page.get_by_role("dialog", name="Menu")).to_have_count(0)

    direct = browser.new_page(viewport={"width": 1440, "height": 900})
    direct.add_init_script("sessionStorage.setItem('lupa.session', 'history-fixture')")
    direct.route("**/*", mock)
    direct.goto(history_url)
    expect(direct.locator(".hx-over")).to_be_visible()
    direct.keyboard.press("Escape")
    expect(direct.locator(".hx-over")).to_have_count(0)
    expect(direct.locator(".crow[data-n='2']")).to_be_visible()
    assert direct.url.endswith(class_hash)
    assert not errors, errors
    browser.close()
    print("History Escape, preserved selection, Back/Forward and direct-link regression passed")
