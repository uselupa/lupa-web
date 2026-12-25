import { useEffect, useRef, useState } from "react";
import type { Shared } from "./shared";
import type { AppInfo } from "./lupa";
import { DEFAULT_WITHIN, PAGE_STEP, SERVER_MAX, useRequests, type C } from "./RequestsState";
import { RequestDetail } from "./RequestDetail";
import { SendAgainPage } from "./RequestSend";
import { NoProgram, QueriesPanel, StoragePage, clock, failed, hasApp, plural, resultOf } from "./RequestsParts";
import { MidName, simpleName } from "./names";
import { PathName } from "./ListBits";
import { PageTitle } from "./Shell";

const HOUR = 3600000, DAY = 86400000;

function Chip({ on, label, onClick }: { on: boolean; label: string; onClick(): void }) {
  return <button type="button" aria-pressed={on} onClick={onClick}>{label}</button>;
}

function FilterRow({ c, field, value, label, count }: { c: C; field: "status" | "method" | "within"; value: string; label: string; count?: number | null }) {
  return (
    <button type="button" className="frow" aria-pressed={c.filters[field] === value} onClick={() => c.toggleFilter(field, value)}>
      <span className="grow">{label}</span>{count === undefined ? <span /> : <em>{Number(count).toLocaleString()}</em>}
    </button>
  );
}

function SearchBox({ c }: { c: C }) {
  const [text, setText] = useState(c.filters.q);
  const q = c.filters.q, search = c.search;
  useEffect(() => { setText((now) => (now.trim() === q ? now : q)); }, [q]);
  // the list is asked for 300 ms after the last key
  useEffect(() => {
    if (text.trim() === q) return;
    const timer = setTimeout(() => { search(text.trim()); }, 300);
    return () => clearTimeout(timer);
  }, [text, q, search]);
  return <input type="search" placeholder="Status, path or class" aria-label="Search requests" value={text} onChange={(e) => setText(e.target.value)} />;
}

/** The program the button "Requests of ..." goes to: another connected program, the first one that is online. */
function otherApp(apps: AppInfo[], app: string): string {
  const others = apps.filter((a) => a.app !== app);
  return (others.find((a) => a.agents.some((g) => g.online)) ?? others[0])?.app ?? "";
}

/** What a program that cannot report requests looks like: the board "Requests-not-available". */
function NotAvailable({ c, other, onOpenCode, onOther }: { c: C; other: string; onOpenCode(): void; onOther: (() => void) | null }) {
  return (
    <section className="rq-card rq-na" aria-label={"No requests to show for " + c.app}>
      <svg viewBox="0 0 20 20" className="rq-naicon" aria-hidden="true"><path d="M7 5h10M7 10h10M7 15h10M3 5h.01M3 10h.01M3 15h.01" /></svg>
      <div>
        <h2 className="rq-h">{"No requests to show for " + c.app}</h2>
        <p className="rq-p">Lupa records requests only for Java web applications on a servlet container, such as Spring Boot, Tomcat and Jetty. A program on Netty or Vert.x, and Python programs, cannot report them yet. The list is empty for that reason, not because nothing was called.</p>
      </div>
      <p className="rq-nap"><b>Watches on lines still work here.</b> Open a class, click a line and watch it. Nothing about watching depends on requests.</p>
      <div className="rq-actions">
        <button type="button" onClick={onOpenCode}>Open the code</button>
        {other && onOther && <button type="button" onClick={onOther}>{"Requests of " + other}</button>}
      </div>
    </section>
  );
}

/** The class shown in the Handler column: the handler the agent named, else (for a failure) the exception it ended in. */
function handlerShown(r: { handler?: string; error?: string }): { full: string; threw: boolean } {
  if (typeof r.handler === "string" && r.handler) return { full: r.handler, threw: false };
  return r.error ? { full: String(r.error), threw: true } : { full: "", threw: false };
}

/** The row that was opened last, kept while the page is open so Back returns to it. */
let lastOpened = "";

