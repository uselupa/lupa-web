import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./lupa";
import { details, did as doing } from "./historyWords";

interface AuditRow { time: string; user: string; action: string; detail: string }

/** What each filter shows. "Settings" is what changes how Lupa is set up: names, people, programs, request storage. */
const FILTERS = [
  ["all", "Everything", () => true],
  ["watches", "Started and stopped", (a: string) => a.startsWith("probe.")],
  ["values", "Looked at values", (a: string) => a === "events.read"],
  ["signins", "Sign-ins", (a: string) => a.startsWith("session.")],
  ["settings", "Settings", (a: string) => /^(masking|account|app|replay\.target)\./.test(a) || /^requests\.(limit|retention|start|stop)$/.test(a)]
] as const;

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
/** The clock time and, for an earlier day, the date. */
function clock(iso: string): { time: string; day: string } {
  const date = new Date(iso);
  if (isNaN(date.getTime())) return { time: String(iso || ""), day: "" };
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  return { time, day: sameDay(date, new Date()) ? "" : date.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) };
}

const FOCUSABLE = "button:not([disabled]), input:not([disabled]), [tabindex='0']";

/**
 * History as an overlay at #/history (Data-History): one step in the browser history, drawn over the page that was open.
 * Focus goes to the heading; Tab stays inside; the page behind is inert; Esc (first the person filter, then the overlay), Back and Close close it.
 * `onClose` is history.back(): the owner of the address does the rest. When it closes, the focus goes back to the Menu button, else to the page heading.
 */
