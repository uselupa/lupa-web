import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { View } from "@lupa/core";
import type { AppInfo, Me } from "./lupa";
import { Logo } from "./Logo";
import { Finder } from "./Finder";
import type { Shared } from "./shared";

/** The six places of the product, in the order the Menu and the Places list show them. */
export type PlaceKey = "workspace" | "all" | "requests" | "apps" | "history" | "settings";

const icon = (path: string) => <svg viewBox="0 0 20 20" aria-hidden="true"><path d={path} /></svg>;
const ICONS: Record<PlaceKey, ReactNode> = {
  workspace: icon("M7 6l-4 4 4 4M13 6l4 4-4 4"),
  all: <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10z" /><circle cx="10" cy="10" r="2.4" /></svg>,
  requests: icon("M7 5h10M7 10h10M7 15h10M3 5h.01M3 10h.01M3 15h.01"),
  apps: icon("M7 3v4M13 3v4M5 7h10v3a5 5 0 0 1-10 0zM10 15v3"),
  history: <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7" /><path d="M10 6v4l3 2" /></svg>,
  settings: <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="3" /><path d="M10 2v3M10 15v3M2 10h3M15 10h3M4.3 4.3l2.1 2.1M13.6 13.6l2.1 2.1M4.3 15.7l2.1-2.1M13.6 6.4l2.1-2.1" /></svg>
};

export const PLACES: { key: PlaceKey; title: string; note: (app: string) => string }[] = [
  { key: "workspace", title: "Workspace", note: () => "Code, your watches and values" },
  { key: "all", title: "All watches", note: (app) => "Everyone's watches in " + (app || "this application") + ", with Stop" },
  { key: "requests", title: "Requests", note: (app) => "What clients sent to " + (app || "this application") },
  { key: "apps", title: "Apps and connect", note: () => "Connect a program, disconnect one" },
  { key: "history", title: "History", note: () => "Who started, stopped and looked" },
  { key: "settings", title: "Settings", note: () => "Hidden names, people, your account" }
];

/** Which place a screen belongs to. Home and the code screen are both the Workspace. */
export function placeOf(view: View): PlaceKey {
  switch (view.name) {
    case "all": return "all";
    case "requests": return "requests";
    case "connect": return "apps";
    case "settings": return "settings";
    default: return "workspace";
  }
}

/** The hosts a program runs on, for the chip: the machines of the copies that are running (else of all known copies), sorted, so the answer does not change from one read to the next. */
export function hostsOf(info: AppInfo | undefined): string[] {
  if (!info) return [];
  const running = info.agents.filter((a) => a.online && a.host);
  const pool = running.length > 0 ? running : info.agents.filter((a) => a.host);
  return Array.from(new Set(pool.map((a) => a.host as string))).sort();
}

/** "vm", or "vm +1" when the program runs on one more machine: always the same machine first. */
export function hostOf(info: AppInfo | undefined): string {
  const hosts = hostsOf(info);
  return hosts.length === 0 ? "" : hosts[0] + (hosts.length > 1 ? " +" + (hosts.length - 1) : "");
}

function HostChip({ apps, app, onPick, onConnect }: { apps: AppInfo[]; app: string; onPick(app: string): void; onConnect(): void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const current = apps.find((a) => a.app === app);
  const online = current ? current.agents.some((a) => a.online) : false;
  const host = hostOf(current);
  useEffect(() => {
    if (!open) return;
    const click = (event: MouseEvent) => { if (box.current && !box.current.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); } };
    document.addEventListener("click", click);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("click", click); document.removeEventListener("keydown", key, true); };
  }, [open]);
  if (apps.length === 0) {
    return <button type="button" className="hostchip none" onClick={onConnect}><i className="hdot off" aria-hidden="true" /><span>No program connected</span></button>;
  }
  return (
    <div className="hostwrap" ref={box}>
      <button type="button" className="hostchip" aria-haspopup="listbox" aria-expanded={open} aria-label={"Application: " + app + (host ? " on " + hostsOf(current).join(", ") : "") + (online ? "" : ", not responding")} title="The application you are looking at" onClick={() => setOpen(!open)}>
        <i className={"hdot" + (online ? "" : " off")} aria-hidden="true" /><span className="mono">{app}</span>{host && <span className="onhost">{"on " + host}</span>}<span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="hostmenu" role="listbox" aria-label="Applications">
          {apps.map((a) => (
            <button type="button" role="option" key={a.app} aria-selected={a.app === app} onClick={() => { setOpen(false); onPick(a.app); }}>
              <i className={"hdot" + (a.agents.some((g) => g.online) ? "" : " off")} aria-hidden="true" /><span className="mono">{a.app}</span>{hostOf(a) && <span className="muted">{"on " + hostOf(a)}</span>}
            </button>
          ))}
          <button type="button" className="hostconnect" onClick={() => { setOpen(false); onConnect(); }}>+ Connect another program</button>
        </div>
      )}
    </div>
  );
}

export interface TopBarProps {
  shared: Shared;
  apps: AppInfo[];
  me: Me;
  view: View;
  /** The place the Back button names ("Home", "Hard.java"); null hides the button. */
  backLabel: string | null;
  onBack(): void;
  onPickApp(app: string): void;
  menuOpen: boolean;
  onMenu(): void;
  /** Narrow screens: the rail lives in a drawer, opened by this button. Null hides the button. */
  rail: { open: boolean; onToggle(): void } | null;
  narrow: boolean;
}

