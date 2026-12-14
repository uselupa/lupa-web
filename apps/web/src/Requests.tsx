import { useEffect, useState } from "react";
import type { Shared } from "./shared";
import type { AppInfo } from "./lupa";
import { useRequests, type C } from "./RequestsState";
import { RequestDetail } from "./RequestDetail";
import { SendAgainPage } from "./RequestSend";
import { Badge, NoProgram, PAGE, QueriesPanel, StoragePage, clock, failed, hasApp, plural, resultOf, shortClass, since } from "./RequestsParts";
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
  return <input type="search" placeholder="Search an address, for example /orders" aria-label="Search requests" value={text} onChange={(e) => setText(e.target.value)} />;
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

function List({ c }: { c: C }) {
  const { list, info, filters } = c;
  if (c.failure) return <div className="rq-empty bad" role="alert">{c.failure}</div>;
  const filtered = Boolean(filters.status || filters.method || filters.q || filters.within);
  if (list.length === 0) {
    return (
      <div className="rq-empty">
        {filtered ? (
          <>
            <p>{"No request matches these filters. " + (info ? plural(info.count, "stored request") + " are hidden by them." : "")}</p>
            <button type="button" className="primary" onClick={() => c.clearFilters()}>Clear filters</button>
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
  const pages = Math.ceil(list.length / PAGE);
  const page = Math.min(c.page || 0, pages - 1);
  const shown = list.slice(page * PAGE, page * PAGE + PAGE);
  return (
    <>
      <div className="rq-table" role="table" aria-label="Requests">
        <div className="rq-tr rq-th" role="row"><span role="columnheader">Result</span><span role="columnheader">Method</span><span role="columnheader">Address</span><span role="columnheader">Took</span><span role="columnheader" className="rq-r">When</span></div>
        {shown.map((request) => {
          const r = resultOf(request);
          const exact = new Date(request.time).toString();
          return (
            <div className="rq-tr rq-row" role="row" key={request.id} tabIndex={0} aria-label={r.word + " " + r.code + ", " + request.method + " " + request.path + ", " + request.ms + " ms"} onClick={() => c.openRequest(request)} onKeyDown={(e) => { if (e.key === "Enter") c.openRequest(request); }}>
              <span role="cell" className={"rq-res " + r.tone}>{r.word + " "}<b className="mono">{r.code}</b></span>
              <span role="cell" className="rq-method mono">{request.method}</span>
              <span role="cell" className="rq-addr">
                <span className="mono">{request.path + (request.query ? "?" + request.query : "")}</span>
                {(request.error || request.slow || request.picked) && (
                  <span className="tags">
                    {request.error && <Badge text={shortClass(request.error)} tone="err" />}
                    {request.slow && <Badge text="Slow" tone="warn" />}
                    {request.picked && <Badge text="Picked" tone="ok" />}
                  </span>
                )}
                {request.errorMessage && <small className="bad">{request.errorMessage}</small>}
              </span>
              <span role="cell" className="rq-took">{request.ms.toLocaleString() + " ms"}</span>
              <span role="cell" className="rq-r rq-when" title={clock(request.time) + ", " + exact}>{since(request.time)}</span>
            </div>
          );
        })}
      </div>
      <div className="rq-foot">
        <span>{(page * PAGE + 1) + " to " + (page * PAGE + shown.length) + " of " + list.length.toLocaleString() + (list.length >= 500 ? " newest. Filter to narrow it down." : "")}</span>
        {pages > 1 && (
          <>
            <button type="button" disabled={page === 0} onClick={() => c.setPage(page - 1)}>Previous</button>
            <span className="muted">{"Page " + (page + 1) + " of " + pages}</span>
            <button type="button" disabled={page >= pages - 1} onClick={() => c.setPage(page + 1)}>Next</button>
          </>
        )}
      </div>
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
  const nothingEver = c.loaded && !c.failure && info && info.count === 0 && !filters.status && !filters.method && !filters.q && !filters.within;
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
              <SearchBox c={c} />
              <span className="rq-chips" role="group" aria-label="Time"><span>Time</span>
                <Chip on={!filters.within} label="Everything kept" onClick={() => c.toggleFilter("within", "")} />
                <Chip on={filters.within === String(DAY)} label="Last 24 hours" onClick={() => c.toggleFilter("within", String(DAY))} />
                <Chip on={filters.within === String(HOUR)} label="Last hour" onClick={() => c.toggleFilter("within", String(HOUR))} />
              </span>
              <span className="rq-chips" role="group" aria-label="Show"><span>Show</span>
                <Chip on={filters.status !== "failed"} label="All" onClick={() => { if (filters.status === "failed") c.toggleFilter("status", "failed"); }} />
                <Chip on={filters.status === "failed"} label="Only failures" onClick={() => { if (filters.status !== "failed") c.toggleFilter("status", "failed"); }} />
              </span>
            </div>
            <p className="rq-p">Filter by status number, and the exact time on each row.</p>
            <details className="rq-more" open={moreOpen || more} onToggle={(e) => setMoreOpen(e.currentTarget.open)}>
              <summary>More filters</summary>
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
            </details>
            {(filters.status || filters.method || filters.q || filters.within) && <div><button type="button" onClick={() => c.clearFilters()}>Clear filters</button></div>}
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
