// Copyright The Lupa Authors
// SPDX-License-Identifier: Apache-2.0

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Probe, RawEvent } from "@lupa/core";
import { afterEach, expect, test, vi } from "vitest";
import { App } from "./App";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
});

test("the selected block's rail entry and Values use the same grouped runs", async () => {
  const block: Probe = {
    id: "block", app: "demo", class: "demo.Test", kind: "line", line: 1, endLine: 2,
    hits: 4, status: "ACTIVE", agents: [{ status: "APPLIED" }], expiresAt: "", createdBy: "tester",
  };
  const unopened: Probe = { ...block, id: "other", line: 3, endLine: 4, hits: 7 };
  const rows: RawEvent[] = [1, 2, 1, 2].map((line, index) => ({
    time: new Date(2026, 0, 1, 12, 0, index).toISOString(),
    agent: "agent", location: "demo.Test:" + line, text: "x=" + index,
  }));
  const fetch = vi.fn(async (input: string) => {
    const url = new URL(input, window.location.origin);
    const result = {
      "/me": { name: "tester", write: true },
      "/apps": [{ app: "demo", agents: [{ online: true }] }],
      "/classes": [],
      "/probes": [block, unopened],
      "/source": { connected: true, found: true, file: "Test.java", lines: ["a", "b", "c", "d"] },
      "/describe": { methods: [] },
      "/events": url.searchParams.get("limit") === "1" ? [] : url.searchParams.get("probe") === block.id ? rows : [rows[0]],
    }[url.pathname];
    return Response.json(result ?? {});
  });
  vi.stubGlobal("fetch", fetch);
  sessionStorage.setItem("lupa.session", "test");
  history.replaceState(null, "", "/#/class/demo.Test/block");
  vi.spyOn(window, "innerWidth", "get").mockReturnValue(1440);
  render(<App />);
  await screen.findByText("Run 2 of 2");
  const rail = within(screen.getByRole("navigation", { name: "Watches and classes" }));
  expect(await rail.findByText(/Got values\. 2 runs/)).toBeTruthy();
  expect(rail.queryByText(/Got values\. 4 runs/)).toBeNull();
  const other = rail.getByText(/Got values\. 7 lines seen/);
  expect(fetch.mock.calls.some(([url]) => url.includes("limit=1000") && url.includes("probe=other"))).toBe(false);
  fireEvent.click(other);
  await screen.findByText("Run 1 of 1");
  expect(await rail.findByText(/Got values\. 1 run$/)).toBeTruthy();
  await waitFor(() => expect(rail.getByText(/Got values\. 4 lines seen/)).toBeTruthy());
});
