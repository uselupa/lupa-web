import { useEffect, type ReactNode } from "react";
import { api } from "./lupa";
import { endpointShape, type C, type Req } from "./RequestsState";
import { Badge, LOCK_ICON, LOOK_TEXT, dateTime, failed, keptUntil, plural, prettyBody, resultOf, shortClass, since } from "./RequestsParts";
import { PageTitle } from "./Shell";

/** What the Trace tab says when this request has no trace: the board's own sentence, plus how to get one. */
const NO_TRACE = "No trace was recorded for this request. Trace appears after you trace the next request like this one: press Trace the next one like this.";
const TABS_NOTE = "The tab shows what the application did while it served this request. Trace appears after you trace the next request like this. Values at the error and Stack appear only for a request that ended in an exception.";

interface FlowEvent { at: number; kind: string; tag: string; text: string; source?: string; site?: string; ms?: number; note?: string; error: boolean }

/** Everything that happened inside one request, in the order it happened: log lines, database calls, calls to other services, the failure. */
function flowEvents(request: Req): FlowEvent[] {
  const events: FlowEvent[] = [];
  for (const line of request.logs || []) events.push({ at: line.ms, kind: "log", tag: line.level, text: line.text, source: line.logger, site: line.site, error: line.level === "ERROR" });
  for (const call of request.calls || []) {
    events.push({
      at: call.at || 0, kind: call.kind === "http" ? "http" : "db", tag: call.kind === "http" ? "HTTP" : "SQL", text: call.sql || "(SQL not known)", ms: call.ms, site: call.site, error: !!call.error,
      note: call.error ? call.error : call.kind === "http" ? (call.rows >= 0 ? "status " + call.rows : "") : (call.rows !== undefined ? call.rows + " row(s)" : "")
    });
  }
  if (request.error) {
    events.push({ at: request.ms, kind: "error", tag: "ERROR", text: shortClass(request.error) + (request.errorMessage ? ": " + request.errorMessage : ""), error: true, site: request.values && request.values[0] ? request.values[0].where + (request.values[0].line ? ":" + request.values[0].line : "") : "" });
  }
  return events.sort((x, y) => x.at - y.at);
}

function FlowView({ request }: { request: Req }) {
  const events = flowEvents(request);
  return (
    <div className="rflow">
      <div className="note">What the request did, in order. Log lines, database calls and calls to other services are always recorded; only the SQL and the address (without its query) are kept, never the values. Times are from the start of the request.</div>
      {events.map((event, index) => {
        const meta = [event.ms !== undefined ? event.ms + " ms" : "", event.note || "", event.source || ""].filter(Boolean).join(" · ");
        return (
          <div className={"rfl " + event.kind + (event.error ? " bad" : "")} key={index}>
            <span className="mono muted rat">{"+" + event.at + " ms"}</span>
            <b className="mono rtag">{event.tag}</b>
            <div className="rbody">
              <span className="mono">{event.text}</span>
              {meta && <small className="muted">{meta}</small>}
              {event.site && <small className="mono muted">{event.site}</small>}
            </div>
          </div>
        );
      })}
      {events.length === 0 && <div className="empty">Nothing was recorded inside this request.</div>}
    </div>
  );
}