/** Logo, Back, the application chip, search, who is signed in, Menu. The same bar on every screen. */
export function TopBar(p: TopBarProps) {
  const { shared, apps, me, view, backLabel, onBack, onPickApp, menuOpen, onMenu, rail, narrow } = p;
  return (
    <header className={"top" + (menuOpen || (rail && rail.open) ? " dimmed" : "")} aria-label="Lupa top bar">
      <a className="brand" href="#/" aria-label="Lupa, home"><Logo /></a>
      {backLabel && (
        <button type="button" className="backbtn" onClick={onBack}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10H4M9 5l-5 5 5 5" /></svg><span>{"Back to " + backLabel}</span>
        </button>
      )}
      {rail && (
        <button type="button" className="railbtn" aria-expanded={rail.open} onClick={rail.onToggle}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 5h10M7 10h10M7 15h10M3 5h.01M3 10h.01M3 15h.01" /></svg><span>Watches and classes</span>
        </button>
      )}
      <HostChip apps={apps} app={shared.app} onPick={onPickApp} onConnect={() => shared.go({ name: "connect" })} />
      <Finder {...shared} variant="top" compact={narrow} slash={view.name !== "home"} />
      <span className="topright">
        {!me.write && <span className="lookpill" title="You can read everything. You cannot start or stop a watch.">Can only look</span>}
        <span className="who">{me.name}</span>
        <button type="button" className="menubtn" aria-label="Menu" aria-haspopup="dialog" aria-expanded={menuOpen} onClick={onMenu}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" /></svg><span>Menu</span>
        </button>
      </span>
    </header>
  );
}

export interface MenuProps {
  app: string;
  me: Me;
  current: PlaceKey;
  /** The name of the screen the person came from, for the line at the bottom ("Hard.java"). */
  from: string;
  onPlace(key: PlaceKey): void;
  onSignOut(): void;
  /** Esc, Back, a click outside: the menu is one step in the browser history, so this goes back one step. */
  onClose(): void;
}

/** The Menu: one list of six places, who is signed in, Sign out. */
export function MenuPanel({ app, me, current, from, onPlace, onSignOut, onClose }: MenuProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    element.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus();
    return () => element.close();
  }, []);

  return (
    <dialog ref={dialog} className="menudialog" aria-label="Menu" aria-modal="true" onCancel={(event) => {
      event.preventDefault();
      onClose();
    }} onClick={(event) => {
      if (event.target === event.currentTarget) onClose();
    }} onKeyDown={(event) => {
      if (event.key !== "Tab") return;
      const controls = event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not([disabled])");
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }}>
      <div className="menupanel">
        <nav className="menuplaces" aria-label="Places in the Menu">
          {PLACES.map((place) => (
            <button type="button" key={place.key} className={"menuitem" + (place.key === current ? " now" : "")} aria-current={place.key === current ? "page" : undefined} onClick={() => onPlace(place.key)}>
              {ICONS[place.key]}
              <span><b>{place.title}</b><span className="note">{place.note(app)}</span></span>
            </button>
          ))}
        </nav>
        <hr />
        <div className="menuwho"><span>{"Signed in as " + me.name}</span><button type="button" className="linkbtn" onClick={onSignOut}>Sign out</button></div>
        <button type="button" className="linkbtn" onClick={onClose}>Close menu</button>
        <p className="menunote">{"Esc or Back closes this menu and returns to " + from + ". It is one step in history."}</p>
      </div>
    </dialog>
  );
}

/** The left list of places on every screen that is not the Workspace. */
export function Places({ current, onPlace }: { current: PlaceKey; onPlace(key: PlaceKey): void }) {
  return (
    <nav className="panel places" aria-label="Places">
      <div className="placestitle">Places</div>
      {PLACES.map((place) => (
        <button type="button" key={place.key} className={"placeitem" + (place.key === current ? " now" : "")} aria-current={place.key === current ? "page" : undefined} onClick={() => onPlace(place.key)}>
          {ICONS[place.key]}<span>{place.title}</span>
        </button>
      ))}
    </nav>
  );
}

/** "Home / hjava / Apps and connect": the last part is the page you are on. */
export function Crumbs({ app, page, onHome }: { app: string; page: string; onHome(): void }) {
  return (
    <nav className="shellcrumbs" aria-label="You are here">
      <a href="#/" onClick={(e) => { e.preventDefault(); onHome(); }}>Home</a><span aria-hidden="true">/</span>
      {app && <><a href="#/" onClick={(e) => { e.preventDefault(); onHome(); }}>{app}</a><span aria-hidden="true">/</span></>}
      <b>{page}</b>
    </nav>
  );
}

/** The title block of a page under the breadcrumb: title, an optional pill, one line of words. The pages use it so every title looks the same. */
export function PageTitle({ title, pill, lead }: { title: string; pill?: ReactNode; lead?: ReactNode }) {
  return (
    <header className="pagetitle">
      <h1>{title}{pill && <span className="pill">{pill}</span>}</h1>
      {lead && <p>{lead}</p>}
    </header>
  );
}

/** Places on the left, the page on the right: the frame of every screen that is not Home or the code. */
export function PageFrame({ current, app, page, onPlace, onHome, children }: { current: PlaceKey; app: string; page: string; onPlace(key: PlaceKey): void; onHome(): void; children: ReactNode }) {
  return (
    <div className="pageframe">
      <Places current={current} onPlace={onPlace} />
      <div className="pagemain"><Crumbs app={app} page={page} onHome={onHome} />{children}</div>
    </div>
  );
}
