import type { Run } from "@lupa/core";
import type { AppInfo } from "./lupa";

/**
 * Says which copy of the program a run came from, where the machine alone does not: with two copies on one host the
 * runs read "vm, process 4121" and "vm, process 4188". One copy per host stays as it was. A copy that is not listed
 * any more has no process number here, so it is named by the start of its own id.
 */
export function nameInstances(runs: Run[], agents: AppInfo["agents"]): Run[] {
  const perHost = new Map<string, Set<string>>();
  const add = (host: string | undefined, id: string | undefined): void => {
    if (!host || !id) return;
    const ids = perHost.get(host) ?? new Set<string>();
    ids.add(id);
    perHost.set(host, ids);
  };
  const idOf = (a: AppInfo["agents"][number]) => a.agent ?? a.id;
  for (const run of runs) add(run.host, run.agent);
  for (const a of agents) if (a.online) add(a.host, idOf(a));
  if (![...perHost.values()].some((ids) => ids.size > 1)) return runs;
  const pids = new Map(agents.map((a) => [idOf(a), a.pid] as const));
  return runs.map((run) => {
    if (!run.host || (perHost.get(run.host)?.size ?? 0) < 2) return run;
    const pid = pids.get(run.agent);
    return { ...run, host: run.host + ", " + (pid ? "process " + pid : "instance " + run.agent.slice(0, 8)) };
  });
}