function WhatHappened({ c, request }: { c: C; request: Req }) {
  const rows: ReactNode[] = [];
  const item = (text: string, tabKey?: string | null, label?: string) => {
    rows.push(
      <div className="rsum" key={rows.length}>
        <span>{text}</span>
        {tabKey && <button type="button" className="link small" onClick={() => c.setTab(tabKey)}>{label}</button>}
      </div>
    );
  };
  const failed = request.error || request.status >= 500;
  const frames: Req[] = request.values || [];
  const calls: Req[] = (request.calls || []).filter((call: Req) => call.kind !== "http");
  const outside: Req[] = (request.calls || []).filter((call: Req) => call.kind === "http");
  const logErrors = (request.logs || []).filter((line: Req) => line.level === "ERROR").length;
  if (request.error) {
    item("It failed with " + shortClass(request.error) + (request.errorMessage ? ": " + request.errorMessage : "") + ". The client got " + request.status + ".", "stack", "Stack");
    if (frames.length > 0) {
      const top = frames[0];
      const shown = top.vars.filter(([, value]: [string, string]) => value !== "***").slice(0, 4).map(([name, value]: [string, string]) => name + " = " + value);
      item("It happened in " + top.where + (top.line ? " at line " + top.line : "") + (shown.length ? ". At that moment: " + shown.join(", ") + "." : "."), "values", "Values at the error");
    } else {
      item("The values at the error were not captured this time. The next failure through the same code will have them.");
    }
  } else if (failed) {
    item("The server answered " + request.status + " without an exception that reached Lupa." + (logErrors ? " " + plural(logErrors, "error line") + " in the log." : ""), logErrors ? "logs" : null, "Logs");
  } else if (request.status >= 400) {
    item("The server refused it with " + request.status + ". This is a normal answer, not a crash." + (logErrors ? " " + plural(logErrors, "error line") + " in the log." : ""), logErrors ? "logs" : null, "Logs");
  }
  if (request.error && logErrors) item(plural(logErrors, "error line") + " in the log of this request.", "logs", "Logs");
  if (calls.length > 0) {
    const total = calls.reduce((sum, call) => sum + call.ms, 0);
    const seen = new Map<string, number>();
    for (const call of calls) seen.set(call.sql, (seen.get(call.sql) || 0) + 1);
    const repeated = [...seen.entries()].filter(([, times]) => times >= 5).sort((x, y) => y[1] - x[1])[0];
    if (repeated) {
      const where = (calls.find((call) => call.sql === repeated[0] && call.site) || {}).site;
      item("One query ran " + repeated[1] + " times" + (where ? ", from " + where : "") + " (one per row). One query for all the rows would replace them.", "calls", "Database");
    } else if (request.slow || total > request.ms / 2) {
      const slowest = calls.slice().sort((x, y) => y.ms - x.ms)[0];
      item("It took " + request.ms.toLocaleString() + " ms, " + total + " ms of it in " + plural(calls.length, "database call") + ". The slowest took " + slowest.ms + " ms" + (slowest.site ? ", from " + slowest.site : "") + ".", "calls", "Database");
    }
    if (!repeated && !(request.slow || total > request.ms / 2)) item("It made " + plural(calls.length, "database call") + ", " + total + " ms in total.", "calls", "Database");
    const writes = calls.filter((call) => /^\s*(insert|update|delete)/i.test(call.sql || ""));
    if (writes.length > 0) item("It changed data: " + writes.length + " write statement(s) ran.", "calls", "Database");
  } else if (request.slow) {
    item("It was slow: " + request.ms.toLocaleString() + " ms. Database calls are recorded from the next request after a driver is first used.");
  }
  if (outside.length > 0) {
    const bad = outside.filter((call) => call.error || call.rows >= 400);
    const names = outside.slice(0, 3).map((call) => call.sql + " (" + call.ms + " ms)").join("; ");
    item("It called " + plural(outside.length, "other service") + ": " + names + (outside.length > 3 ? "..." : "") + "." + (bad.length ? " " + bad.length + " of them failed." : ""), "flow", "Flow");
  }
  if (rows.length === 0) item("It finished normally in " + request.ms.toLocaleString() + " ms.");
  return <section className="panel rsummary">{rows}</section>;
}

function TraceBanner({ c, request }: { c: C; request: Req }) {
  const command = c.traceCmd;
  if (!command || command.app !== c.app || command.endpoint !== (request.trace ? request.trace.endpoint : endpointShape(request))) return null;
  if (command.state === "captured" && command.requestId === request.id) return null;
  const what = command.mode === "lines" ? "the lines of " + shortClass(command.class) + "." + command.method : "the calls";
  return (
    <div className="panel rtracebar">
      {command.state === "waiting" ? (
        <span>{"Waiting for the next " + command.endpoint + " to record " + what + ". It is recorded when it arrives, for at most two minutes; nothing else is recorded."}</span>
      ) : command.state === "captured" ? (
        <>
          <span>{"Recorded " + what + " of a request."}</span>
          <button type="button" className="primary small" onClick={async () => { await c.openRequest({ id: command.requestId }); c.setTab("trace"); }}>Open the trace</button>
        </>
      ) : (
        <>
          <span>{"No " + command.endpoint + " came in for two minutes, so nothing was recorded."}</span>
          <button type="button" className="small" onClick={() => c.armTrace(request, command.mode, command.mode === "lines" ? [0, command.class, command.method, command.from, command.to] : null)}>Try again</button>
        </>
      )}
    </div>
  );
}

