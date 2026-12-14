import type { Probe, View } from "@lupa/core";
import type { AppInfo, Me } from "./lupa";

/** What every screen is given by the app shell. */
export interface Shared {
  /** The application on screen. "" only when no program is connected. */
  app: string;
  /** True when a program is connected and `app` names one. Pages say "this application" or send the person to Apps and connect when it is false. */
  hasApp: boolean;
  setApp(app: string): void;
  me: Me;
  probes: Probe[];
  apps: AppInfo[];
  go(view: View): void;
  /** The bar under the top bar. Empty text clears it. */
  setStatus(text: string): void;
  /** Reads the applications and watches again. */
  refresh(): Promise<void>;
}
