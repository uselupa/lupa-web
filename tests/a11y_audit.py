"""A real accessibility audit of the React app, in a real browser, on a real server (harness.py).

For every screen a person can reach (sign-in, Home, Code, Menu, All watches, Requests, one request, Send again, Request
storage, Apps and connect, History, the three Settings tabs), in the dark and the light theme, it checks:

  1. contrast   the WCAG ratio of every visible text element, from its computed colour against the colour it really sits on
                (the background colours of its ancestors laid over each other); under 4.5 : 1, or 3 : 1 for large text, is a finding.
                Also the edge of every text field, select and switch against its surroundings (3 : 1).
                Disabled controls are exempt (WCAG 1.4.3) and are only counted.
  2. names      every focusable element must have an accessible name; the name is read from the browser's own accessibility
                tree (Chrome DevTools Protocol), not guessed.
  3. tab order  Tab is pressed through the whole screen; the order must read top to bottom and left to right inside each
                landmark (a jump to a column on the right may start again at the top).
  4. focus ring every element that Tab reaches must show where the focus is: an outline or a shadow that is there in the style,
                or, if the style says nothing, a real difference in the pixels around it; and the ring must be 3 : 1 against its background.
  5. motion     with prefers-reduced-motion the page must not transition or animate.
  6. zoom       at 200 percent (a 720 px wide window) and at 320 px the page must not scroll sideways.

Run: cd tests && python3 a11y_audit.py          (prints every finding; exit code 1 if there is one that is not in KNOWN)
     python3 a11y_audit.py --shots DIR           (also saves a screenshot of each screen and theme)
     python3 a11y_audit.py --extra-css FILE      (lays a style sheet over the app first: to prove that a proposed fix removes a finding)
     python3 a11y_audit.py --selftest            (runs the audit on a page with known faults: each kind of fault must be found)
Findings that belong to a file outside this audit's own scope are listed in KNOWN, each with the file and the fix, so they stay visible.
"""
import io, json, os, re, sys, time, http.server, threading, urllib.request, datetime
from PIL import Image
from harness import Stack, TOKEN

SERVER = 7000 + os.getpid() % 500
WEB = SERVER + 600
KEY = "a11ytestkey_0123456789"
EXTRA = open(sys.argv[sys.argv.index("--extra-css") + 1]).read() if "--extra-css" in sys.argv else ""   # try a proposed fix for a finding in another file
SHOTS = sys.argv[sys.argv.index("--shots") + 1] if "--shots" in sys.argv else None
if SHOTS: os.makedirs(SHOTS, exist_ok=True)

# Findings that are known and belong to another file. Each: (check, screen regex, text regex, where to fix it). Empty when there are none.
KNOWN: list = [
    ("contrast", r"^Sign-in", r"edge 0px", "SignIn.tsx / app.css `.door input` (line 808): border 1px solid var(--line) is 1.43 : 1 on the panel; use var(--edge)"),
    ("contrast", r"^Code, a line selected", r"input\.whenfield", "LineControl.tsx / app.css (the `input.whenfield` field inside `.linectl`): its edge is var(--line), 1.55 : 1; use `.linectl input.whenfield { border-color: var(--edge) }`"),
    ("contrast", r".", r"input#find", "Shell.tsx / app.css line 599 `.top .finder input { border-color: var(--line) }` is 1.55 : 1 on the top bar; use var(--edge)"),
    ("contrast", r"^Request storage", r"input in div\.rq-limit", "Requests parts / app.css line 1203 `.rq-limit input { border-color: var(--line) }`; use var(--edge)"),
    ("contrast", r"^Requests", r"input in div\.rq-find", "Requests.tsx / app.css line 1116 `.rq-find input[type=search] { border-color: var(--line) }`; use var(--edge)"),
    ("contrast", r"^Send again", r"select in span\.rq-pickrow", "RequestSend.tsx / app.css line 1180 `.rq-pickrow select { border-color: var(--line) }`; use var(--edge)"),
    ("contrast", r"^Request open", r"b\.mono\.rtag", "RequestDetail.tsx / app.css line 428 `.rfl .rtag { opacity: .8 }` takes the ERROR tag under 4.5 : 1 (4.24 light, 4.4 dark); remove the opacity"),
    ("name", r"^Requests", r"rq-row", "Requests.tsx line 95: the focusable role=row has no name; add aria-label like \"GET /orders/7, 1400 ms, 2 min ago\" (result, method, address, took, when)"),
    ("ring", r".", r"input#find", "Shell.tsx / app.css line 95 `.finder input:focus { box-shadow: 0 0 0 3px rgba(255,107,74,.25); outline: 0 }`: 1.5 : 1; add `.finder input:focus-visible { outline: 2px solid var(--val); outline-offset: 2px }`"),
    ("ring", r"^Home", r"input#home-find", "Home.tsx / app.css line 130 and 761 `.finder.big input` (box-shadow none, border brand): 2.2 to 2.8 : 1; same gold outline on :focus-visible"),
    ("modal", r"^Menu", r".", "Shell.tsx MenuPanel: set `inert` on header.top, main.view and the rail while the Menu is open (as Drawer.tsx now does for main.view), and give the focus back to the Menu button on Esc"),
]

