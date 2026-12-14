import type { Probe } from "@lupa/core";
import { mem } from "./lupa";

const recentKey = (app: string) => "lupa.recent." + app;

/** The classes this person opened lately in an application, newest first, then the ones they watch. */
export function recentClasses(app: string, probes: Probe[], me: string): string[] {
  let list: string[] = [];
  try { list = JSON.parse(mem.get(recentKey(app)) || "[]"); } catch { list = []; }
  for (const p of probes.filter((q) => q.app === app && q.createdBy === me).reverse()) if (!list.includes(p.class)) list.push(p.class);
  return list.slice(0, 6);
}

export function remember(app: string, className: string): void {
  try {
    const list = [className].concat((JSON.parse(mem.get(recentKey(app)) || "[]") as string[]).filter((n) => n !== className)).slice(0, 6);
    mem.set(recentKey(app), JSON.stringify(list));
  } catch { /* recent classes are a convenience */ }
}

/** The class this person opened last in an application, or null when they have not opened one here. */
export function lastOpened(app: string): string | null {
  try { return (JSON.parse(mem.get(recentKey(app)) || "[]") as string[])[0] ?? null; } catch { return null; }
}
