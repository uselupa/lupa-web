export interface AgentState { status: string; note?: string }

export interface Probe {
  id: string;
  app: string;
  class: string;
  kind: "line" | "exception" | string;
  line: number;
  endLine: number;
  label?: string;
  hits: number;
  /** How many captures the watch stops at. */
  maxHits?: number;
  status: string;
  ended?: string;
  expiresAt: string;
  createdBy?: string;
  /** When the watch was started. */
  createdAt?: string;
  /** How many seconds the watch runs before it stops by itself. */
  ttl?: number;
  /** The condition the watch was started with, empty when there is none. */
  when?: string;
  /** Target agent IDs; omitted or empty targets every instance of the application. */
  instances?: string[];
  agents: AgentState[];
}

export interface RawEvent { time: string; agent: string; host?: string; location: string; text: string }

export type Values = Map<string, string>;

export interface Frame {
  where: string;
  line: number;
  vals: Values;
  lambda?: boolean;
  lambdaCalled?: boolean;
}

export interface Change { name: string; value: string; was: string | null }

export interface Run {
  id: string;
  kind: "err" | "blk" | "mth";
  agent: string;
  host?: string;
  time: string;
  what?: string;
  frames: Frame[];
  path?: number[];
  key?: string;
  changes?: Map<number, Change[]>;
  focal?: { name: string; steps: { line: number; value: string }[]; line: number } | null;
  story?: { name: string; steps: { line: number; value: string }[]; line?: number } | null;
  result?: Change | null;
  /** The request that was being served when the capture was taken. No agent reports it today, so it is normally absent. */
  request?: { method: string; path: string; time: string };
}

export type View =
  | { name: "home" }
  | { name: "all" }
  | { name: "requests" }
  | { name: "connect" }
  | { name: "settings" }
  | { name: "class"; className: string; watchId: string | null };

export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
}
