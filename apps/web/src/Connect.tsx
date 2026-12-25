import { useCallback, useEffect, useRef, useState } from "react";
import { api, serverBase } from "./lupa";
import type { Shared } from "./shared";
import { ConfirmBox, disconnectText } from "./ConfirmBox";
import { LockIcon } from "./ReadOnly";
import { PageTitle } from "./Shell";

interface Found {
  refused?: string;
  key?: string;
  host?: string;
  enabled?: boolean;
  available?: boolean;
  why?: string;
  processes?: Proc[];
  hosts?: Machine[];
}
interface Proc {
  pid: number; name: string; app: string; language?: string; joinable?: boolean; worker?: boolean; connected?: boolean;
  version?: string; detail?: string; at?: string; machine?: string; inner?: number; started?: string; host?: string; problem?: string;
}
interface Machine { id: string; host: string; available?: boolean; why?: string; user?: string; processes?: Proc[] }
interface Joining { id: string; name: string; label: string; pid: number; detail: string; since: number; failed?: boolean; note?: string }
interface Row { key: string; app: string; agent?: string; host?: string; pid?: number; online: boolean; commit?: string; seen?: string; proc?: Proc }

/** A program is known by the machine it runs on and its process number there. */
const idOf = (p: Proc) => (p.host || "") + "#" + p.pid;

const clock = (iso?: string) => {
  const date = new Date(iso ?? "");
  return isNaN(date.getTime()) ? "" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
};

/** When a program was last heard from: "14:02" today, "12 Dec, 14:02" on another day, "" when the server did not say. */
function lastSeen(iso?: string): string {
  const date = new Date(iso ?? "");
  if (isNaN(date.getTime())) return "";
  const time = clock(iso);
  return date.toDateString() === new Date().toDateString() ? time : date.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) + ", " + time;
}

/** "Java, demo.Hard, process 477, started 04:11": what Lupa knows about a program, in the board's order. */
/** The person's own start of a Python program with lupa run in front. Its options are not sent by the server (they can hold passwords), so "…" stands for them. */
export function runLine(p: Pick<Proc, "name" | "detail">): string {
  const first = p.detail || p.name;
  if (/\.py$/.test(first)) return "lupa run python " + first + " …";
  return first.includes("/") ? "lupa run " + p.name + " …" : "lupa run python -m " + first + " …";
}

function describeProc(p: Proc): string {
  const kind = p.language === "python" ? "Python" + (p.version ? " " + p.version : "") : "Java";
  const parts = [kind];
  if (p.detail) parts.push(p.detail);
  if (p.at) parts.push("in container " + p.at);
  parts.push("process " + p.pid);
  const began = clock(p.started);
  if (began) parts.push("started " + began);
  return parts.join(", ");
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The key is never drawn: these dots are always the same length, whatever the key is. */
const DOTS_RUN = "••••••••";
const DOTS_AGENT = "••••••••••••";

function copyText(text: string): Promise<boolean> {
  const fallback = () => {
    const area = document.createElement("textarea");
    area.value = text; area.setAttribute("readonly", ""); area.style.position = "fixed"; area.style.opacity = "0";
    document.body.appendChild(area); area.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    area.remove();
    return ok;
  };
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(() => true, () => fallback());
  return Promise.resolve(fallback());
}

/** The Copy button: gives the real text, whatever the box shows. */
function CopyButton({ text, label, disabled }: { text: string; label: string; disabled?: boolean }) {
  const [shown, setShown] = useState(label);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <button type="button" className="ac-copy" disabled={disabled} onClick={() => {
      copyText(text).then((ok) => {
        setShown(ok ? "Copied" : "Select and copy");
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setShown(label), 1800);
      });
    }}>{shown}</button>
  );
}