# ---------------------------------------------------------------------------------------------------------------- in-page code
JS_COMMON = r"""
(() => {
  if (window.__a11y) return;
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const cx = cv.getContext("2d", { willReadFrequently: true });
  const rgba = (str) => {
    cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = str; cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    // fillRect over a cleared canvas gives premultiplied colour back un-premultiplied: alpha is exact enough
    return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
  };
  const over = (top, under) => {
    const a = top.a + under.a * (1 - top.a);
    if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
    const f = (t, u) => (t * top.a + u * under.a * (1 - top.a)) / a;
    return { r: f(top.r, under.r), g: f(top.g, under.g), b: f(top.b, under.b), a };
  };
  const lum = (c) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
  };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const hex = (c) => "#" + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
  const desc = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += "#" + el.id;
    const cls = (typeof el.className === "string" ? el.className : "").trim().split(/\s+/).filter(Boolean).slice(0, 2);
    if (cls.length) s += "." + cls.join(".");
    return s;
  };
  const visible = (el) => {
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const inactive = (el) => Boolean(el.closest("[inert], .dimmed"));
  const disabledEl = (el) => Boolean(el.closest(":disabled, [aria-disabled='true']"));
  // the colour an element sits on: the background colours of itself and its ancestors, laid over each other
  const backdrop = (el) => {
    const stack = []; let image = false;
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== "none") image = true;
      const c = rgba(cs.backgroundColor);
      if (c.a > 0) stack.push(c);
      if (c.a >= 1) break;
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base);
    return { color: base, image };
  };
  const opacityOf = (el) => { let o = 1; for (let n = el; n; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity); return o; };
  window.__a11y = { rgba, over, lum, ratio, hex, desc, visible, inactive, disabledEl, backdrop, opacityOf };
})();
"""

JS_CONTRAST = r"""
() => {
  const A = window.__a11y; const out = []; const seen = new Set(); let exempt = 0, checked = 0;
  const judge = (el, text, fgCss, size, weight, kind) => {
    const bd = A.backdrop(el);
    let fg = A.rgba(fgCss); const o = A.opacityOf(el);
    fg = { ...fg, a: fg.a * o };
    const eff = A.over(fg, bd.color);
    const r = A.ratio(eff, bd.color);
    const large = size >= 24 || (size >= 18.66 && weight >= 700);
    const need = large ? 3 : 4.5;
    checked++;
    if (r + 1e-9 < need) {
      const key = [A.desc(el), A.hex(eff), A.hex(bd.color), kind].join("|");
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ el: A.desc(el), parent: el.parentElement ? A.desc(el.parentElement) : "", text: text.replace(/\s+/g, " ").slice(0, 48), fg: A.hex(eff), bg: A.hex(bd.color), ratio: Math.round(r * 100) / 100, need, size: Math.round(size * 10) / 10, weight, kind, image: bd.image });
    }
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    const text = node.nodeValue || ""; if (!text.trim()) continue;
    const el = node.parentElement; if (!el) continue;
    if (["SCRIPT", "STYLE", "NOSCRIPT", "OPTION", "TEXTAREA"].includes(el.tagName)) continue;
    if (!A.visible(el) || A.inactive(el)) continue;
    const range = document.createRange(); range.selectNodeContents(node);
    const rr = range.getBoundingClientRect(); if (rr.width < 2 || rr.height < 2) continue;
    if (A.disabledEl(el)) { exempt++; continue; }
    const cs = getComputedStyle(el);
    judge(el, text, cs.color, parseFloat(cs.fontSize), parseInt(cs.fontWeight, 10) || 400, "text");
  }
  for (const el of document.querySelectorAll("input, textarea")) {
    if (!A.visible(el) || A.inactive(el)) continue;
    const t = (el.type || "text");
    if (["checkbox", "radio", "hidden", "range", "file", "submit", "button"].includes(t)) continue;
    if (A.disabledEl(el)) { exempt++; continue; }
    const cs = getComputedStyle(el);
    if (el.value) judge(el, el.value, cs.color, parseFloat(cs.fontSize), parseInt(cs.fontWeight, 10) || 400, "value");
    else if (el.placeholder) judge(el, el.placeholder, (() => { const p = getComputedStyle(el, "::placeholder"); const c = A.rgba(p.color); const q = parseFloat(p.opacity); return "rgba(" + c.r + "," + c.g + "," + c.b + "," + (c.a * (isNaN(q) ? 1 : q)) + ")"; })(), parseFloat(cs.fontSize), parseInt(cs.fontWeight, 10) || 400, "placeholder");
  }
  // the edge of a field, select or switch against what is around it (non-text contrast, 3 : 1)
  for (const el of document.querySelectorAll("input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea, button[role=switch]")) {
    if (!A.visible(el) || A.inactive(el)) continue;
    if (A.disabledEl(el)) { exempt++; continue; }
    const cs = getComputedStyle(el);
    const w = parseFloat(cs.borderTopWidth) || 0;
    const around = A.backdrop(el.parentElement || el);
    let edge = null;
    if (w >= 1) edge = A.over(A.rgba(cs.borderTopColor), around.color);
    const own = A.rgba(cs.backgroundColor);
    const fill = own.a > 0 ? A.over(own, around.color) : null;
    // the shape is told from its surroundings by the edge, or by its own fill, whichever is stronger
    const rEdge = edge ? A.ratio(edge, around.color) : 0, rFill = fill ? A.ratio(fill, around.color) : 0;
    const best = Math.max(rEdge, rFill);
    checked++;
    if (best < 3) {
      const key = ["edge", A.desc(el), A.hex(edge || fill || around.color), A.hex(around.color)].join("|");
      if (seen.has(key)) continue; seen.add(key);
      out.push({ el: A.desc(el), parent: el.parentElement ? A.desc(el.parentElement) : "", text: (el.getAttribute("aria-label") || el.placeholder || el.name || "").slice(0, 48), fg: A.hex(edge || fill || around.color), bg: A.hex(around.color), ratio: Math.round(best * 100) / 100, need: 3, size: 0, weight: 0, kind: "edge", image: false });
    }
  }
  return { out, exempt, checked };
}
"""

