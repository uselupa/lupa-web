// Copyright The Lupa Authors
// SPDX-License-Identifier: Apache-2.0
import { render, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StoragePage } from "./RequestsParts";
import type { C, Req } from "./RequestsState";

describe("Request storage retention", () => {
  it.each([true, false])("marks per-app days as Later while keeping days global (writer=%s)", (write) => {
    const info = { days: 5, capturing: true, maxMb: 100 } as Req;
    const onLoad = vi.fn();
    const state = { app: "demo", me: { write, allApplications: write }, load: onLoad } as unknown as C;
    const page = render(<StoragePage c={state} info={info} />);
    try {
      const app = within(page.getByRole("region", { name: "Storage for demo" }));
      expect(app.getByText("Later", { exact: true }).tagName).toBe("SPAN");
      expect(app.getByText("Per-app retention days")).toBeTruthy();
      expect(app.getAllByRole("spinbutton")).toHaveLength(3);
      const global = within(page.getByRole("region", { name: "Storage rules for every app" }))
        .getByRole<HTMLInputElement>("spinbutton", { name: "Days to keep requests" });
      expect(global.value).toBe("5");
      expect(global.disabled).toBe(!write);
      expect(onLoad).not.toHaveBeenCalled();
    } finally {
      page.unmount();
    }
  });
});