function TraceView({ c, request }: { c: C; request: Req }) {
  const trace = request.trace;
  if (trace.mode === "lines") return <TraceLines c={c} trace={trace} />;
  const nodes: Req[] = trace.nodes || [];
  const total = Math.max(1, request.ms);
  return (
    <div className="rtrace">
      <div className="note">{"The methods of the application this request went through, in the order they were called, with how long each took. " +
        "Press Lines on a method to record it line by line, with its variables, on the next request like this one." + (trace.truncated ? " The trace was cut: it was longer than what is kept." : "")}</div>
      {nodes.map((node, index) => (
        <div className="rnode" key={index} style={{ paddingLeft: (18 + node[0] * 18) + "px" }}>
          <span className="mono rname"><b>{shortClass(node[1]) + "." + node[2]}</b><small className="muted">{" line " + node[3] + (node[4] > node[3] ? " to " + node[4] : "")}</small></span>
          <span className="mono muted rms">{node[6] < 0 ? "..." : node[6] + " ms"}</span>
          <span className="rbar" style={{ width: Math.max(2, Math.min(100, (node[6] / total) * 100)) + "%" }} />
          {c.me.write && <button type="button" className="link small" onClick={() => c.armTrace(request, "lines", node)}>Lines</button>}
        </div>
      ))}
      {nodes.length === 0 && <div className="empty">No method of the application ran in this request.</div>}
    </div>
  );
}

function TraceLines({ c, trace }: { c: C; trace: Req }) {
  const hits: Req[] = trace.lines || [];
  const className: string | undefined = hits[0] && hits[0][1];
  useEffect(() => { if (className) c.wantSource(className); });
  const cut = trace.truncated ? " The trace was cut: it was longer than what is kept." : "";
  const note = <div className="note">{"Every line of the method that ran in this request, in order, with the variables at that moment. Sensitive values are masked." + cut}</div>;
  if (hits.length === 0 || !className) return <div className="rtrace">{note}<div className="empty">No line of that method ran in this request.</div></div>;
  const source = c.sourceOf(className);
  const text: string[] | null = source && source.found && Array.isArray(source.lines) ? source.lines : null;
  const times = new Map<number, number>();
  const last = new Map<number, [string, string][]>();
  for (const hit of hits) { times.set(hit[2], (times.get(hit[2]) || 0) + 1); last.set(hit[2], hit[3]); }
  const shown = [...times.keys()].sort((a, b) => a - b);
  const out: ReactNode[] = [];
  if (text) {
    const lo = shown[0], hi = shown[shown.length - 1];
    for (let number = lo; number <= hi; number++) {
      const ran = times.has(number);
      const vars = (last.get(number) || []).map(([name, value]) => name + " = " + value).join("   ");
      out.push(
        <div className={"rcode" + (ran ? " ran" : "")} key={number}>
          <span className="mono muted rno">{String(number)}</span>
          <span className="mono rtxt">{String(text[number - 1] === undefined ? "" : text[number - 1])}</span>
          {ran && <small className="mono rvals">{((times.get(number) || 0) > 1 ? "x" + times.get(number) + "   " : "") + vars}</small>}
        </div>
      );
    }
    out.push(<div className="note" key="grey">Lines in grey did not run. The variables shown are the ones at the last time the line ran.</div>);
  } else {
    out.push(<div className="note" key="none">The source of this class is not connected, so only the line numbers are shown. Start the server with --sources to see the code here.</div>);
    hits.forEach((hit, index) => out.push(
      <div className="rcode ran" key={"h" + index}>
        <span className="mono muted rno">{"+" + hit[0] + " ms"}</span>
        <b className="mono rtxt">{"line " + hit[2]}</b>
        <small className="mono rvals">{hit[3].map(([name, value]: [string, string]) => name + " = " + value).join("   ")}</small>
      </div>
    ));
  }
  return (
    <div className="rtrace">
      {note}
      <div className="rtitle mono">{className + " , " + plural(hits.length, "line") + " ran"}</div>
      {out}
    </div>
  );
}