/** A dark box with a line to copy. `shown` is what is drawn (the key hidden), `real` is what Copy gives. */
function Line({ shown, real, noCopy }: { shown: string; real: string; noCopy?: boolean }) {
  return (
    <div className="ac-line">
      <pre className="mono">{shown}</pre>
      {!noCopy && <CopyButton text={real} label="Copy" />}
    </div>
  );
}

type Way = [id: string, label: string, short: string, note: string, command: string | null];
const PY = "Needs Python 3.12 or newer. ";
const WAYS: [string, Way[]][] = [
  ["Java and Kotlin", [
    ["jar", "Jar: Spring Boot, Quarkus, Micronaut, Ktor, Kotlin", "Jar", "Build the jar as you always do and put lupa run in front of the command you already use. Nothing else changes.", "java -jar target/my-app.jar"],
    ["maven", "Maven", "Maven", "Works, but Maven's own JVM may show up in the list as well. For a clean list build the jar and use the jar option.", "mvn spring-boot:run"],
    ["gradle", "Gradle", "Gradle", "Works, but Gradle's own JVM may show up as well. For a clean list build the jar and use the jar option.", "./gradlew bootRun"],
    ["tomcat", "Tomcat", "Tomcat", "Start Tomcat in the foreground through lupa run. Every web application inside it is covered.", "./bin/catalina.sh run"],
    ["starter", "Spring Boot starter, in the build", "Spring Boot starter in the build", "If you would rather have it in the project: add the starter and two lines to application.properties. No start command changes, and it does not matter where the program runs.", null],
  ]],
  ["Python", [
    ["script", "Script", "Script", PY + "Put lupa run in front of the command you already use.", "python app.py"],
    ["django", "Django", "Django", PY + "The development server. In production use the gunicorn option.", "python manage.py runserver"],
    ["flask", "Flask", "Flask", PY + "The development server. In production use the gunicorn option.", "flask run"],
    ["fastapi", "FastAPI, Starlette, any ASGI server", "FastAPI", PY, "uvicorn main:app --workers 4"],
    ["gunicorn", "gunicorn: Django, Flask in production", "gunicorn", PY, "gunicorn app:app --workers 4"],
    ["celery", "Celery", "Celery", PY + "Start each worker through lupa run.", "celery -A tasks worker"],
  ]],
  ["Something else", [
    ["other", "Any command or script", "any command or script", "Whatever starts your program, even a shell script that starts several. Lupa joins every Java and Python program it starts.", "./start.sh"],
    ["env", "Settings in variables", "settings in variables", "Set these once, for example in a service file, and the command gets shorter.", null],
  ]],
];
const PLACES: [string, string][] = [["machine", "This machine or a server"], ["docker", "Docker (Dockerfile)"], ["compose", "Docker Compose"], ["k8s", "Kubernetes"]];