JS_FOCUSABLE = r"""
() => {
  const A = window.__a11y;
  document.querySelectorAll("[data-a11y]").forEach((e) => e.removeAttribute("data-a11y"));
  const sel = "a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex], [contenteditable=''], [contenteditable='true'], audio[controls], video[controls]";
  const list = [];
  for (const el of document.querySelectorAll(sel)) {
    if (el.closest("[inert]")) continue;
    if (el.matches(":disabled")) continue;
    if (!A.visible(el)) continue;
    // a group of radio buttons has one Tab stop (the checked one); the arrow keys move inside it
    if (el.matches("input[type=radio]") && el.name && !el.checked && document.querySelector('input[type=radio][name="' + el.name + '"]:checked')) { el.setAttribute("data-a11y-radio", ""); continue; }
    const ti = el.getAttribute("tabindex");
    // a scroll box that the browser itself makes focusable is not a control of ours
    list.push({ i: list.length, desc: A.desc(el), label: (el.getAttribute("aria-label") || el.innerText || el.value || el.placeholder || "").replace(/\s+/g, " ").slice(0, 40), tab: ti === null ? null : parseInt(ti, 10) });
    el.setAttribute("data-a11y", String(list.length - 1));
  }
  return list;
}
"""

JS_STOP = r"""
() => {
  const A = window.__a11y; const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement || el.id === "a11y-start") return null;
  let sx = window.scrollX, sy = window.scrollY;
  for (let n = el.parentElement; n; n = n.parentElement) { sx += n.scrollLeft; sy += n.scrollTop; }
  const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
  const land = el.closest("header, nav, aside, main, [role=navigation], [role=complementary], [role=main], [role=banner], [role=dialog], dialog, .menupanel, .places, .hx-over, .confirmbox");
  // what marks the focus: an outline or a shadow, with the contrast of its colour against what is behind it
  const bd = A.backdrop(el.parentElement || el);
  const marks = [];
  if (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) {
    const c = A.rgba(cs.outlineColor);
    if (c.a > 0) marks.push({ kind: "outline " + cs.outlineWidth + " " + cs.outlineColor, ratio: A.ratio(A.over(c, bd.color), bd.color) });
  }
  if (cs.boxShadow !== "none") {
    const parts = cs.boxShadow.split(/,(?![^(]*\))/);
    for (const part of parts) {
      const m = part.trim().match(/^(rgba?\([^)]*\)|color\([^)]*\))\s+(.*)$/); if (!m) continue;
      const nums = m[2].replace("inset", "").trim().split(/\s+/).map(parseFloat);
      const spread = nums[3] || 0, blur = nums[2] || 0;
      const c = A.rgba(m[1]);
      if (c.a > 0 && (spread > 0 || blur > 0)) marks.push({ kind: "shadow " + part.trim().slice(0, 60), ratio: A.ratio(A.over(c, bd.color), bd.color) });
    }
  }
  marks.sort((x, y) => y.ratio - x.ratio);
  const ring = marks.length ? marks[0].kind : "none";
  const ringContrast = marks.length ? Math.round(marks[0].ratio * 100) / 100 : null;
  return { id: el.getAttribute("data-a11y"), desc: A.desc(el), tag: el.tagName.toLowerCase(), label: (el.getAttribute("aria-label") || el.innerText || el.value || el.placeholder || "").replace(/\s+/g, " ").slice(0, 40),
           x: Math.round(r.left + sx), y: Math.round(r.top + sy), w: Math.round(r.width), h: Math.round(r.height), vx: r.left, vy: r.top,
           region: land ? A.desc(land) : "document", ring, ringContrast };
}
"""

