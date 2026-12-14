"""Check real error capture and read-only behavior in the browser.

With the real server jar, compiled plain-demo example, and Vite dependencies:

    LUPA_JAR=/path/lupa-server.jar LUPA_BUILD=/path/build \
    LUPA_SOURCES=/path/lupa-examples/plain-demo/src \
    python3 tests/react_read_only_errors.py

The harness runs a local server with disposable storage. Its demo throws
IllegalArgumentException for the synthetic coupon 'spring1O' every sixth order.
Set CHROME_PATH if Chrome is not available at the harness default. If JVM
attach is disabled, set LUPA_DEMO_AGENT to the runnable Java agent jar.
"""
import os
from urllib.error import HTTPError

from playwright.sync_api import expect

from harness import READER, Stack


def main():
    port = 20000 + os.getpid() % 10000
    klass = "demo.CouponService"
    watch = {"app": "demo", "class": klass, "kind": "exception", "expr": [], "ttl": 600}
    with Stack(server_port=port, web_port=port + 10000, demo_agent=os.environ.get("LUPA_DEMO_AGENT")) as stack:
        page = stack.page
        stack.sign_in(READER)
        page.goto(stack.web + "#/class/" + klass)
        expect(page.get_by_text("Can only look", exact=True).first).to_be_visible()
        start = page.get_by_role("button", name="Watch every error in this class")
        expect(start).to_be_disabled()
        try:
            stack.call("/probes", "POST", watch, token=READER)
        except HTTPError as exc:
            assert exc.code == 403, exc
        else:
            raise AssertionError("The reader could create an exception watch")

        watch_id = stack.call("/probes", "POST", watch)["id"]
        page.goto(f"{stack.web}#/class/{klass}/{watch_id}")
        note = page.locator(".thrownote").first
        expect(note).to_contain_text("thrown here", timeout=45000)
        expect(page.locator("aside.values")).to_contain_text("unknown coupon")
        expect(page.get_by_role("button", name="Stop this watch")).to_be_disabled()

        for width in (1440, 1024):
            page.set_viewport_size({"width": width, "height": 900})
            note.scroll_into_view_if_needed()
            note_bounds = note.bounding_box()
            code_bounds = page.locator(".codebox").bounding_box()
            assert note_bounds and code_bounds
            assert note_bounds["x"] >= code_bounds["x"] - 1
            assert note_bounds["x"] + note_bounds["width"] <= min(
                width, code_bounds["x"] + code_bounds["width"]
            ) + 1, (note_bounds, code_bounds)
            print(f"PASS reader can inspect the exception at {width}×900")
        try:
            stack.call("/probes/" + watch_id, "DELETE", token=READER)
        except HTTPError as exc:
            assert exc.code == 403, exc
        else:
            raise AssertionError("The reader could stop the exception watch")
        print("PASS reader cannot start or stop exception capture through UI or API")
        return stack.finish()


if __name__ == "__main__":
    raise SystemExit(main())