/** The text to copy for one way and one place. `key` is what goes where the key goes. */
function build(way: Way, place: string, address: string, key: string): { note: string; placeNote: string; text: string; fixed: boolean } {
  const fixed = way[0] === "starter" || way[0] === "env";
  const tail = way[4] ?? "";
  const asList = (text: string) => text.replace("target/my-app.jar", "/app/my-app.jar").split(" ").join("\", \"");
  const there = "Inside a container this machine is not 127.0.0.1: use the server's address as the container sees it. ";
  let note = way[3], placeNote = "", text: string;
  if (way[0] === "starter") {
    text = "<dependency>\n  <groupId>io.github.uselupa</groupId>\n  <artifactId>lupa-spring-boot-starter</artifactId>\n  <version>0.42.0</version>\n</dependency>\n\nlupa.server=" + address + "\nlupa.key=" + key;
  } else if (way[0] === "env") {
    text = "LUPA_SERVER=" + address + "\nLUPA_APP=my-app\nLUPA_AGENT_KEY=" + key + "\n\n./lupa-agent/lupa run -- java -jar my-app.jar";
  } else if (place === "docker") {
    placeNote = "Copy the lupa-agent folder into the image and start the program through it. " + there.trim();
    note += " " + placeNote;
    text = "COPY lupa-agent /lupa\nENV LUPA_SERVER=" + address + " LUPA_APP=my-app LUPA_AGENT_KEY=" + key + "\nENTRYPOINT [\"/lupa/lupa\", \"run\", \"--\", \"" + asList(tail) + "\"]";
  } else if (place === "compose") {
    placeNote = "Mount the folder instead of changing the image.";
    note += " " + placeNote;
    text = "services:\n  my-app:\n    volumes:\n      - ./lupa-agent:/lupa:ro\n    environment:\n      LUPA_SERVER: " + address + "\n      LUPA_APP: my-app\n      LUPA_AGENT_KEY: " + key + "\n    command: [\"/lupa/lupa\", \"run\", \"--\", \"" + asList(tail) + "\"]";
  } else if (place === "k8s") {
    placeNote = "Put the lupa-agent folder in the image as for Docker, then set these on the container. Use the server's service address, not 127.0.0.1.";
    note += " " + placeNote;
    text = "env:\n  - { name: LUPA_SERVER, value: \"" + address + "\" }\n  - { name: LUPA_APP, value: my-app }\n  - { name: LUPA_AGENT_KEY, value: \"" + key + "\" }\ncommand: [\"/lupa/lupa\", \"run\", \"--\", \"" + asList(tail) + "\"]";
  } else {
    placeNote = "Unpack lupa-agent.zip next to the program.";
    note += " " + placeNote;
    text = "./lupa-agent/lupa run --server " + address + " --app my-app --key " + key + " -- " + tail;
  }
  return { note, placeNote, text, fixed };
}

// What was typed for each process, kept while the screen is left and come back to.
const NAMES: Record<string, string> = {};

function Pick({ label, options, value, onChange }: { label: string; options: [string, string][]; value: string; onChange(v: string): void }) {
  return (
    <label className="ac-pick">{label}
      <select className="waypick" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
    </label>
  );
}

const Lock = () => <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="4.5" y="9" width="11" height="8" rx="2" /><path d="M7 9V6.5a3 3 0 0 1 6 0V9" /></svg>;

type Page = "main" | "choose" | "places";