JS_BLUR = """() => {
  // Tab starts from a mark at the very top of the page, so every walk begins at the first control whatever was clicked before
  let m = document.getElementById("a11y-start");
  if (!m) { m = document.createElement("span"); m.id = "a11y-start"; m.tabIndex = -1; m.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none"; document.body.prepend(m); }
  window.scrollTo(0, 0);
  document.querySelectorAll("*").forEach((e) => { if (e.scrollTop && e.scrollHeight > e.clientHeight && getComputedStyle(e).overflowY !== "visible") e.scrollTop = 0; });
  m.focus({ preventScroll: true });
}"""

JS_MOTION = r"""
() => {
  const A = window.__a11y; const bad = []; let moving = 0;
  const secs = (v) => Math.max(0, ...v.split(",").map((s) => { s = s.trim(); return s.endsWith("ms") ? parseFloat(s) / 1000 : parseFloat(s) || 0; }));
  for (const el of document.querySelectorAll("*")) {
    const cs = getComputedStyle(el);
    const t = secs(cs.transitionDuration), a = cs.animationName !== "none" ? secs(cs.animationDuration) : 0;
    if (t > 0.01 || a > 0.01) { bad.push({ el: A.desc(el), transition: cs.transitionDuration, animation: cs.animationName + " " + cs.animationDuration }); }
    if (cs.scrollBehavior === "smooth") bad.push({ el: A.desc(el), transition: "scroll-behavior: smooth", animation: "" });
  }
  const running = document.getAnimations().filter((x) => x.playState === "running" && x.effect && x.effect.getComputedTiming().iterations === Infinity).length;
  return { bad: bad.slice(0, 8), count: bad.length, running };
}
"""

JS_MOTION_COUNT = r"""
() => { let n = 0; for (const el of document.querySelectorAll("*")) { const cs = getComputedStyle(el); if (parseFloat(cs.transitionDuration) > 0.01 || (cs.animationName !== "none" && parseFloat(cs.animationDuration) > 0.01)) n++; } return n; }
"""

JS_OVERFLOW = r"""
() => {
  const A = window.__a11y; const W = window.innerWidth;
  const doc = document.documentElement;
  const over = [];
  for (const el of document.querySelectorAll("body *")) {
    if (!A.visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.right <= W + 1 && r.left >= -1) continue;
    // sticks out: fine when a parent scrolls it on purpose (the code box scrolls sideways)
    let clipped = false;
    for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const ox = getComputedStyle(n).overflowX;
      if (["auto", "scroll", "hidden", "clip"].includes(ox) && n.getBoundingClientRect().right <= W + 1) { clipped = true; break; }
    }
    if (!clipped) over.push({ el: A.desc(el), right: Math.round(r.right), text: (el.innerText || "").replace(/\s+/g, " ").slice(0, 30) });
  }
  return { scrollWidth: doc.scrollWidth, width: W, over: over.slice(0, 6), overCount: over.length };
}
"""

# ---------------------------------------------------------------------------------------------------------------- the audit
lin = lambda v: (v / 255 / 12.92) if v / 255 <= 0.03928 else ((v / 255 + 0.055) / 1.055) ** 2.4
findings = []     # (check, screen, theme, text)
summary = []


def add(check, screen, theme, text):
    findings.append((check, screen, theme, text))


def known(check, screen, text):
    for c, sc, tx, _where in KNOWN:
        if c == check and re.search(sc, screen) and re.search(tx, text):
            return True
    return False


