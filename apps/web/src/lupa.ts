import { createApi } from "@lupa/core";
import type { Probe } from "@lupa/core";

let token: string | null = null;
export const setToken = (value: string | null): void => { token = value; };

/** Empty base: the page is served by the Lupa server itself. A native app sets the server address here. */
export const serverBase = (): string => {
  try { return localStorage.getItem("lupa.server") ?? ""; } catch { return ""; }
};

/** The address every request goes to. */
export const url = (path: string): string => serverBase() + path;

export const api = createApi({ baseUrl: serverBase, token: () => token });

/** True inside the desktop app, where the page is not served by the Lupa server. */
export const native = (): boolean => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const mem = {
  get(key: string): string | null { try { return localStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string): void { try { localStorage.setItem(key, value); } catch { /* kept for this visit only */ } }
};

export interface Me { name: string; write: boolean; allApplications?: boolean }
export interface AppInfo { app: string; agents: { online: boolean; agent?: string; id?: string; host?: string; pid?: number; commit?: string; lastSeen?: string }[] }
export interface Source { found?: boolean; connected?: boolean; file?: string; lines: string[]; commit?: string; running?: string[] }
export interface Method { name: string; line: number; end: number; params: string[] }
export interface Outline { methods?: Method[]; pending?: boolean; error?: string }

export type { Probe };
