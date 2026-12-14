import { useEffect, useRef, useState } from "react";
import { api, type Method } from "./lupa";
import { recentClasses, remember } from "./recent";
import { bare, describeClass, knownMethods } from "./describe";
import { askFocusNow } from "./focus";
import type { Shared } from "./shared";

type Row =
  | { kind: "class"; name: string; methods: number | null }
  | { kind: "method"; name: string; method: Method };

export interface FinderProps extends Shared {
  /** "top" is the box in the top bar, "big" the large one on Home. */
  variant?: "top" | "big";
  /** The / key puts the cursor in this box. Exactly one box on a screen should have it. */
  slash?: boolean;
  /** Narrow screens: the top box is a search button that opens the box. */
  compact?: boolean;
}

export const FIND_EVENT = "lupa:find";
/** Asks the search box to open with some text in it (the package name in the breadcrumb does this). */
export const askFind = (text: string): void => { window.dispatchEvent(new CustomEvent(FIND_EVENT, { detail: text })); };

const PAGE_SIZE = 14;
const CLASS_CAP = 30; // /classes returns at most 30 names, without a total.
const OUTLINE_LIMIT = 24;
const OUTLINE_CONCURRENCY = 4;

function rank(row: Row, wanted: string): number {
  const name = (row.kind === "class" ? bare(row.name) : bare(row.method.name)).toLowerCase();
  if (row.kind === "class" && (row.name.toLowerCase() === wanted || name === wanted)) return 0;
  if (row.kind === "method" && name === wanted) return 1;
  return (name.startsWith(wanted) ? 2 : 4) + (row.kind === "class" ? 0 : 1);
}

function inQualifiedScope(className: string, query: string): boolean {
  const name = className.toLowerCase();
  const wanted = query.toLowerCase().replace(/\.$/, "");
  if (name === wanted || name.startsWith(wanted + ".") || name.startsWith(wanted + "$")) return true;
  // Also support a partially typed conventional Java class name, but not a sibling package.
  return /^[A-Z]/.test(bare(query)) && name.startsWith(wanted) &&
    className.lastIndexOf(".") === wanted.lastIndexOf(".");
}

const kindOf = (row: Row): string => {
  if (row.kind === "class") return row.methods === null ? "class" : "class, " + (row.methods === 1 ? "1 method" : row.methods + " methods");
  const m = row.method;
  return m.end > m.line ? "method, lines " + m.line + " to " + m.end : "method, line " + m.line;
};
const methodLabel = (row: Extract<Row, { kind: "method" }>): string => bare(row.name) + "." + bare(row.method.name) + "(" + row.method.params.map((p) => p.trim().split(/\s+/)[0]).join(", ") + ")";

function useNarrow(limit: number): boolean {
  const [narrow, setNarrow] = useState(() => window.innerWidth < limit);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < limit);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [limit]);
  return narrow;
}