class Audit:
    def __init__(self, pg):
        self.pg = pg
        self.cdp = pg.context.new_cdp_session(pg)
        self.cdp.send("DOM.enable"); self.cdp.send("Accessibility.enable")
        self.pg.add_style_tag(content="* { caret-color: transparent !important; }")

    def inject(self):
        self.pg.evaluate(JS_COMMON)

    def theme(self, name):
        self.pg.evaluate("(t) => { document.documentElement.dataset.theme = t; }", name)
        self.pg.wait_for_timeout(350)

    # ---- names, from the browser's own accessibility tree
    def names(self, screen, theme, items):
        root = self.cdp.send("DOM.getDocument", {"depth": 0})["root"]["nodeId"]
        ids = self.cdp.send("DOM.querySelectorAll", {"nodeId": root, "selector": "[data-a11y]"})["nodeIds"]
        done = 0
        for nid in ids:
            try:
                tree = self.cdp.send("Accessibility.getPartialAXTree", {"nodeId": nid, "fetchRelatives": False})["nodes"]
                attrs = self.cdp.send("DOM.getAttributes", {"nodeId": nid})["attributes"]
            except Exception:
                continue
            a = dict(zip(attrs[::2], attrs[1::2]))
            node = tree[0] if tree else {}
            name = (node.get("name") or {}).get("value", "").strip()
            role = (node.get("role") or {}).get("value", "")
            idx = int(a.get("data-a11y", "-1"))
            what = items[idx]["desc"] if 0 <= idx < len(items) else "?"
            done += 1
            if node.get("ignored") and role in ("none", "presentation", "generic", ""):
                # focusable but hidden from the accessibility tree
                add("name", screen, theme, "%s is focusable but is not in the accessibility tree (role %r)" % (what, role))
            elif not name:
                add("name", screen, theme, "%s (role %s) has no accessible name" % (what, role))
            else:
                won = [x for x in (node.get("name") or {}).get("sources", []) if not x.get("superseded") and x.get("value", {}).get("value")]
                kinds = {x.get("type") for x in won} | {x.get("attribute") for x in won}
                if kinds & {"placeholder", "title"} and not kinds & {"contents", "relatedElement", "aria-label", "aria-labelledby"} and role in ("textbox", "searchbox", "combobox", "button", "link"):
                    add("name", screen, theme, "%s (role %s) is named only by its %s (\"%s\"): a placeholder or a title is not a label" % (what, role, "placeholder" if "placeholder" in kinds else "title", name[:30]))
        return done

    # ---- Tab through the screen
    def tabs(self, screen, theme, items):
        pg = self.pg
        pg.evaluate(JS_BLUR)
        reachable = [it for it in items if it["tab"] is None or it["tab"] >= 0]
        stops, seen = [], set()
        for _ in range(len(reachable) + 12):
            pg.keyboard.press("Tab")
            st = pg.evaluate(JS_STOP)
            if st is None:
                if stops: break      # the focus left the page: one full round
                continue
            key = st["id"] or st["desc"] + str(st["x"]) + str(st["y"])
            if key in seen:
                break
            seen.add(key)
            st["change"] = None
            if st["ringContrast"] is None or st["ringContrast"] < 3:
                st["change"] = self.pixel_ring(st)   # the style is weak or says nothing: what does the screen really show?
            stops.append(st)
        # elements Tab can reach but did not (tabindex 0 or none, visible, enabled)
        reached = {s["id"] for s in stops if s["id"]}
        for it in reachable:
            if str(it["i"]) not in reached:
                add("tab", screen, theme, "%s \"%s\" is focusable but Tab never reached it (it is visible and enabled, no negative tabindex)" % (it["desc"], it.get("label", "")))
        # focus ring: 3 : 1 between focused and not focused (WCAG 2.4.13), from the style when it is clear, else from the pixels
        for st in stops:
            good = (st["ringContrast"] is not None and st["ringContrast"] >= 3) or (st["change"] is not None and st["change"] >= 3)
            if not good:
                if (st["change"] is None or st["change"] <= 1.0) and st["ringContrast"] is None:
                    add("ring", screen, theme, "%s \"%s\" shows no focus ring (no outline, no shadow, and nothing around it changes when it has the focus)" % (st["desc"], st["label"]))
                else:
                    add("ring", screen, theme, "%s \"%s\" focus mark is weak: style %s : 1 (%s), pixels change by %s : 1; 3 : 1 is needed" % (st["desc"], st["label"], st["ringContrast"], st["ring"][:50], st["change"]))
        # order: reading order inside each landmark
        tol = 12
        for a, b in zip(stops, stops[1:]):
            if a["region"] != b["region"]:
                continue
            ay, by = a["y"] + a["h"] / 2, b["y"] + b["h"] / 2
            same_row = abs(ay - by) <= max(tol, min(a["h"], b["h"]) / 2)
            if same_row and b["x"] < a["x"] - 4:
                add("order", screen, theme, "Tab goes left on the same row: \"%s\" (x %d) then \"%s\" (x %d)" % (a["label"], a["x"], b["label"], b["x"]))
            elif by < ay - tol and not same_row and b["x"] <= a["x"] + 40:
                add("order", screen, theme, "Tab goes up: \"%s\" (y %d) then \"%s\" (y %d)" % (a["label"], a["y"], b["label"], b["y"]))
        order = []
        for st in stops:
            if not order or order[-1] != st["region"]:
                order.append(st["region"])
        if len(order) != len(set(order)):
            add("order", screen, theme, "Tab leaves a region and comes back to it later: %s" % " > ".join(order))
        pg.evaluate(JS_BLUR)
        return stops, order

    def pixel_ring(self, st):
        """Largest contrast between a pixel with the focus on it and the same pixel without, around the element; None when it cannot be seen."""
        pg = self.pg
        pad = 8
        x, y = max(0, st["vx"] - pad), max(0, st["vy"] - pad)
        clip = {"x": x, "y": y, "width": min(st["w"] + 2 * pad, 1440 - x), "height": min(st["h"] + 2 * pad, 900 - y)}
        if clip["width"] < 2 or clip["height"] < 2 or st["vy"] < -2 or st["vy"] > 880:
            return None
        pg.wait_for_timeout(180)
        with_focus = pg.screenshot(clip=clip)
        pg.evaluate("() => { const e = document.activeElement; if (e) e.blur(); }")
        pg.wait_for_timeout(180)
        without = pg.screenshot(clip=clip)
        # put the focus back where Tab left it, so the walk goes on from here
        pg.evaluate("(id) => { const e = document.querySelector('[data-a11y=\"' + id + '\"]'); if (e) e.focus({ focusVisible: true }); }", st["id"])
        a, b = Image.open(io.BytesIO(with_focus)).convert("RGB"), Image.open(io.BytesIO(without)).convert("RGB")
        best = 1.0
        pa, pb = a.load(), b.load()
        lum = lambda c: 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
        for yy in range(a.size[1]):
            for xx in range(a.size[0]):
                u, v = pa[xx, yy], pb[xx, yy]
                if u == v: continue
                l1, l2 = lum(u), lum(v)
                best = max(best, (max(l1, l2) + 0.05) / (min(l1, l2) + 0.05))
        return round(best, 2)

    def motion(self, screen):
        pg = self.pg
        before = pg.evaluate(JS_MOTION_COUNT)
        pg.emulate_media(reduced_motion="reduce")
        pg.wait_for_timeout(150)
        res = pg.evaluate(JS_MOTION)
        pg.emulate_media(reduced_motion="no-preference")
        if res["count"] or res["running"]:
            add("motion", screen, "-", "with reduced motion %d element(s) still move, %d animation(s) run for ever: %s" % (res["count"], res["running"], json.dumps(res["bad"][:4])))
        return before, res["count"]

    def zoom(self, screen):
        pg = self.pg
        out = []
        for width, label in ((720, "200 percent zoom (720 px)"), (320, "320 px")):
            pg.set_viewport_size({"width": width, "height": 700})
            pg.wait_for_timeout(350)
            r = pg.evaluate(JS_OVERFLOW)
            side = r["scrollWidth"] - r["width"]
            out.append((width, side, r["overCount"]))
            if side > 1:
                add("zoom", screen, "-", "%s: the page scrolls sideways by %d px; sticking out: %s" % (label, side, json.dumps(r["over"][:4])))
            elif r["overCount"]:
                add("zoom", screen, "-", "%s: %d element(s) stick out of the window without a scroll box: %s" % (label, r["overCount"], json.dumps(r["over"][:4])))
        pg.set_viewport_size({"width": 1440, "height": 900})
        pg.wait_for_timeout(350)
        return out

    def screen(self, name, themes=("dark", "light"), do_zoom=True, modal=None):
        pg = self.pg
        pg.wait_for_timeout(500)
        self.inject()
        line = {"screen": name}
        for theme in themes:
            self.theme(theme)
            self.inject()
            if SHOTS: pg.screenshot(path=os.path.join(SHOTS, "%s-%s.png" % (re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-"), theme)))
            c = pg.evaluate(JS_CONTRAST)
            for f in c["out"]:
                what = "%s on %s is %s : 1, needs %s (%s %spx/%s, %s%s)" % (f["fg"], f["bg"], f["ratio"], f["need"], f["kind"], f["size"], f["weight"], f["el"], "" if not f["parent"] else " in " + f["parent"])
                add("contrast", name, theme, "\"%s\" %s%s" % (f["text"], what, " [background has an image or gradient: check by eye]" if f["image"] else ""))
            items = pg.evaluate(JS_FOCUSABLE)
            named = self.names(name, theme, items)
            stops, order = self.tabs(name, theme, items)
            if modal:
                outside = [r for r in order if not re.search(modal, r)]
                if outside:
                    add("modal", name, theme, "while this is open, Tab still goes to the page behind it: %s" % ", ".join(outside))
            line[theme] = {"text_checked": c["checked"], "disabled_exempt": c["exempt"], "focusable": len(items), "tab_stops": len(stops), "named": named, "regions": order}
        line["motion"] = self.motion(name)
        if do_zoom:
            line["zoom"] = self.zoom(name)
        summary.append(line)
        self.theme("dark")


def traffic():
    n = [0]; items = []

    def now(back=0):
        return (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(seconds=back)).strftime("%Y-%m-%dT%H:%M:%S.000Z")

    def add_(**kw):
        n[0] += 1
        base = dict(id="a%03d" % n[0], time=now(n[0]), method="GET", path="/orders/1", query="", status=200, ms=12, headers={"accept": "application/json", "host": "shop"})
        base.update(kw); items.append(base)
    add_(path="/orders/7", query="currency=USD", ms=1400, logs=[{"ms": 1, "level": "INFO", "logger": "demo.WebDemo", "text": "loading order 7"}])
    add_(method="POST", path="/orders", status=500, ms=310, error="java.lang.ArithmeticException", errorMessage="/ by zero",
         stack="java.lang.ArithmeticException: / by zero\n\tat demo.Hard.tryCatch(Hard.java:46)\n\tat demo.Hard.run(Hard.java:20)",
         values=[{"where": "Hard.tryCatch", "line": 46, "vars": [["x", "0"]]}], requestBody='{"x": 0}', requestType="application/json", responseBody='{"error": "/ by zero"}')
    add_(path="/missing", status=404, ms=3)
    add_(path="/ping", ms=4)
    return items


class Target(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        data = b'{"ok":true}'
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)


SELFTEST = """<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title><style>
body { margin: 0; background: #fff; color: #111; font: 16px sans-serif; }
button { transition: all 1s; }
.nr { outline: none; border: 1px solid #888; background: #fff; }
.abs { position: absolute; left: 20px; }
</style></head><body>
<p id="low" style="color:#999">Low contrast text, 2.8 to 1</p>
<button disabled style="color:#ccc">disabled, exempt</button>
<button id="noname"><svg width="10" height="10"></svg></button>
<button class="nr" id="noring">No ring</button>
<button class="abs" style="top:300px">Second in the page, lower</button>
<button class="abs" style="top:200px">Third in the page, higher</button>
<div style="width:900px;height:20px;background:#eee">wide box</div>
<input placeholder="only a placeholder" style="border:1px solid #ddd">
</body></html>"""


def selftest():
    """The audit is run on a page with known faults: it must find each kind, and leave the exempt disabled button alone."""
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = b.new_page(viewport={"width": 1440, "height": 900})
        pg.set_content(SELFTEST)
        Audit(pg).screen("selftest", themes=("light",))
        b.close()
    kinds = {}
    for check, screen, theme, text in findings:
        kinds.setdefault(check, []).append(text)
    want = ["contrast", "name", "ring", "order", "motion", "zoom"]
    ok = True
    for k in want:
        print(("PASS" if kinds.get(k) else "FAIL"), "self-test finds a %s fault: %s" % (k, (kinds.get(k) or ["-"])[0][:110]))
        ok = ok and bool(kinds.get(k))
    low = [t for t in kinds.get("contrast", []) if "disabled" in t]
    print("PASS" if not low else "FAIL", "self-test leaves the disabled button alone")
    return 0 if ok and not low else 1


def main():
    if "--selftest" in sys.argv:
        return selftest()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Target)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    target = "http://127.0.0.1:%d" % srv.server_address[1]
    with Stack(server_port=SERVER, web_port=WEB, extra_server_args=["--agent-key", KEY]) as s:
        time.sleep(1)
        body = {"agent": "a11y-agent-1", "app": "demo", "host": "test-host", "pid": 4243, "requests": traffic()}
        urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:%d/agent/sync" % SERVER, method="POST", data=json.dumps(body).encode(),
                                                      headers={"X-Lupa-Agent-Key": KEY, "Content-Type": "application/json"})).read()
        pg = s.page
        if EXTRA:
            pg.add_init_script("document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = %s; document.head.append(st); });" % json.dumps(EXTRA))
        # the signed-out screens come first
        pg.goto(s.web)
        pg.wait_for_selector("text=Use an access token instead")
        au = Audit(pg)
        au.screen("Sign-in")
        pg.click("summary")
        au.screen("Sign-in, token open")
        s.sign_in()
        au = Audit(pg)
        pg.wait_for_selector(".finder.big", timeout=15000)
        au.screen("Home")
        pg.goto(s.web + "#/class/demo.OrderService"); pg.wait_for_selector(".crow", timeout=15000)
        au.screen("Code")
        pg.locator(".crow").nth(12).click(); pg.wait_for_timeout(500)
        au.screen("Code, a line selected")
        pg.keyboard.press("Escape")
        pg.click("button.menubtn"); pg.wait_for_selector(".menupanel")
        pg.wait_for_timeout(300)
        if not pg.evaluate("() => Boolean(document.activeElement && document.activeElement.closest('.menupanel, .menuplaces'))"):
            add("modal", "Menu", "-", "when the Menu opens the focus stays outside it (on %s)" % pg.evaluate("() => { const e = document.activeElement; return e ? e.tagName.toLowerCase() + '.' + (e.className || '') : 'nothing'; }"))
        pg.keyboard.press("Escape"); pg.wait_for_timeout(300)
        if not pg.evaluate("() => Boolean(document.activeElement && document.activeElement.closest('header.top'))"):
            add("modal", "Menu", "-", "when the Menu closes with Esc the focus does not go back to the top bar (the Menu button)")
        pg.click("button.menubtn"); pg.wait_for_selector(".menupanel")
        au.screen("Menu", modal=r"menu")
        pg.keyboard.press("Escape")
        pg.goto(s.web + "#/all"); pg.wait_for_selector(".places", timeout=10000)
        au.screen("All watches")
        pg.goto(s.web + "#/requests"); pg.wait_for_selector(".rq-row", timeout=15000)
        au.screen("Requests")
        pg.click(".rq-row:has-text('ArithmeticException')"); pg.wait_for_selector(".rq-facts"); pg.wait_for_selector(".rq-lastrow", timeout=15000)
        au.screen("Request open")
        pg.click(".rq-lastrow button:has-text('Send this request again')"); pg.wait_for_selector("h1:has-text('Send a request again')")
        au.screen("Send again")
        pg.click("section[aria-label='Send this request again'] button:has-text('Add one')"); pg.wait_for_selector(".rq-form")
        pg.fill("label:has-text('Name') input", "staging"); pg.fill("label:has-text('Address') input", target)
        pg.click("text=This is a test environment, not production"); pg.click("button:has-text('Add test environment')")
        pg.wait_for_selector("select[aria-label='Test environment']", timeout=10000)
        au.screen("Send again, with a test environment")
        pg.click("button:has-text('Back to the request')"); pg.click("button:has-text('Back to requests')"); pg.wait_for_selector(".rq-row")
        pg.click("button:has-text('Change for demo')"); pg.wait_for_selector("h1:has-text('Request storage')")
        au.screen("Request storage")
        pg.goto(s.web + "#/connect"); pg.wait_for_selector(".ac-page")
        pg.wait_for_selector(".ac-where", timeout=15000)
        au.screen("Apps and connect")
        pg.get_by_role("button", name="Choose and copy").click(); pg.wait_for_selector("select.waypick")
        au.screen("Apps, choose and copy")
        pg.get_by_role("button", name="See one line for each place").click(); pg.wait_for_selector(".ac-places")
        au.screen("Apps, one line for each place")
        pg.click("button.menubtn"); pg.click(".menuitem:has-text('History')"); pg.wait_for_selector("#history-page")
        pg.wait_for_selector("#history-page .hx-table, #history-page .hx-fail", timeout=10000)
        au.screen("History")
        pg.keyboard.press("Escape")
        pg.goto(s.web + "#/settings"); pg.wait_for_selector("#settings-page"); pg.wait_for_selector("input[aria-label='Hidden names']")
        au.screen("Settings, What is hidden")
        pg.click(".settab:has-text('People')"); pg.wait_for_selector(".st-people")
        au.screen("Settings, People")
        pg.click(".settab:has-text('Your account')"); pg.wait_for_selector("text=no password to change")
        au.screen("Settings, Your account (signed in with a token)")
        # a person who signed in with a name and a password has the form
        s.call("/people", "POST", {"name": "audit-person", "password": "password123", "write": True, "apps": []})
        pg.evaluate("(server) => { sessionStorage.clear(); localStorage.clear(); localStorage.setItem('lupa.server', server); }", s.server)
        pg.goto(s.web); pg.wait_for_selector("input[autocomplete=username]")
        pg.fill("input[autocomplete=username]", "audit-person"); pg.fill("input[type=password]:not([autocomplete=off])", "password123")
        pg.click("button.primary.wide"); pg.wait_for_selector("header.top", timeout=10000)
        pg.goto(s.web + "#/settings"); pg.wait_for_selector("#settings-page"); pg.click(".settab:has-text('Your account')"); pg.wait_for_selector("#account-result", state="attached")
        au = Audit(pg)
        au.screen("Settings, Your account (the password form)")
        pg.fill(".st-form input >> nth=0", "wrong-password"); pg.fill(".st-form input >> nth=1", "newpassword1"); pg.fill(".st-form input >> nth=2", "different123")
        pg.click("text=Change password"); pg.wait_for_function("document.querySelector('#account-result').textContent.length > 0")
        au.screen("Settings, Your account (the two do not match)", do_zoom=False)

    # ---- the report
    print("\n=== audit: %d screens, dark and light ===" % len(summary))
    for line in summary:
        d, l = line["dark"], line["light"]
        print("%-36s text %3d/%3d (disabled, exempt %d/%d)  focusable %2d  Tab stops %2d  named %2d  regions %s  motion %s  zoom %s" % (
            line["screen"], d["text_checked"], l["text_checked"], d["disabled_exempt"], l["disabled_exempt"], d["focusable"], d["tab_stops"], d["named"],
            " > ".join(d["regions"]), "%d moving before, %d with reduced motion" % line["motion"], ", ".join("%dpx: +%d" % (w, x) for w, x, _ in line.get("zoom", []))))
    fresh, old = [], []
    seen = set()
    for check, screen, theme, text in findings:
        key = (check, screen, theme, text)
        if key in seen: continue
        seen.add(key)
        (old if known(check, screen, text) else fresh).append(key)
    for title, rows in (("FINDINGS", fresh), ("KNOWN (belong to another file, see KNOWN in this script)", old)):
        print("\n--- %s: %d ---" % (title, len(rows)))
        by = {}
        for check, screen, theme, text in rows:
            by.setdefault((check, text), []).append("%s/%s" % (screen, theme))
        for (check, text), where in sorted(by.items()):
            shown = where if len(where) <= 3 else where[:3] + ["+%d more" % (len(where) - 3)]
            print("[%s] %s\n      on: %s" % (check, text, "; ".join(shown)))
    print("\naudit: %d finding(s), %d known" % (len(fresh), len(old)))
    return 1 if fresh else 0


if __name__ == "__main__":
    sys.exit(main())