function Line({ label, value, masked }: { label: string; value: string; masked?: boolean }) {
  return <div className="dline c-fact"><span className="mono muted">{label}</span>{masked ? <Badge text={value} tone="mask" /> : <span className="mono">{value}</span>}</div>;
}

function Logs({ c, request }: { c: C; request: Req }) {
  const lines: Req[] = request.logs || [];
  if (lines.length === 0) return <div className="empty">No log lines were captured for this request. Lupa takes the lines the application writes through Logback or java.util.logging while it serves the request.</div>;
  const levels = ["ALL", ...new Set<string>(lines.map((line) => line.level))];
  const current = c.level || "ALL", word = c.logq.toLowerCase();
  return (
    <>
      <div className="rlogbar">
        <div className="seg">
          {levels.map((level) => {
            const count = level === "ALL" ? lines.length : lines.filter((line) => line.level === level).length;
            return <button type="button" key={level} aria-pressed={current === level} onClick={() => c.setLevel(level)}>{level === "ALL" ? "All " + count : level.charAt(0) + level.slice(1).toLowerCase() + " " + count}</button>;
          })}
        </div>
        <input type="search" placeholder="Search these log lines..." value={c.logq} onChange={(e) => c.setLogq(e.target.value)} />
      </div>
      <div className="stack" id="rlogs">
        {lines.filter((line) => !((current !== "ALL" && line.level !== current) || (word && !(line.text + " " + line.logger).toLowerCase().includes(word)))).map((line, index) => (
          <div className={"rlog " + line.level.toLowerCase()} key={index}>
            <span className="mono muted">{"+" + line.ms + " ms"}</span>
            <b className="mono lv">{line.level}</b>
            <span className="mono">{shortClass(line.logger) + "  " + line.text}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function Values({ c, request }: { c: C; request: Req }) {
  const frames: Req[] = request.values || [];
  if (frames.length === 0) return <div className="empty">No values were captured for this failure. Lupa starts watching the application's classes the first time a request fails in them, so the next failure that passes through the same code comes with the values of each method. The stack of this one is under Stack.</div>;
  const pick = Math.min(c.frame || 0, frames.length - 1);
  const frame = frames[pick];
  return (
    <>
      <div className="rframes">
        <div className="rstack">
          <h4>Stack, top first</h4>
          {frames.map((f, index) => (
            <button type="button" className="rframe" key={index} aria-pressed={index === pick} onClick={() => c.setFrame(index)}>
              <b className="mono">{index + " " + f.where}</b>
              <small className="muted">{(f.line ? "line " + f.line + ", " : "") + plural(f.vars.length, "variable")}</small>
            </button>
          ))}
        </div>
        <div className="rvars">
          <h4>{"Frame " + pick + ": " + frame.where + (frame.line ? ", line " + frame.line : "")}</h4>
          <span className="muted">Values when the exception was thrown. Sensitive ones are masked.</span>
          {frame.vars.map(([name, value]: [string, string], index: number) => (
            <div className="rvar" key={index}>
              <span className="mono muted">{name}</span>
              {value === "***" ? <Badge text="masked" tone="mask" /> : <span className="mono val">{value}</span>}
            </div>
          ))}
          {frame.vars.length === 0 && <div className="empty">This method has no local variables at that point.</div>}
        </div>
      </div>
      <div className="note">Read only. These values were captured when the error happened. Nothing runs again.</div>
    </>
  );
}

function Calls({ request }: { request: Req }) {
  const calls: Req[] = (request.calls || []).filter((call: Req) => call.kind !== "http");
  if (calls.length === 0) return <div className="empty">No database call was recorded in this request. Calls are recorded for requests served after a database driver is first used.</div>;
  const total = calls.reduce((sum, call) => sum + call.ms, 0);
  const seen = new Map<string, number>();
  for (const call of calls) seen.set(call.sql, (seen.get(call.sql) || 0) + 1);
  const repeated = [...seen.entries()].filter(([, times]) => times >= 5).sort((x, y) => y[1] - x[1])[0];
  const where = repeated ? (calls.find((call) => call.sql === repeated[0] && call.site) || {}).site : undefined;
  return (
    <>
      <div className="note">{plural(calls.length, "database call") + ", " + total + " ms in total. Only the SQL is kept, never the values bound to it."}</div>
      {repeated && (
        <div className="rerror">
          <b>{"The same query ran " + repeated[1] + " times in this one request" + (where ? ", from " + where : "") + "."}</b>
          <span className="mono">{repeated[0]}</span>
          <span className="muted">{"This is one query per row (N+1). Read the rows with one query that takes all the ids at once (where id in (...)) or a join, and the " + repeated[1] + " calls become one."}</span>
        </div>
      )}
      {calls.map((call, index) => (
        <div className={"rlog" + (call.error ? " error" : "")} key={index}>
          <span className="mono muted">{call.ms + " ms"}</span>
          <b className="mono lv">{call.kind + (call.rows !== undefined ? " " + call.rows : "")}</b>
          <span className="mono">{call.sql || "(SQL not known)" + (call.error ? "  " + call.error : "")}</span>
          {call.site && <small className="muted mono">{call.site}</small>}
        </div>
      ))}
    </>
  );
}

/** Where in the application the request failed: the method and line (from the values, else the stack) and the class to watch it in. */
export function errorSite(request: Req): { where: string; line: number; className: string | null } | null {
  if (!request.error) return null;
  const frames: { cls: string; method: string; line: number }[] = [];
  for (const m of String(request.stack || "").matchAll(/\bat ([\w.$]+)\.([\w$<>]+)\([^():]*:(\d+)\)/g)) frames.push({ cls: m[1], method: m[2], line: Number(m[3]) });
  const top = request.values && request.values[0];
  if (top) {
    const hit = frames.find((f) => shortClass(f.cls) + "." + f.method === top.where && (!top.line || f.line === top.line)) ?? frames.find((f) => shortClass(f.cls) + "." + f.method === top.where);
    return { where: top.where, line: top.line || (hit ? hit.line : 0), className: hit ? hit.cls : null };
  }
  const own = frames.find((f) => !/^(java|javax|jdk|sun|com\.sun|org\.springframework|org\.apache)\./.test(f.cls)) ?? frames[0];
  return own ? { where: shortClass(own.cls) + "." + own.method, line: own.line, className: own.cls } : null;
}

function Fact({ label, children, tone }: { label: string; children: ReactNode; tone?: string }) {
  return <div className="rq-fact"><dt>{label}</dt><dd className={tone}>{children}</dd></div>;
}

export function RequestDetail({ c, request }: { c: C; request: Req }) {
  const { list, info } = c;
  const index = list.findIndex((other) => other.id === request.id);
  const goTo = (target: Req) => { if (target) c.openRequest(target); };
  const waiting = c.traceCmd && c.traceCmd.state === "waiting" && c.traceCmd.app === c.app;
  const flowCount = flowEvents(request).length;
  const dbCount = (request.calls || []).filter((call: Req) => call.kind !== "http").length;
  const firstTab = request.trace ? "trace" : flowCount > 0 ? "flow" : "request";
  const tab = c.tab || firstTab;
  const tabs: [string, string][] = [["flow", "Flow" + (flowCount > 0 ? " " + flowCount : "")], ["trace", "Trace"], ["request", "Request"], ["response", "Response"], ["logs", "Logs" + (request.logs && request.logs.length ? " " + request.logs.length : "")], ["calls", "Database" + (dbCount ? " " + dbCount : "")], ["values", request.error ? "Values at the error" + (request.values && request.values.length ? " " + request.values.length : "") : ""], ["stack", request.error ? "Stack" : ""]];
  const back = () => c.leave();
  const id = request.id.split(".").pop();
  const r = resultOf(request);
  const site = errorSite(request);
  const names = (c.targets || []).map((t: Req) => t.name);
  const headers = Object.entries(request.headers || {});
  const bad = failed(request);

  let content: ReactNode;
  if (tab === "flow") content = <FlowView request={request} />;
  else if (tab === "trace") content = request.trace ? <TraceView c={c} request={request} /> : <div className="empty">{NO_TRACE}</div>;
  else if (tab === "request") {
    const rows = (
      <div className="stack">
        <Line label={request.method} value={request.path + (request.query ? "?" + request.query : "")} />
        {headers.map(([name, value]) => <Line key={name} label={name} value={String(value)} />)}
        <Line label="Authorization" value="Never stored" masked />
        <Line label="Cookie" value="Never stored" masked />
      </div>
    );
    content = request.requestBody ? (
      <>{rows}<div className="rbodyhead">{"Body stored, masked" + (request.requestType ? " · " + request.requestType : "")}</div><pre className="stackbox">{prettyBody(request.requestBody)}</pre></>
    ) : (
      <>{rows}<div className="note">No body was stored. Bodies are kept only when the application is started with lupa.capture.bodies=true (Spring Boot starter). Query values with a sensitive name are replaced by ***.</div></>
    );
  } else if (tab === "calls") content = <Calls request={request} />;
  else if (tab === "logs") content = <Logs c={c} request={request} />;
  else if (tab === "values") content = <Values c={c} request={request} />;
  else if (tab === "response") {
    const rows = <div className="stack"><Line label="Status" value={String(request.status)} /><Line label="Duration" value={request.ms.toLocaleString() + " ms"} /></div>;
    content = request.responseBody ? (
      <>{rows}<div className="rbodyhead">{"Response body, masked" + (request.responseType ? " · " + request.responseType : "")}</div><pre className="stackbox">{prettyBody(request.responseBody)}</pre></>
    ) : <>{rows}<div className="note">No response body was stored.</div></>;
  } else {
    content = (
      <>
        <pre className="stackbox">{request.stack || ""}</pre>
        <button type="button" className="small" onClick={() => { try { navigator.clipboard.writeText(request.stack || ""); } catch { /* the text can be selected by hand */ } }}>Copy stack trace</button>
      </>
    );
  }

  const wrong = request.error
    ? shortClass(request.error) + (site ? " in " + site.where + (site.line ? ", line " + site.line : "") : "") + (request.errorMessage ? ": " + request.errorMessage : "")
    : bad ? "The server answered " + request.status + " without an exception that reached Lupa." : request.status >= 400 ? "Nothing crashed. The server refused it with " + request.status + "." : "Nothing went wrong. It finished in " + request.ms.toLocaleString() + " ms.";

  return (
    <div className="rq">
      <PageTitle title={request.method + " " + request.path} pill={<>This app only: <b>{c.app}</b></>} lead="One request, with what went wrong." />
      <section className="rq-card" aria-label="This request">
        <div className="rq-idrow">
          <span className={"rq-mark " + r.tone} aria-hidden="true">{r.tone === "bad" ? "!" : ""}</span>
          <b className="rq-id mono">{request.method + " " + request.path + (request.query ? "?" + request.query : "")}</b>
          <span className={"rq-say " + r.tone}>{r.word + ", " + r.code}</span>
          <span className="rq-right"><button type="button" onClick={back}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4M9 5l-5 5 5 5" /></svg>Back to requests</button></span>
        </div>
        <dl className="rq-facts">
          <Fact label="When"><span className="mono" title={new Date(request.time).toString()}>{since(request.time, Date.now(), true) + ", took " + request.ms.toLocaleString() + " ms"}</span></Fact>
          <Fact label="What went wrong" tone={bad ? "bad" : undefined}><span className="mono">{wrong}</span></Fact>
          <Fact label="Headers">{headers.length === 0 ? <span className="mono muted">None stored</span> : <span className="mono">{headers.map(([n, v]) => <span key={n} className="rq-hline">{n + ": " + String(v)}</span>)}</span>}</Fact>
          <Fact label="Authorization"><span className="mono muted">Never stored</span></Fact>
          <Fact label="Cookie"><span className="mono muted">Never stored</span></Fact>
          <Fact label="Answer the client got"><span className="mono muted">{request.status + ", " + (request.responseBody ? request.responseBody.length.toLocaleString("en-GB") + " characters stored" : "size not stored")}</span></Fact>
          <Fact label="Kept until"><span className="mono muted">{request.picked ? "Until you unpick it" : dateTime(keptUntil(request, info))}</span></Fact>
        </dl>
        {!request.requestBody && <p className="rq-p">No body was stored. Bodies are kept only when the application is started with lupa.capture.bodies=true (Spring Boot starter). Query values with a sensitive name are replaced by ***.</p>}
        <div className="rq-bodies" aria-label="When the application turns bodies on">
          <b>When the application turns bodies on</b>
          {request.requestBody
            ? (request.requestBody.length <= 160 && !request.requestBody.includes("\n")
              ? <span className="mono">{"Body stored, masked: " + request.requestBody}{request.requestType && <small className="muted">{"   " + request.requestType}</small>}</span>
              : <><span>{"Body stored, masked" + (request.requestType ? " (" + request.requestType + ")" : "") + ":"}</span><pre className="stackbox">{prettyBody(request.requestBody)}</pre></>)
            : <span className="mono">Not stored for this request. Bodies are off unless the application turns them on (lupa.capture.bodies, off by default).</span>}
        </div>
        {names.length > 0 && <p className="rq-p">{"Sends to: " + names.join(", ") + ", from the list of test environments. A POST, PUT or DELETE is not sent unless the target is marked as having its own test data."}</p>}
        <div className="rq-lastrow">
          <span className="rq-p">Lupa leaves out passwords, cookies and keys when it stores a request.</span>
          {site && site.className && site.line > 0 && (
            <button type="button" disabled={!c.me.write} title={c.me.write ? undefined : "You can only look, so there are no Watch buttons."} onClick={() => c.watchLine(site.className as string, site.line)}>{"Watch line " + site.line}</button>
          )}
          <button type="button" onClick={() => c.setScreen("send")}>Send this request again</button>
        </div>
        {c.watchNote && <div className="rq-error" role="alert">{c.watchNote}</div>}
        {!c.me.write && <div className="rq-look" role="status">{LOCK_ICON}<span><b>You can only look.</b>{" Watch line and Send again are off. " + LOOK_TEXT}</span></div>}
      </section>
      <section className="rq-card rq-inside" aria-label="More about this request">
        <div className="rq-cardhead">
          <h2 className="rq-h">Inside this request</h2>
          <span className="rq-right rq-nav">
            <button type="button" disabled={!c.me.write || Boolean(waiting)} onClick={() => c.armTrace(request, "tree", null)}>Trace the next one like this</button>
            <button type="button" disabled={!c.me.write} onClick={async () => {
              try { c.setOpen(await api.send("/requests/pick", "POST", { id: request.id, picked: !request.picked })); c.setFailure(""); } catch (failure) { c.setFailure((failure as Error).message); }
              await c.load();
            }}>{request.picked ? "Unpick" : "Pick, keep it longer"}</button>
            <button type="button" disabled={index <= 0} onClick={() => goTo(list[index - 1])}>Newer</button>
            <button type="button" disabled={index < 0 || index >= list.length - 1} onClick={() => goTo(list[index + 1])}>Older</button>
          </span>
        </div>
        <TraceBanner c={c} request={request} />
        <WhatHappened c={c} request={request} />
        <div className="rtabs">
          {tabs.filter(([, label]) => label).map(([key, label]) => (
            <button type="button" className="rtab" key={key} aria-selected={tab === key} onClick={() => c.setTab(key)}>{label}</button>
          ))}
        </div>
        <div className="rq-tab">{content}</div>
        <p className="rq-tabsnote">{TABS_NOTE}</p>
      </section>
    </div>
  );
}
