import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "./lupa";
import type { Shared } from "./shared";
import { PageFrame, PageTitle, type PlaceKey } from "./Shell";

interface AuditRow { time: string; user: string; action: string; detail: string }

const words: Record<string, string> = {
  "probe.create": "started watching", "probe.delete": "stopped watching", "events.read": "looked at captured values",
  "account.create": "added a person", "account.delete": "removed a person", "masking.update": "changed what is hidden",
  "account.password": "changed a password", "app.connect": "connected a program", "app.disconnect": "disconnected a program"
};

/** What each filter shows. "Settings" is what changes how Lupa is set up: names, people, programs, request storage. */
const FILTERS = [
  ["all", "Everything", () => true],
  ["watches", "Started and stopped", (a: string) => a.startsWith("probe.")],
  ["values", "Looked at values", (a: string) => a === "events.read"],
  ["settings", "Settings", (a: string) => /^(masking|account|app|replay\.target)\./.test(a) || /^requests\.(limit|retention|start|stop)$/.test(a)]
] as const;

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
/** 04:14 for today; the date goes in front of the time for an earlier day. */
function clock(iso: string): string {
  const date = new Date(iso);
  if (isNaN(date.getTime())) return String(iso || "");
  const hm = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  return sameDay(date, new Date()) ? hm : date.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + " " + hm;
}

/** The History page: who started and stopped watches, and who looked at captured values. */
export function HistoryPage({ me }: Pick<Shared, "me">) {
  const [audit, setAudit] = useState<AuditRow[] | null>(null);
  const [failure, setFailure] = useState<{ status?: number; text: string } | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");

  useEffect(() => {
    let live = true;
    setAudit(null); setFailure(null);
    api.get<AuditRow[]>("/audit?limit=200").then((rows) => { if (live) setAudit([...rows].reverse()); })
      .catch((f: { status?: number; message: string }) => { if (live) setFailure({ status: f.status, text: f.status === 403 ? "Only people who can see every application can read the history." : "Could not load: " + f.message }); });
    return () => { live = false; };
  }, []);

  const test = FILTERS.find((f) => f[0] === filter)![2] as (a: string) => boolean;
  const shown = audit ? audit.filter((row) => test(row.action)) : null;
  const refused = failure?.status === 403;
  return (
    <div className="hx-page" id="history-page">
      <PageTitle title="History" pill={refused || !me.write ? <span className="wo-lookpill">Can only look</span> : "All applications"}
        lead={refused ? "The history lists who started and stopped watches and who looked at captured values." : "Who started and stopped watches, and who looked at captured values."} />
      {failure ? <section className="ac-card hx-fail" role="status"><p>{failure.text}</p></section> : (
        <>
          <p className="hx-intro">Newest first, the latest 200 entries. Every application shows in one list; the Details text names the application. "looked at captured values" is written at most once a minute for each reader and watch.</p>
          <div className="hx-filters" role="group" aria-label="Show">
            {FILTERS.map(([id, text]) => <button type="button" key={id} className={"hx-filter" + (filter === id ? " on" : "")} aria-pressed={filter === id} onClick={() => setFilter(id)}>{text}</button>)}
          </div>
          <section className="ac-card hx-card" aria-label="History">
            {!shown ? <div className="ac-none">Loading…</div> : shown.length === 0 ? <div className="ac-none">{audit && audit.length ? "Nothing in this list." : "Nothing is recorded yet."}</div> : (
              <table className="hx-table">
                <thead><tr><th scope="col">Time</th><th scope="col">Who</th><th scope="col">Did what</th><th scope="col">Details</th></tr></thead>
                <tbody>
                  {shown.map((row, index) => (
                    <tr key={index}>
                      <td className="mono muted">{clock(row.time)}</td>
                      <th scope="row">{row.user}</th>
                      <td>{words[row.action] || row.action}</td>
                      <td className="mono muted">{row.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}

/** History is a route layer above the page that was open. Escape closes only this layer. */
export function Drawer({ onClose, go, app, me }: Shared & { onClose(): void }) {
  const [top, setTop] = useState(56);
  const region = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const measure = () => { const bar = document.querySelector("header.top"); if (bar) setTop(Math.round(bar.getBoundingClientRect().bottom)); };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  useEffect(() => {
    region.current?.focus();
    const on = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (!event.repeat) onClose();
    };
    document.addEventListener("keydown", on, true);
    return () => document.removeEventListener("keydown", on, true);
  }, [onClose]);

  const place = (key: PlaceKey) => {
    if (key === "history") return;
    go(key === "workspace" ? { name: "home" } : { name: key === "all" ? "all" : key === "apps" ? "connect" : key });
  };

  return (
    <div ref={region} tabIndex={-1} className="hx-over" role="region" aria-label="History" style={{ top }}>
      <PageFrame current="history" app={app} page="History" onPlace={place} onHome={() => go({ name: "home" })}>
        <HistoryPage me={me} />
      </PageFrame>
    </div>
  );
}