function List({ c }: { c: C }) {
  const { info, filters } = c;
  const [focus, setFocus] = useState(0);
  const [selected, setSelected] = useState(lastOpened);
  const box = useRef<HTMLDivElement>(null);
  const wasFocus = useRef(false);
  const list = c.list;
  const filtered = Boolean(filters.status || filters.method || filters.q || filters.within);
  const narrowed = Boolean(filters.status || filters.method || filters.q);
  const open = (r: { id: string }) => { lastOpened = r.id; setSelected(r.id); c.openRequest(r); };

  // j and k move, Enter opens, f shows only the failures. Typing in a field is never taken.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (/^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable || (t.tagName === "BUTTON" && e.key === "Enter"))) return;
      if (e.key === "f") { e.preventDefault(); c.toggleFilter("status", "failed"); return; }
      if (e.key !== "j" && e.key !== "k") return;
      e.preventDefault();
      const next = Math.max(0, Math.min(list.length - 1, focus + (e.key === "j" ? 1 : -1)));
      setFocus(next);
      wasFocus.current = true;
    };
    document.addEventListener("keydown", on);
    return () => document.removeEventListener("keydown", on);
  });
  useEffect(() => {
    if (!wasFocus.current) return;
    wasFocus.current = false;
    (box.current?.querySelector('[data-i="' + focus + '"]') as HTMLElement | null)?.focus();
  }, [focus]);

  if (c.failure) return <div className="rq-empty bad" role="alert">{c.failure}</div>;
  if (list.length === 0) {
    return (
      <div className="rq-empty">
        {narrowed ? (
          <>
            <p>{"No request matches these filters. " + (info ? plural(info.count, "stored request") + " are hidden by them." : "")}</p>
            <button type="button" className="primary" onClick={() => c.clearFilters()}>Clear filters</button>
          </>
        ) : filters.within && info && info.count > 0 ? (
          <>
            <p>{"No request in the " + (filters.within === String(HOUR) ? "last hour" : "last 24 hours") + ". " + plural(info.count, "stored request") + " are older."}</p>
            <button type="button" className="primary" onClick={() => c.setFilter("within", "")}>Show everything kept</button>
          </>
        ) : !c.loaded ? <p>Loading…</p>
          : info && !info.capturing ? <p>Requests are not stored right now, and nothing was stored before.</p>
          : (
            <>
              <p>{"Waiting for the first request. " + c.app + " is connected and Lupa is ready. As soon as a client calls it, the request is stored and shows up here within a few seconds."}</p>
              <pre className="stackbox">{"curl http://<address of " + c.app + ">/<any endpoint>"}</pre>
            </>
          )}
      </div>
    );
  }
  const inWindow = !info || narrowed ? null : filters.within === String(DAY) ? info.lastDay : filters.within === String(HOUR) ? info.lastHour : filters.within === "" ? info.count : null;
  const total = typeof inWindow === "number" ? inWindow : null;
  const canMore = c.wanted < SERVER_MAX && c.list.length >= c.wanted && (total === null || c.list.length < total);
  const atServerMax = c.list.length >= SERVER_MAX && (total === null || total > SERVER_MAX);
  // The Handler column is drawn only when the server named a handler for at least one row on screen.
  const showHandler = list.some((r) => typeof r.handler === "string" && r.handler !== "");
  return (
    <>
      {!showHandler && <p className="lr-nohandler">The agent does not report the handler class yet.</p>}
      <div className={"lr-table" + (showHandler ? "" : " nohandler")} role="table" aria-label="Requests" aria-rowcount={list.length} ref={box}>
        <div className="lr-tr lr-th" role="row"><span role="columnheader">Time</span><span role="columnheader">Method</span><span role="columnheader">Path</span><span role="columnheader">Status</span><span role="columnheader">Took</span>{showHandler && <span role="columnheader">Handler</span>}</div>
        {list.map((request, i) => {
          const r = resultOf(request);
          const handler = handlerShown(request);
          const path = request.path + (request.query ? "?" + request.query : "");
          const exact = new Date(request.time).toString();
          return (
            <div className={"lr-tr lr-row" + (selected === request.id ? " selected" : "")} role="row" key={request.id} data-i={i} tabIndex={i === Math.min(focus, list.length - 1) ? 0 : -1}
              aria-selected={selected === request.id} title={exact}
              aria-label={r.word + " " + r.code + ", " + request.method + " " + path + ", " + request.ms + " ms" + (handler.full ? ", " + (handler.threw ? "threw " : "handled by ") + handler.full : "")}
              onClick={() => { setFocus(i); open(request); }} onFocus={() => setFocus(i)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); open(request); } }}>
              <span role="cell" className="lr-time mono">{clock(request.time)}</span>
              <span role="cell" className="lr-method mono">{request.method}</span>
              <span role="cell" className="lr-path" title={path}><PathName path={path} />{!showHandler && handler.threw && <span className="lr-threw" title={handler.full}>{"threw " + simpleName(handler.full)}</span>}</span>
              <span role="cell" className={"lr-status " + r.tone}><b>{r.code}</b><span className="sr-only">{" " + r.word}</span></span>
              <span role="cell" className="lr-took">{request.ms.toLocaleString("en-GB") + " ms"}</span>
              {showHandler && (
                <span role="cell" className="lr-handler" title={handler.full}>
                  {handler.full && <>{handler.threw && <span className="lr-threw">threw </span>}<MidName name={simpleName(handler.full)} /></>}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="lr-foot">
        <span>{total !== null ? "Showing the newest " + c.list.length.toLocaleString("en-GB") + " of " + total.toLocaleString("en-GB") + "." : "Showing the newest " + list.length.toLocaleString("en-GB") + " that match."}</span>
        {canMore && <button type="button" onClick={() => c.loadOlder()}>{"Load " + PAGE_STEP + " older"}</button>}
        {atServerMax && <span>The server lists at most 500 at a time. Search or filter to reach older ones.</span>}
      </div>
      <p className="lr-keys"><kbd className="tiny">j</kbd> and <kbd className="tiny">k</kbd> move, <kbd className="tiny">Enter</kbd> opens, <kbd className="tiny">f</kbd> shows only failures</p>
    </>
  );
}

export function Requests(props: Shared & { setApp?: (app: string) => void; hasApp?: boolean }) {
  const c = useRequests(props);
  const { info, filters, list } = c;
  const [explained, setExplained] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  if (c.screen === "storage" && info) return <StoragePage c={c} info={info} />;
  if (c.open && c.screen === "send") return <SendAgainPage c={c} request={c.open} />;
  if (c.open) return <RequestDetail c={c} request={c.open} />;
  const count = (field: string) => info && info[field];
  const worst = list.find((request) => failed(request));
  const nothingEver = c.loaded && !c.failure && info && info.count === 0 && !filters.status && !filters.method && !filters.q;
  const narrowed2 = Boolean(filters.status || filters.method || filters.q || filters.within !== DEFAULT_WITHIN);
  const more = Boolean(filters.method || (filters.status && filters.status !== "failed"));
  if (!hasApp(props)) return <NoProgram title="Requests" lead="Kept so you can open one and see what went wrong." what="requests" go={props.go} />;
  const unavailable = Boolean(nothingEver) && !explained;
  const other = otherApp(props.apps, c.app);
  const switchTo = props.setApp ? () => props.setApp?.(other) : null;
  return (
    <div className="rq">
      <PageTitle title={"Requests to " + c.app} pill={<>This app only: <b>{c.app}</b></>} lead="Kept so you can open one and see what went wrong." />
      {unavailable ? (
        <NotAvailable c={c} other={other} onOpenCode={() => props.go({ name: "home" })} onOther={switchTo} />
      ) : (
        <>
          <section className="rq-card" aria-label="Find a request">
            <div className="rq-find">
              <label className="rq-timesel"><span className="sr-only">Time</span>
                <select aria-label="Time" value={filters.within} onChange={(e) => c.setFilter("within", e.target.value)}>
                  <option value="">Everything kept</option><option value={String(DAY)}>Last 24 hours</option><option value={String(HOUR)}>Last hour</option>
                </select>
              </label>
              <span className="rq-chips" role="group" aria-label="Show">
                <button type="button" aria-pressed={filters.status !== "failed"} onClick={() => { if (filters.status === "failed") c.toggleFilter("status", "failed"); }}>{"All" + (info ? " " + info.count.toLocaleString("en-GB") : "")}</button>
                <button type="button" aria-pressed={filters.status === "failed"} onClick={() => { if (filters.status !== "failed") c.toggleFilter("status", "failed"); }}>{"Only failures" + (info ? " " + Number(info.failed ?? 0).toLocaleString("en-GB") : "")}</button>
              </span>
              <SearchBox c={c} />
              <button type="button" className="rq-morebtn" aria-expanded={moreOpen || more} onClick={() => setMoreOpen(!(moreOpen || more))}>More filters</button>
              {info && <span className="rq-kept">{filters.within === String(DAY) ? Number(info.lastDay ?? 0).toLocaleString("en-GB") + " kept in the last 24 hours" : filters.within === String(HOUR) ? Number(info.lastHour ?? 0).toLocaleString("en-GB") + " kept in the last hour" : info.count.toLocaleString("en-GB") + " kept, for " + info.days + " days"}</span>}
            </div>
            <div className="rq-more" hidden={!(moreOpen || more)}>
              <div className="rq-morerows">
                <div><h4>Status</h4>
                  <FilterRow c={c} field="status" value="ok" label="2xx and 3xx" count={count("ok")} />
                  <FilterRow c={c} field="status" value="4xx" label="4xx" count={count("clientErrors")} />
                  <FilterRow c={c} field="status" value="5xx" label="5xx" count={count("serverErrors")} />
                </div>
                <div><h4>Why it deserves a look</h4>
                  <FilterRow c={c} field="status" value="error" label="Ended in an exception" count={count("exceptions")} />
                  <FilterRow c={c} field="status" value="slow" label={"Slow, over " + (info ? info.slowMs : 800) + " ms"} count={count("slow")} />
                  <FilterRow c={c} field="status" value="picked" label="Picked, kept longer" count={count("picked")} />
                </div>
                <div><h4>Method</h4>
                  {["GET", "POST", "PUT", "DELETE"].map((m) => <FilterRow key={m} c={c} field="method" value={m} label={m} />)}
                </div>
              </div>
            </div>
            {(narrowed2) && <div><button type="button" onClick={() => c.clearFilters()}>Clear filters</button></div>}
          </section>
          <section className="rq-card" aria-label="The requests">
            {info && !info.capturing && <div className="rq-warn" role="status">Requests are not stored right now. Older requests stay until their date. <button type="button" className="linkbtn" onClick={() => c.setScreen("storage")}>Change storage</button></div>}
            <List c={c} />
            {list.length > 0 && <p className="rq-p">Open a row to see what the client sent and what went wrong. Passwords, cookies and keys are never stored.</p>}
            {worst && <div><button type="button" onClick={() => c.openRequest(worst)}>Open the failed request</button></div>}
          </section>
        </>
      )}
      {explained && <NotAvailable c={c} other={other} onOpenCode={() => props.go({ name: "home" })} onOther={switchTo} />}
      {info && !unavailable && (
        <div className="rq-two">
          <section className="rq-card" aria-label={"Storage for " + c.app}>
            <div className="rq-cardhead"><h2 className="rq-h">{"Storage for " + c.app}</h2><span className="rq-pill">{"This app only: "}<b>{c.app}</b></span></div>
            <p className="rq-p">{"How long and how much of this app is kept: " + info.days + " days, at most " + Number(info.maxMb).toLocaleString("en-GB") + " MB (" + Math.round((info.usedKb || 0) / 1024 * 10) / 10 + " MB used)."}</p>
            <div><button type="button" onClick={() => c.setScreen("storage")}>{"Change for " + c.app}</button></div>
          </section>
          <section className="rq-card" aria-label="Storage rules for every app">
            <div className="rq-cardhead"><h2 className="rq-h">Storage rules for every app</h2><span className="rq-pill">All apps</span></div>
            <p className="rq-p">{"Applies to all connected apps. Currently: requests are kept " + info.days + " days. Bodies are kept only when an application turns that on."}</p>
            <div><button type="button" onClick={() => c.setScreen("storage")}>Change for all apps</button></div>
          </section>
        </div>
      )}
      {info && !unavailable && <QueriesPanel c={c} />}
      {!unavailable && <p className="rq-foottext">Only Java servlet applications report requests. <button type="button" className="rq-link" aria-expanded={explained} onClick={() => setExplained(!explained)}>What an app that cannot report looks like</button>.</p>}
    </div>
  );
}
