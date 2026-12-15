import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Probe } from "@lupa/core";
import { Connect } from "./Connect";

vi.mock("./lupa", () => ({ api: { get: vi.fn(async () => ({ enabled: true })) }, serverBase: () => "" }));

function watch(id: string, app: string, instances?: string[], status = "ACTIVE"): Probe {
  return {
    id, app, class: "Example", kind: "line", line: 3, endLine: 3, hits: 0,
    status, expiresAt: "2099-01-01T00:00:00Z", agents: [],
    ...(instances === undefined ? {} : { instances }),
  };
}

afterEach(cleanup);

describe("Disconnect confirmation", () => {
  it("counts watches for the selected process, including app-wide but not expired watches", () => {
    const agent = (id: string, pid: number) => ({ online: true, agent: id, host: "machine", pid });
    render(<Connect
      app="store" hasApp setApp={vi.fn()} me={{ name: "tester", write: true }}
      apps={[
        { app: "store", agents: [agent("store-a", 10), agent("store-b", 11)] },
        { app: "api", agents: [agent("api-a", 20)] },
      ]}
      probes={[
        watch("app-wide", "store"), watch("only-b-1", "store", ["store-b"]),
        watch("only-b-2", "store", ["store-b"]), watch("expired-a", "store", ["store-a"], "EXPIRED"),
        watch("api-only", "api", ["api-a"]), watch("api-all-1", "api", []), watch("api-all-2", "api"),
      ]}
      go={vi.fn()} setStatus={vi.fn()} refresh={vi.fn(async () => {})}
    />);
    const open = (name: string) => {
      fireEvent.click(screen.getByRole("button", { name }));
      return within(screen.getByRole("alertdialog"));
    };
    let dialog = open("Disconnect store process 10");
    expect(dialog.getByText(/Its 1 watch stops/)).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Keep it connected" }));
    dialog = open("Disconnect store process 11");
    expect(dialog.getByText(/Its 3 watches stop/)).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Keep it connected" }));
    dialog = open("Disconnect api process 20");
    expect(dialog.getByText(/Its 3 watches stop/)).toBeTruthy();
  });
});
