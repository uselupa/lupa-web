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
  const [rows, setRows] = useState<Row[]>([]);
  const [active, setActive] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef("");
  const timer = useRef<number | undefined>(undefined);
  const veryNarrow = useNarrow(480);
  latest.current = value;

  const typed = value.trim();
  const line = /:(\d+)(?:-(\d+))?$/.exec(typed);

  const search = async (text: string) => {
    setOpen(true);
    if (text.length < 2 || !app) {
      setRows([]);
      setSay(app ? "Type a few letters of a class name, for example Order. A line or a block also works: OrderService:42 or OrderService:40-58." : "No application is connected yet.");
      return;
    }
    const name = text.split(":")[0];
    const wanted = (name.split(".").pop() ?? "").toLowerCase();
    try {
      const found = (await api.get<string[]>("/classes?app=" + encodeURIComponent(app) + "&q=" + encodeURIComponent(name.split(".").pop() ?? ""))).slice(0, 12);
      if (latest.current.trim() !== text) return;
      // Other classes of the same packages, so a method name finds methods in classes whose own name does not match.
      let others: string[] = [];
      if (!line && wanted.length >= 2) {
        const known = [...recentClasses(app, props.probes, props.me.name), ...props.probes.filter((p) => p.app === app).map((p) => p.class)];
        const roots = [...new Set(known.map((c) => (c.includes(".") ? c.split(".")[0] : "")).filter((r) => r.length >= 2))];
        if (roots.length === 0) roots.push(app);
        const lists = await Promise.all(roots.slice(0, 3).map((r) => api.get<string[]>("/classes?app=" + encodeURIComponent(app) + "&q=" + encodeURIComponent(r)).catch(() => [] as string[])));
        if (latest.current.trim() !== text) return;
        others = [...new Set(lists.flat())].filter((c) => !found.includes(c)).slice(0, 12);
      }
      const build = (): Row[] => {
        const out: Row[] = [];
        for (const c of found) {
          const list = knownMethods(app, c);
          out.push({ kind: "class", name: c, methods: list ? list.length : null });
        }
        if (wanted) for (const c of [...found, ...others]) {
          const list = knownMethods(app, c);
          if (list) for (const m of list) if (bare(m.name).toLowerCase().includes(wanted) && !m.name.startsWith("new ")) out.push({ kind: "method", name: c, method: m });
        }
        const methods = out.filter((r) => r.kind === "method");
        return methods.length ? [...out.filter((r) => r.kind === "class").slice(0, 8), ...methods].slice(0, 14) : out.slice(0, 14);
      };
      setRows(build()); setActive(0);
      const none = () => "The application has not used a class" + (wanted && !line ? " or a method" : "") + " with “" + name + "” in its name yet.";
      setSay(found.length === 0 && others.length === 0 ? none() : "");
      // The first few classes are described, to say how many methods they have and to find methods by name.
      if (!line) {
        await Promise.all([...found.slice(0, 4), ...others].slice(0, 12).map((c) => describeClass(app, c)));
        if (latest.current.trim() === text) { const built = build(); setRows(built); if (built.length === 0) setSay(none()); else setSay(""); }
      }
    } catch (failure) { setRows([]); setSay("Could not search: " + (failure as Error).message); }
  };

  useEffect(() => {
    const on = (event: KeyboardEvent) => {
      const tag = document.activeElement ? document.activeElement.tagName : "";
      if (slash && event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !/^(INPUT|SELECT|TEXTAREA)$/.test(tag) && !(document.activeElement as HTMLElement | null)?.isContentEditable) {
        event.preventDefault(); setExpanded(true); setTimeout(() => input.current?.focus(), 0);
      }
    };
    const click = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
    const ask = (event: Event) => {
      if (big) return;
      const text = String((event as CustomEvent).detail ?? "");
      setExpanded(true); setValue(text); latest.current = text;
      setTimeout(() => { input.current?.focus(); search(text.trim()); }, 0);
    };
    document.addEventListener("keydown", on);
    document.addEventListener("click", click);
    window.addEventListener(FIND_EVENT, ask);
    return () => { document.removeEventListener("keydown", on); document.removeEventListener("click", click); window.removeEventListener(FIND_EVENT, ask); clearTimeout(timer.current); };
  }, [slash, big, app]);

  const choose = async (row: Row) => {
    setOpen(false);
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
  const first = rows.length > 0;
  return (
    <div className={"finder" + (big ? " big" : " topbox") + (compact && !big ? " compact" : "")} id={big ? undefined : "top-finder"} ref={box}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="M13.2 13.2 17 17" /></svg>
      <input id={big ? "home-find" : "find"} ref={input} type="text" autoComplete="off" spellCheck={false} placeholder={placeholder} aria-label={big ? "Search a class or a method" : "Open a class or a method"}
        aria-expanded={open} aria-controls={big ? "home-palette" : "palette"}
        value={value}
        onFocus={() => search(typed)}
        onBlur={() => { if (compact && !big && !latest.current) setTimeout(() => { if (document.activeElement !== input.current && !box.current?.contains(document.activeElement)) setExpanded(false); }, 150); }}
        onChange={(e) => { setValue(e.target.value); latest.current = e.target.value; clearTimeout(timer.current); const text = e.target.value.trim(); timer.current = window.setTimeout(() => search(text), 180); }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            // The list closes first. Only when it is already closed does Esc leave the box.
            if (open) { e.stopPropagation(); setOpen(false); } else { input.current?.blur(); }
          }
          if (e.key === "ArrowDown" && open && first) { e.preventDefault(); setActive((a) => Math.min(rows.length - 1, a + 1)); }
          if (e.key === "ArrowUp" && open && first) { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          if (e.key === "Enter" && open && first) { e.preventDefault(); choose(rows[Math.min(active, rows.length - 1)]); }
        }} />
      <kbd>/</kbd>
      {open && (
        <div id={big ? "home-palette" : "palette"} className="palette" role="listbox">
          {first && <div className="say hintline">{"Matches for \"" + typed.split(":")[0] + "\". Enter opens the first. Esc closes this list first, before anything else."}</div>}
          {!first && say && <div className="say">{say}</div>}
          {rows.map((row, i) => (
            <button type="button" role="option" aria-selected={i === active} className={i === active ? "on" : undefined} key={row.kind + row.name + (row.kind === "method" ? row.method.line : "")} onMouseEnter={() => setActive(i)} onClick={() => choose(row)}>
              <b className="mono">{row.kind === "class" ? row.name : methodLabel(row)}</b>
              <span>{line ? "watch " + (line[2] ? "lines " + line[1] + " to " + line[2] : "line " + line[1]) : kindOf(row)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