/** The search box: opens a class or a method. A line or a block also works: OrderService:42 or OrderService:40-58. */
export function Finder(props: FinderProps) {
  const { app, go, setStatus, refresh, variant = "top", slash = true, compact = false } = props;
  const big = variant === "big";
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const [say, setSay] = useState("");
  const [busy, setBusy] = useState(false);
  const [limited, setLimited] = useState(false);
  const [methodLimited, setMethodLimited] = useState(false);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [rows, setRows] = useState<Row[]>([]);
  const [active, setActive] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef("");
  const request = useRef(0);
  const currentApp = useRef(app);
  const currentProps = useRef(props);
  const previousApp = useRef(app);
  currentApp.current = app;
  currentProps.current = props;
  const timer = useRef<number | undefined>(undefined);
  const veryNarrow = useNarrow(480);

  const typed = value.trim();
  const line = /:(\d+)(?:-(\d+))?$/.exec(typed);

  const search = (text: string, delay = 0) => {
    clearTimeout(timer.current);
    const id = ++request.current;
    const app = currentApp.current;
    const isCurrent = () => request.current === id && currentApp.current === app;
    setOpen(true);
    setRows([]);
    setActive(0);
    setVisible(PAGE_SIZE);
    setLimited(false);
    setMethodLimited(false);
    if (text.length < 2 || !app) {
      setBusy(false);
      setSay(app ? "Type a few letters of a class name, for example Order. A line or a block also works: OrderService:42 or OrderService:40-58." : "No application is connected yet.");
      return;
    }
    setBusy(true);
    setSay("Searching…");

    const name = text.split(":")[0];
    const wanted = name.toLowerCase();
    const qualified = name.includes(".");
    const includeMethods = !text.includes(":") && !qualified;
    const classes = (q: string) => api.get<string[]>("/classes?app=" + encodeURIComponent(app) + "&q=" + encodeURIComponent(q));
    const run = async () => {
      try {
        const direct = await classes(name);
        if (!isCurrent()) return;
        const found = [...new Set(direct.filter((c) => !qualified || inQualifiedScope(c, name)))];
        const candidates = new Set(found);
        const build = (): Row[] => {
          const out: Row[] = found.map((c) => ({ kind: "class", name: c, methods: knownMethods(app, c)?.length ?? null }));
          if (includeMethods) for (const c of candidates) {
            for (const m of knownMethods(app, c) ?? []) {
              if (bare(m.name).toLowerCase().includes(wanted) && !m.name.startsWith("new ")) out.push({ kind: "method", name: c, method: m });
            }
          }
          return out.sort((a, b) => rank(a, wanted) - rank(b, wanted));
        };
        setLimited(direct.length >= CLASS_CAP);
        setRows(build()); // Never hold direct matches back waiting for package or outline requests.
        if (includeMethods) {
          setSay("Looking for matching methods…");
          const { probes, me } = currentProps.current;
          const known = [...recentClasses(app, probes, me.name), ...probes.filter((p) => p.app === app).map((p) => p.class)];
          for (const c of known) candidates.add(c);
          setRows(build());
          // Search the packages in which the app has used classes, even when a class name doesn't match.
          const roots = [...new Set([...known, ...found].map((c) => c.split(".").slice(0, -1).slice(0, 2).join(".")).filter((r) => r.length >= 2))];
          if (!roots.length && app.length >= 2) roots.push(app);
          const lists = await Promise.allSettled(roots.slice(0, 3).map(classes));
          if (!isCurrent()) return;
          let incomplete = !roots.length || roots.length > 3;
          for (const list of lists) {
            if (list.status === "rejected") { incomplete = true; continue; }
            if (list.value.length >= CLASS_CAP) incomplete = true;
            for (const c of list.value) candidates.add(c);
          }
          setRows(build());
          // No unbounded fan-out: reuse cached outlines and stop queuing new ones on a stale search.
          const directNames = new Set(found);
          const unknownDirect = found.filter((c) => knownMethods(app, c) === undefined);
          const unknownOther = [...candidates].filter((c) => !directNames.has(c) && knownMethods(app, c) === undefined);
          const unknown = [...unknownDirect.slice(0, OUTLINE_LIMIT / 2), ...unknownOther, ...unknownDirect.slice(OUTLINE_LIMIT / 2)];
          if (unknown.length > OUTLINE_LIMIT) incomplete = true;
          const queue = unknown.slice(0, OUTLINE_LIMIT);
          await Promise.all(Array.from({ length: Math.min(queue.length, OUTLINE_CONCURRENCY) }, async () => {
            while (isCurrent() && queue.length) {
              const c = queue.shift()!;
              if (!await describeClass(app, c)) incomplete = true;
              if (isCurrent()) setRows(build());
            }
          }));
          if (!isCurrent()) return;
          setMethodLimited(incomplete || !candidates.size);
        }
        setSay(build().length ? "" : "No matches found for “" + name + "”.");
      } catch (failure) {
        if (isCurrent()) { setRows([]); setSay("Could not search: " + (failure as Error).message); }
      } finally {
        if (isCurrent()) setBusy(false);
      }
    };
    if (delay) timer.current = window.setTimeout(() => void run(), delay);
    else void run();
  };

  const dismiss = () => {
    clearTimeout(timer.current);
    ++request.current;
    setOpen(false);
  };

  useEffect(() => {
    if (previousApp.current !== app) {
      previousApp.current = app;
      setOpen(false);
      setRows([]);
    }
    const on = (event: KeyboardEvent) => {
      const tag = document.activeElement ? document.activeElement.tagName : "";
      if (slash && event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !/^(INPUT|SELECT|TEXTAREA)$/.test(tag) && !(document.activeElement as HTMLElement | null)?.isContentEditable) {
        event.preventDefault(); setExpanded(true); setTimeout(() => input.current?.focus(), 0);
      }
    };
    const click = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) dismiss(); };
    const ask = (event: Event) => {
      if (big) return;
      const text = String((event as CustomEvent).detail ?? "");
      setExpanded(true); setValue(text); latest.current = text;
      setTimeout(() => {
        if (latest.current !== text) return;
        if (document.activeElement !== input.current) input.current?.focus();
        else search(text.trim());
      }, 0);
    };
    document.addEventListener("keydown", on);
    document.addEventListener("click", click);
    window.addEventListener(FIND_EVENT, ask);
    return () => { document.removeEventListener("keydown", on); document.removeEventListener("click", click); window.removeEventListener(FIND_EVENT, ask); clearTimeout(timer.current); ++request.current; };
  }, [slash, big, app]);

  const choose = async (row: Row) => {
    dismiss();
    latest.current = "";
    setValue("");
    setExpanded(false);
    const found = row.name;
    if (!line) {
      remember(app, found);
      if (row.kind === "method") askFocusNow(found, row.method.line);
      go({ name: "class", className: found, watchId: null });
      return;
    }
    const body: Record<string, unknown> = { kind: "line", line: parseInt(line[1], 10), expr: [], app, class: found };
    if (line[2] && parseInt(line[2], 10) > (body.line as number)) body.endLine = parseInt(line[2], 10);
    try {
      const created = await api.send<{ id: string }>("/probes", "POST", body);
      setStatus("");
      await refresh();
      remember(app, found);
      go({ name: "class", className: found, watchId: created.id });
    } catch (failure) { setStatus("Not started: " + (failure as Error).message); }
  };

  const hidden = !big && compact && !expanded;
  const placeholder = big ? (veryNarrow ? "Class or method" : "Type a class or a method, for example OrderService") : "Open a class or a method…";
  if (hidden) {
    return (
      <button type="button" className="iconbtn searchicon" aria-label="Search a class or a method" onClick={() => { setExpanded(true); setTimeout(() => input.current?.focus(), 0); }}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="M13.2 13.2 17 17" /></svg>
      </button>
    );
  }
  const shown = rows.slice(0, visible);
  const first = shown.length > 0;
  return (
    <div className={"finder" + (big ? " big" : " topbox") + (compact && !big ? " compact" : "")} id={big ? undefined : "top-finder"} ref={box}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="M13.2 13.2 17 17" /></svg>
      <input id={big ? "home-find" : "find"} ref={input} type="text" autoComplete="off" spellCheck={false} placeholder={placeholder} aria-label={big ? "Search a class or a method" : "Open a class or a method"}
        role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={big ? "home-matches" : "matches"}
        aria-activedescendant={open && first ? (big ? "home-match-" : "match-") + Math.min(active, shown.length - 1) : undefined}
        value={value}
        onFocus={() => search(latest.current.trim())}
        onBlur={() => { if (compact && !big && !latest.current) setTimeout(() => { if (document.activeElement !== input.current && !box.current?.contains(document.activeElement)) setExpanded(false); }, 150); }}
        onChange={(e) => { setValue(e.target.value); latest.current = e.target.value; search(e.target.value.trim(), 180); }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            // The list closes first. Only when it is already closed does Esc leave the box.
            if (open) { e.stopPropagation(); dismiss(); } else { input.current?.blur(); }
          }
          if (e.key === "ArrowDown" && open && first) { e.preventDefault(); setActive((a) => Math.min(shown.length - 1, a + 1)); }
          if (e.key === "ArrowUp" && open && first) { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          if (e.key === "Enter" && open && first) { e.preventDefault(); choose(shown[Math.min(active, shown.length - 1)]); }
        }} />
      <kbd>/</kbd>
      {open && (
        <div id={big ? "home-palette" : "palette"} className="palette">
          {first && <div className="say hintline">{"Matches for \"" + typed.split(":")[0] + "\". Enter opens the first. Esc closes this list first, before anything else."}</div>}
          {say && <div className="say" role="status">{say}{busy && !first && <> <progress aria-hidden="true" style={{ width: "2.5em", height: "0.5em", verticalAlign: "middle" }} /></>}</div>}
          {!busy && limited && <div className="say">The server may have more class matches. Refine your search to find them.</div>}
          {!busy && methodLimited && <div className="say">Method search only checked available outlines for a limited set of classes.</div>}
          <div id={big ? "home-matches" : "matches"} role="listbox" aria-label="Search matches">
          {shown.map((row, i) => (
            <button type="button" id={(big ? "home-match-" : "match-") + i} role="option" aria-selected={i === active} className={i === active ? "on" : undefined} key={row.kind + row.name + (row.kind === "method" ? [row.method.name, row.method.line, ...row.method.params].join(":") : "")} onMouseEnter={() => setActive(i)} onClick={() => choose(row)}>
              <b className="mono">{row.kind === "class" ? row.name : methodLabel(row)}</b>
              <span>{line ? "watch " + (line[2] ? "lines " + line[1] + " to " + line[2] : "line " + line[1]) : kindOf(row)}</span>
            </button>
          ))}
          </div>
          {rows.length > PAGE_SIZE && <div className="say">
            Showing {shown.length} of {rows.length} matches found.
            {shown.length < rows.length && <button type="button" onClick={() => setVisible((size) => size + PAGE_SIZE)}>Show more</button>}
          </div>}
        </div>
      )}
    </div>
  );
}