export function HistoryOverlay({ to, onClose }: { to: string; onClose(): void }) {
  const [audit, setAudit] = useState<AuditRow[] | null>(null);
  const [failure, setFailure] = useState<{ status?: number; text: string } | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  const [person, setPerson] = useState("");
  const [stop, setStop] = useState(0);
  const rows = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const closer = useRef(onClose);
  closer.current = onClose;

  useEffect(() => {
    let live = true;
    api.get<AuditRow[]>("/audit?limit=200").then((rows) => { if (live) setAudit([...rows].reverse()); })
      .catch((f: { status?: number; message: string }) => {
        if (!live) return;
        setFailure({ status: f.status, text: f.status === 403 ? "Only people who can see every application can read the history." : "Could not load: " + f.message });
      });
    return () => { live = false; };
  }, []);

  // The page behind is covered: it takes no Tab and is not read out. When the overlay closes the focus goes to the Menu button, else to the page heading.
  useEffect(() => {
    const behind = Array.from(document.querySelectorAll<HTMLElement>("main.view, .shellcrumbs, nav[aria-label='Watches and classes'], header.top"));
    const held = behind.filter((node) => !node.hasAttribute("inert"));
    held.forEach((node) => node.setAttribute("inert", ""));
    heading.current?.focus();
    const on = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault(); event.stopPropagation();
        if (document.activeElement === field.current && field.current && field.current.value) setPerson(""); else closer.current();
        return;
      }
      if (event.key === "/" && !(event.target instanceof HTMLInputElement) && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); field.current?.focus(); return; }
      if (event.key !== "Tab" || !panel.current) return;
      const stops = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (stops.length === 0) return;
      const at = stops.indexOf(document.activeElement as HTMLElement);
      event.preventDefault();
      stops[at < 0 ? (event.shiftKey ? stops.length - 1 : 0) : (at + (event.shiftKey ? stops.length - 1 : 1)) % stops.length].focus();
    };
    document.addEventListener("keydown", on, true);
    return () => {
      document.removeEventListener("keydown", on, true);
      held.forEach((node) => node.removeAttribute("inert"));
      (document.querySelector<HTMLElement>(".menubtn") ?? document.querySelector<HTMLElement>("main.view h1"))?.focus();
    };
  }, []);

  const counts = useMemo(() => FILTERS.map(([, , test]) => (audit ? audit.filter((row) => (test as (a: string) => boolean)(row.action)).length : 0)), [audit]);
  const test = FILTERS.find((f) => f[0] === filter)![2] as (a: string) => boolean;
  const needle = person.trim().toLowerCase();
  const shown = audit ? audit.filter((row) => test(row.action) && (!needle || (row.user + " " + details(row.action, row.detail) + " " + doing(row.action)).toLowerCase().includes(needle))) : null;

  // The rows are one Tab stop: the row that is current. Up, Down, Home, End, PageUp and PageDown move inside the list.
  const at = shown ? Math.max(0, Math.min(stop, shown.length - 1)) : 0;
  const move = (event: React.KeyboardEvent) => {
    if (!shown || shown.length === 0) return;
    const jump = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : event.key === "PageDown" ? 10 : event.key === "PageUp" ? -10 : 0;
    const next = event.key === "Home" ? 0 : event.key === "End" ? shown.length - 1 : jump ? Math.max(0, Math.min(shown.length - 1, at + jump)) : -1;
    if (next < 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    setStop(next);
    requestAnimationFrame(() => rows.current?.querySelector<HTMLElement>('[data-i="' + next + '"]')?.focus());
  };

  return (
    <>
      <div className="hxo-scrim" onClick={onClose} />
      <aside className="hxo" id="history-page" role="dialog" aria-modal="true" aria-labelledby="hxo-h" ref={panel}>
        <div className="hxo-head">
          <h2 id="hxo-h" tabIndex={-1} ref={heading}>History</h2>
          <span className="hxo-addr mono">#/history</span>
          <button type="button" className="hxo-close" onClick={onClose}>Close</button>
        </div>
        {failure ? <div className="ac-none dashed hxo-fail" role="status">{failure.text}</div> : (
          <>
            <p className="hxo-lead">Who started, stopped and looked. Newest first, the latest 200.</p>
            <div className="hxo-filters">
              <div className="hxo-chips" role="group" aria-label="Show">
                {FILTERS.map(([id, text], i) => (
                  <button type="button" key={id} className={"hxo-chip" + (filter === id ? " on" : "")} aria-pressed={filter === id} onClick={() => { setFilter(id); setStop(0); }}>
                    {text}{audit && <span className="tiny" data-tiny="">{counts[i]}</span>}
                  </button>
                ))}
              </div>
              <label className="hxo-person">
                <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="9" cy="9" r="5.5" /><path d="M13.2 13.2 17 17" /></svg>
                <input ref={field} value={person} placeholder="Person or class" aria-label="Person or class" autoComplete="off" onChange={(e) => { setPerson(e.target.value); setStop(0); }} />
                <span className="tiny keyhint" data-tiny="" aria-hidden="true">/</span>
              </label>
            </div>
            <div className="hxo-rows" role="list" aria-label="History" ref={rows} onKeyDown={move}>
              {!shown ? <div className="ac-none">Loading…</div> : shown.length === 0 ? <div className="ac-none">{audit && audit.length ? "Nothing in this list." : "Nothing is recorded yet."}</div> : shown.map((row, index) => {
                const when = clock(row.time);
                const did = doing(row.action);
                const what = details(row.action, row.detail);
                return (
                  <div className="hxo-row" role="listitem" tabIndex={index === at ? 0 : -1} data-i={index} onFocus={() => setStop(index)} key={index} aria-label={(when.day ? when.day + " " : "") + when.time + ", " + row.user + ", " + did + ", " + what}>
                    <span className="hxo-time mono"><span>{when.time}</span>{when.day && <span className="tiny" data-tiny="">{when.day}</span>}</span>
                    <b className="hxo-who">{row.user}</b>
                    <span className="hxo-did">{did}</span>
                    <span className="hxo-detail" title={what}>{what}</span>
                  </div>
                );
              })}
            </div>
            <p className="hxo-foot">{"Esc or Back closes this and returns you to " + to + "."}</p>
          </>
        )}
      </aside>
    </>
  );
}
