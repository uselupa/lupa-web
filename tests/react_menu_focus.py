"""Run the real React app with a stub API: python3 tests/react_menu_focus.py.

Requires npm ci and Playwright Chromium. CHROME_PATH can select an installed browser.
"""
import os
from pathlib import Path
import shutil
import socket
import subprocess
import time
from urllib.parse import urlsplit
from urllib.request import urlopen

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
with socket.socket() as listener:
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
base = f"http://127.0.0.1:{port}"

vite = ROOT / "node_modules" / ".bin" / "vite"
if not vite.exists():
    vite = ROOT / "apps" / "web" / "node_modules" / ".bin" / "vite"
server = subprocess.Popen(
    [str(vite), "--host", "127.0.0.1", "--port", str(port), "--strictPort"],
    cwd=ROOT / "apps" / "web",
)
try:
    for _ in range(50):
        try:
            with urlopen(base, timeout=0.5):
                break
        except OSError:
            if server.poll() is not None:
                raise RuntimeError("Vite failed to start") from None
            time.sleep(0.1)
    else:
        raise RuntimeError("Vite did not answer on loopback")
    with sync_playwright() as pw:
        chrome = os.environ.get("CHROME_PATH") or shutil.which("google-chrome")
        options = {"executable_path": chrome} if chrome else {}
        browser = pw.chromium.launch(**options)
        pages = {
            "/me": {"name": "Fixture user", "write": True},
            "/apps": [{"app": "demo", "agents": [{"online": True, "host": "fixture"}]}],
            "/probes": [],
            "/settings/masking": {
                "names": [], "bodyNames": [], "shapes": {},
                "defaults": {"names": [], "bodyNames": [], "shapes": {}},
            },
        }
        for width in (1440, 390):
            page = browser.new_page(viewport={"width": width, "height": 900})
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.add_init_script("sessionStorage.setItem('lupa.session', 'fixture-token')")
            for path in pages:
                page.route(base + path, lambda route: route.fulfill(json=pages[urlsplit(route.request.url).path]))
            page.goto(base)
            opener = page.get_by_role("button", name="Menu", exact=True)
            menu = page.get_by_role("dialog", name="Menu", exact=True)
            controls = menu.get_by_role("button")
            opener.focus(timeout=5000)
            opener.press("Enter")
            expect(menu).to_be_visible()
            expect(menu).to_have_attribute("aria-modal", "true")
            expect(controls.first).to_be_focused()

            # The browser must reject even programmatic focus into the background while modal.
            page.locator("header.top .menubtn").evaluate("(node) => node.focus()")
            expect(controls.first).to_be_focused()
            page.keyboard.press("Shift+Tab")
            expect(controls.last).to_be_focused()
            page.keyboard.press("Tab")
            expect(controls.first).to_be_focused()
            for index in range(controls.count() * 2):
                page.keyboard.press("Tab")
                expect(controls.nth((index + 1) % controls.count())).to_be_focused()

            page.keyboard.press("Escape")
            expect(menu).to_have_count(0)
            expect(opener).to_be_focused()
            opener.click()
            expect(menu).to_be_visible()
            page.go_back()
            expect(menu).to_have_count(0)
            expect(opener).to_be_focused()
            opener.click()
            menu.get_by_role("button", name="Close menu").press("Enter")
            expect(menu).to_have_count(0)
            expect(opener).to_be_focused()
            opener.click()
            page.mouse.click(2, 2)  # The backdrop, outside the panel at both viewports.
            expect(menu).to_have_count(0)
            expect(opener).to_be_focused()
            opener.click()
            menu.get_by_role("button", name="Settings", exact=False).press("Enter")
            expect(menu).to_have_count(0)
            page.wait_for_url("**/#/settings", timeout=5000)
            expect(page.get_by_role("main", name="Settings", exact=True)).to_be_visible()
            assert not errors, errors
            print(f"PASS {width}px: modal isolation, both Tab directions, four dismissals, and menu navigation")
            page.close()
        browser.close()
finally:
    server.terminate()
    server.wait(timeout=10)