export function Connect({ apps, probes, me, go, setStatus, refresh }: Shared) {
  const [asking, setAsking] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [page, setPage] = useState<Page>("main");
  const [way, setWay] = useState("jar");
  const [place, setPlace] = useState("machine");
  const [joining, setJoining] = useState<Joining | null>(null);
  const [looking, setLooking] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [staleOpen, setStaleOpen] = useState<boolean | null>(null);   // null: the default, open for up to 3 programs and closed for more
  const [, redraw] = useState(0);
  const live = useRef(true);
  const appsRef = useRef(apps);
  appsRef.current = apps;
  const agentCard = useRef<HTMLDivElement>(null);

  const mayList = me.write;
  const loadFound = useCallback(async (): Promise<Found> => {
    let next: Found;
    if (!mayList) {   // the programs of a machine are not for people who can only look, so they are not asked for
      next = { refused: "You can only look.", processes: [] };
      if (live.current) setFound(next);
      return next;
    }
    try { next = await api.get<Found>("/discover"); } catch (failure) { next = { refused: (failure as Error).message, processes: [] }; }
    if (live.current) setFound(next);
    return next;
  }, [mayList]);

  // Looks for running programs now, and again every few seconds while this screen is open.
  useEffect(() => {
    live.current = true;
    loadFound();
    const timer = setInterval(loadFound, 4000);
    return () => { live.current = false; clearInterval(timer); };
  }, [loadFound]);

  async function join(p: Proc, label: string) {
    const id = idOf(p);
    const name = (NAMES[id] !== undefined ? NAMES[id] : p.app).trim();
    setLooking(false);
    setJoining({ id, name, label, pid: p.pid, detail: describeProc(p), since: Date.now() });
    try {
      await api.send("/discover", "POST", p.host ? { pid: p.pid, app: name, host: p.host } : { pid: p.pid, app: name });
      // On another machine the agent there picks the request up within a few seconds and reports back.
      let problem = "";
      const online = () => appsRef.current.some((a) => a.app === name && a.agents.some((g) => g.online && g.pid === (p.inner || p.pid)));
      for (let tries = 0; tries < 20 && live.current && !problem && !online(); tries++) {
        await pause(700);
        await refresh();
        if (p.host) {
          const now = await loadFound();
          const there = (now.hosts || []).find((h) => h.id === p.host);
          const mineNow = there && (there.processes || []).find((o) => o.pid === p.pid);
          problem = (mineNow && (mineNow as Proc).problem) || "";
        }
      }
      if (problem) throw new Error(problem);
      if (!live.current) return;
      setJoining(null);
      go({ name: "home" });
    } catch (failure) {
      if (live.current) setJoining({ id, name, label, pid: p.pid, detail: describeProc(p), since: Date.now(), failed: true, note: (failure as Error).message });
    }
  }

  async function leave(agentId: string | undefined, label: string) {
    setLeaving(true);
    try {
      await api.send("/discover", "POST", { disconnect: agentId });
      setAsking(null);
      setStatus(label + " is disconnected.");
      await pause(2500);   // the instance hears about it on its next call
      if (!live.current) return;
      await refresh();
      await loadFound();
    } catch (failure) { setStatus("Could not disconnect: " + (failure as Error).message); }
    if (live.current) setLeaving(false);
  }

  const lookOnly = !me.write;
  const refusedText = found?.refused ? found.refused.charAt(0).toUpperCase() + found.refused.slice(1) + (/[.!?]$/.test(found.refused) ? "" : ".") : "";
  const address = serverBase() || location.origin;
  const key = found?.key || "";
  const hasKey = Boolean(key) && !lookOnly;

  // One list of programs, from every machine: what the instances report is matched with what was found running.
  const machines: { title: string; id?: string; name?: string; ok?: boolean; why?: string; user?: string; processes: Proc[]; here: boolean }[] = [];
  if (found && (found.enabled || (found.hosts || []).length === 0)) {
    machines.push({ title: "On this machine" + (found.host ? " (" + found.host + ")" : ""), name: found.host, ok: found.enabled && found.available, why: found.why, processes: found.processes || [], here: true });
  }
  if (found) for (const host of found.hosts || []) machines.push({ title: "On " + host.host, id: host.id, name: host.host, ok: host.available, why: host.why, user: host.user, processes: host.processes || [], here: false });
  const everything: Proc[] = machines.flatMap((m) => m.processes.map((p) => ({ ...p, host: m.id || "", machine: m.name || "" })));
  const procOf = (agent: { host?: string; pid?: number }): Proc | undefined =>
    everything.find((p) => agent.pid === (p.inner || p.pid) && (!(p.at || p.machine) || agent.host === (p.at || p.machine)));

  const rows: Row[] = apps.flatMap((a) => a.agents.map((agent, index) => {
    const g = agent;
    return { key: a.app + "/" + (g.agent ?? index), app: a.app, agent: g.agent, host: agent.host, pid: agent.pid, online: agent.online, commit: g.commit, seen: g.lastSeen, proc: procOf(agent) };
  }));
  const listed = rows.filter((r) => r.online);
  const stale = rows.filter((r) => !r.online);
  const rowFor = (r: Row): string => r.proc ? describeProc(r.proc) : "process " + r.pid + (r.host ? " on " + r.host : "") + (r.commit ? ", commit " + r.commit : "");

  const flat = WAYS.flatMap(([, items]) => items);
  const current = flat.find((w) => w[0] === way) || flat[0];
  const group = WAYS.find(([, items]) => items.includes(current)) || WAYS[0];

  // ---------- Where it runs: one line for each place ----------
  if (page === "places") {
    const jar = flat[0];
    return (
      <div className="ac-page">
        <div className="ac-titlerow">
          <PageTitle title="Where it runs: one line for each place" pill="All apps" lead="The jar option for Java, shown for each place. These are the texts the connect page gives. The key is hidden here; Copy gives the real key." />
          <button type="button" className="ac-back" onClick={() => setPage("choose")}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4M9 5l-5 5 5 5" /></svg>Back to the choice</button>
        </div>
        <div className="ac-places">
          {PLACES.map(([id, title]) => {
            const shown = build(jar, id, address, DOTS_RUN), real = build(jar, id, address, key || "<the agent key>");
            return (
              <section className="ac-card" key={id}>
                <h2>{title}</h2>
                <p>{shown.placeNote}</p>
                <Line shown={shown.text} real={real.text} noCopy={!hasKey} />
              </section>
            );
          })}
        </div>
        <p className="ac-fine">The Maven, Gradle, Tomcat, Python and other choices give the same shape with their own command.</p>
      </div>
    );
  }

  // ---------- Start a program connected: pick, then copy ----------
  if (page === "choose") {
    const shown = build(current, place, address, DOTS_RUN), real = build(current, place, address, key || "<the agent key>");
    return (
      <div className="ac-page">
        <PageTitle title="Start a program connected" pill="All apps" lead={(apps.length === 0 ? "First run: no program is connected yet. " : "") + "Pick what you use. The line to copy has the address and key filled in."} />
        <section className="ac-card">
          <div className="wayrow ac-picks">
            <Pick label="Language" options={WAYS.map(([name], i) => [String(i), name])} value={String(WAYS.indexOf(group))} onChange={(i) => setWay(WAYS[Number(i)][1][0][0])} />
            <Pick label="Framework or tool" options={group[1].map(([id, label]) => [id, label])} value={current[0]} onChange={setWay} />
            {!shown.fixed && <Pick label="Where it runs" options={PLACES} value={place} onChange={setPlace} />}
          </div>
          <p className="ac-fine">{shown.note}</p>
          {!shown.fixed && (
            <p className="ac-first"><b>First:</b> get <a href="https://github.com/uselupa/lupa/releases/latest/download/lupa-agent.zip" target="_blank" rel="noopener noreferrer">lupa-agent.zip</a> from the release page of uselupa/lupa on GitHub</p>
          )}
          <Line shown={shown.text} real={real.text} noCopy={!hasKey} />
          {!shown.fixed && <p className="ac-fine">my-app is the name you will see in Lupa. Choose one.</p>}
          <p className="ac-fine">{hasKey ? "The key is hidden here. Copy gives the real key." : lookOnly ? "You can only look, so the key is not shown." : "The key is not available. " + (refusedText || "Loading…")}</p>
        </section>
        <section className="ac-card">
          <h2>Other choices, same page</h2>
          <div className="ac-lines">
            <p>{"Language: " + WAYS.map(([name]) => name).join(", ") + "."}</p>
            {WAYS.slice(0, 2).map(([name, items]) => <p key={name}>{(name === "Python" ? "Python (needs Python 3.12 or newer)" : name) + ": " + items.map((w) => w[2]).join(", ") + "."}</p>)}
            <p>{"Something else: " + WAYS[2][1].map((w) => w[2]).join(", or ") + "."}</p>
            <p>Where it runs: this machine or a server, Docker, Docker Compose, Kubernetes.</p>
          </div>
          <button type="button" onClick={() => setPage("places")}>See one line for each place</button>
        </section>
        <div><button type="button" className="ac-back" onClick={() => setPage("main")}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4M9 5l-5 5 5 5" /></svg>Back to Apps and connect</button></div>
      </div>
    );
  }

  // ---------- Apps and connect ----------
  const nothing = apps.length === 0;
  const failed = joining && joining.failed ? joining : null;
  const connecting = joining && !joining.failed ? joining : null;
  const busyPage = Boolean(failed || connecting);
  const agentLines = ["./lupa-agent/lupa agent", "--server " + address, "--key " + (reveal && hasKey ? key : DOTS_AGENT)];
  const agentReal = "./lupa-agent/lupa agent --server " + address + " --key " + (key || "<the agent key>");
  const tooLong = connecting && Date.now() - connecting.since > 30000;

  return (
    <div className="ac-page">
      <PageTitle title="Apps and connect" pill="All apps" lead={nothing && !busyPage ? "Nothing is connected yet." : busyPage ? "Connecting a program does not change it." : "Connecting a program does not change it. Nothing happens to it until you start a watch."} />
      {lookOnly && <div className="ap-look" role="note"><Lock /><span><b>You can only look.</b> You can see what is connected. Connecting and disconnecting needs the role Can look and change watches.</span></div>}

      <section className="ac-card" aria-label="Connected now">
        <h2>Connected now</h2>
        {!nothing && <p className="ac-sub">Every running copy that has the Lupa agent.{busyPage ? "" : " These are programs, not watches."}</p>}
        {nothing && !connecting && !failed && <div className="ac-none">No program is connected. Connect one below, then its classes show up in the workspace.</div>}
        <div className="ac-rows">
          {listed.map((r) => (
            <div key={r.key}>
              <div className="ac-row found">
                <i className={"ac-dot" + (r.online ? "" : " off")} aria-hidden="true" />
                <div className="ac-what">
                  <b>{r.app}</b>
                  <small className="mono">{rowFor(r)}</small>
                </div>
                {r.online ? <span className="ac-state badge">{"Connected as " + r.app}</span> : <span className="ac-state">Not responding</span>}
                {r.online && (
                  <button type="button" disabled={leaving} aria-disabled={lookOnly || undefined} aria-describedby={lookOnly ? "why-" + r.key : undefined} aria-label={"Disconnect " + r.app + " process " + r.pid} className={lookOnly ? "ac-off offctl" : ""}
                    onClick={() => { if (!lookOnly) setAsking(r.key); }}>{lookOnly && <LockIcon />}Disconnect</button>
                )}
              </div>
              {lookOnly && r.online && <p className="ac-why" id={"why-" + r.key}>You can only look, so Disconnect is off. Ask an administrator for the role Can look and change watches.</p>}
              {r.online && !lookOnly && asking === r.key && (
                <ConfirmBox title={"Disconnect " + r.app + " on " + (r.host || found?.host || "this machine") + "?"} keepLabel="Keep it connected" confirmLabel={"Disconnect " + r.app}
                  busy={leaving} onKeep={() => setAsking(null)} onConfirm={() => leave(r.agent, r.app + (r.host ? " on " + r.host : ""))}>
                  {disconnectText(probes.filter((q) => q.app === r.app && q.status !== "EXPIRED" &&
                    (!q.instances?.length || (r.agent !== undefined && q.instances.includes(r.agent)))).length)}
                </ConfirmBox>
              )}
            </div>
          ))}
          {connecting && (
            <div className="ac-row found connecting">
              <i className="ac-dot wait" aria-hidden="true" />
              <div className="ac-what"><b>{connecting.label}</b><small className="mono">{connecting.detail}</small></div>
              <span className="ac-state" role="status">Connecting. This takes a few seconds.</span>
              <button type="button" disabled className="ac-wait">Connecting...</button>
            </div>
          )}
        </div>
        {stale.length > 0 && (
          <details className="ac-stale" open={staleOpen ?? stale.length <= 3} onToggle={(e) => { const now = (e.currentTarget as HTMLDetailsElement).open; if (now !== (staleOpen ?? stale.length <= 3)) setStaleOpen(now); }}>
            <summary><b>{"Not responding (" + stale.length + ")"}</b><span>{listed.length === 0 ? "No program is responding now." : "These have not reported to Lupa for a while."}</span></summary>
            <div className="ac-rows">
              {stale.map((r) => (
                <div className="ac-row found stale" key={r.key}>
                  <i className="ac-dot off" aria-hidden="true" />
                  <div className="ac-what"><b>{r.app}</b><small className="mono">{rowFor(r)}</small></div>
                  <span className="ac-state">{lastSeen(r.seen) ? "Last seen " + lastSeen(r.seen) : "Not responding"}</span>
                </div>
              ))}
            </div>
          </details>
        )}
        {connecting && (
          <p className="ac-fine">If this takes more than 30 seconds, <button type="button" className="ac-link" aria-expanded={looking} onClick={() => setLooking(!looking)}>see what Lupa shows</button>.</p>
        )}
        {connecting && looking && (
          <div className="ac-ask" role="status">
            {"Lupa asked process " + connecting.pid + " to join as " + connecting.name + " and is waiting for it to report back" + (tooLong ? ". It has waited more than 30 seconds." : ".")}
          </div>
        )}
        {failed && (
          <div className="ac-fail" role="alert">
            <i aria-hidden="true">!</i>
            <div>
              <b>{"Could not connect " + failed.label + "."}</b>
              <p>{"Lupa could not reach the program on process " + failed.pid + ". It may have stopped, or it runs as a different user than the agent. Nothing was changed in " + failed.label + "."}</p>
              {failed.note && <details className="ac-said"><summary>What the server said</summary><p>{failed.note}</p></details>}
              <div className="ac-failrow">
                <button type="button" className="primary" onClick={() => {
                  const p = everything.find((o) => o.pid === failed.pid && idOf(o) === failed.id);
                  if (p) join(p, failed.label); else setJoining(null);
                }}>Try again</button>
                <button type="button" onClick={() => { setJoining(null); setTimeout(() => agentCard.current?.scrollIntoView({ block: "center" }), 50); }}>Run the agent as the same user</button>
              </div>
            </div>
          </div>
        )}
      </section>

      {!busyPage && (
        <>
          <section className="ac-card" aria-label="Connect another program">
            <h2>Connect another program</h2>
            <p className="ac-sub">Where does your program run?</p>
            {found === null ? <div className="ac-none">Looking for running programs…</div> : (
              <div className="ac-two">
                {machines.map((machine, mi) => {
                  const all = everything.filter((p) => (p.host || "") === (machine.id || "") && machine.processes.some((o) => o.pid === p.pid));
                  const onRow = (p: Proc) => rows.some((r) => r.proc && idOf(r.proc) === idOf(p));
                  const java = all.filter((p) => p.language === "java" || p.joinable || (p.language === "python" && !p.worker && (p.connected || onRow(p))));
                  const python = all.filter((p) => p.language === "python" && !java.includes(p) && !p.worker);
                  const pickable = java.filter((p) => !p.connected && !onRow(p));
                  const taken = java.filter((p) => p.connected && !onRow(p));
                  return (
                    <div className={"ac-where" + (mi === 0 ? " first" : "")} key={(machine.id ?? "") + "|" + mi}>
                      <h3>{machine.title}</h3>
                      {(machine.ok || (lookOnly && machine.here)) && <p>Pick a program that is already running. Nothing restarts.</p>}
                      {/* A person who can only look is not given the list of programs by the server: one line, in the board's words, not an empty box. */}
                      {!machine.ok && lookOnly && machine.here && <p className="ac-why wo-lookonly">You can only look, so connecting is off. Ask an administrator for the role Can look and change watches.</p>}
                      {!machine.ok && !(lookOnly && machine.here) && <div className="ac-none inner">{machine.why || refusedText}</div>}
                      {machine.ok && java.length === 0 && python.length === 0 && (
                        <div className="ac-none inner">
                          <b>Lupa found no Java or Python program running here.</b>
                          <p>Start your program, then <button type="button" className="ac-link" onClick={() => loadFound()}>look again</button>. A Java program can be joined while it runs. A Python program is started once with <code>lupa run</code> in front of its own command.</p>
                        </div>
                      )}
                      {machine.ok && pickable.map((p) => {
                        const q = p;
                        const id = idOf(q);
                        return (
                          <div className="ac-pick1" key={id}>
                            <div className="ac-what"><b>{p.name}</b><small className="mono">{describeProc(p)}</small></div>
                            {renaming === id ? (
                              <label className="as">as
                                <input type="text" spellCheck={false} aria-label={"Name for " + p.name + " in Lupa"} disabled={lookOnly} autoFocus
                                  value={NAMES[id] !== undefined ? NAMES[id] : p.app}
                                  onChange={(e) => { NAMES[id] = e.target.value; redraw((n) => n + 1); }}
                                  onKeyDown={(e) => { if (e.key === "Enter" && !lookOnly) join(q, p.name); }} />
                              </label>
                            ) : !lookOnly && <button type="button" className="ac-link ac-rename" aria-label={"Name for " + p.name + " in Lupa: " + (NAMES[id] !== undefined ? NAMES[id] : p.app) + ". Change it"} onClick={() => setRenaming(id)}>{"as " + (NAMES[id] !== undefined ? NAMES[id] : p.app)}</button>}
                            <button type="button" className={"primary" + (lookOnly ? " offctl" : "")} aria-disabled={lookOnly || undefined} aria-describedby={lookOnly ? "why-" + id : undefined} onClick={() => { if (!lookOnly) join(q, p.name); }}>{lookOnly && <LockIcon />}Connect</button>
                            {lookOnly && <p className="ac-why" id={"why-" + id}>You can only look, so connecting is off. Ask an administrator for the role Can look and change watches.</p>}
                            {q.problem && <p className="ac-why bad">{q.problem}</p>}
                          </div>
                        );
                      })}
                      {machine.ok && taken.map((p) => (
                        <div className="ac-pick1" key={idOf(p) + "t"}>
                          <div className="ac-what"><b>{p.name}</b><small className="mono">{describeProc(p)}</small></div>
                          <span className="ac-state">Connected</span>
                        </div>
                      ))}
                      {machine.ok && python.map((p) => (
                        <div className="ac-pick1 block" key={idOf(p)}>
                          <div className="ac-what"><b>{p.name}</b><small className="mono">{describeProc(p)}</small></div>
                          <p>{p.name + " cannot be joined while it runs. Stop it, then start it with the command you always use and lupa run in front: "}<code>{runLine(p)}</code></p>
                        </div>
                      ))}
                    </div>
                  );
                })}
                <div className="ac-where" ref={agentCard}>
                  <h3>On another machine</h3>
                  <p>Run the agent once there, as the same user. Your programs then appear here to pick.</p>
                  <div className="ac-line stacked">
                    <pre className="mono" aria-label="Command to start the agent">{agentLines.join("\n")}</pre>
                  </div>
                  <div className="ac-btns">
                    <button type="button" disabled={!hasKey} aria-pressed={reveal} onClick={() => setReveal(!reveal)}>{reveal ? "Hide key" : "Show key"}</button>
                    <CopyButton text={agentReal} label="Copy command" disabled={!hasKey} />
                  </div>
                  {!hasKey && <p className="ac-why">{lookOnly ? "You can only look, so the key is not shown." : found.refused ? "The key is not shown. " + refusedText : ""}</p>}
                </div>
              </div>
            )}
          </section>

          <section className="ac-strip">
            <span><b>Or start a program already connected.</b>{" Pick language, tool and where it runs, and copy one line" + (nothing ? " with the address and key filled in." : ".")}</span>
            <button type="button" onClick={() => setPage("choose")}>Choose and copy</button>
          </section>
        </>
      )}
    </div>
  );
}
