import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./lupa";
import { ValueTree } from "./ValueTree";

const me = { name: "user", write: true, allApplications: true };
const rules = { names: ["existing"], bodyNames: ["password"], showOnly: ["public"], shapes: ["shape"] };
const word = "email";

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(false);
  vi.spyOn(api, "get").mockResolvedValue(rules);
  vi.spyOn(api, "send").mockResolvedValue(undefined);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const show = (who = me) => render(<ValueTree rootId="run" vals={[[word, '"sample"']]} query="" me={who} setStatus={vi.fn()} command={null} />);

describe("hiding a value name", () => {
  it("opens an in-page confirmation, and Escape cancels without writing", () => {
    show();
    const opener = screen.getByRole("button", { name: "Hide email" });
    opener.focus();
    fireEvent.click(opener);
    const box = screen.getByRole("alertdialog", { name: "Hide email?" });
    const keep = within(box).getByRole("button", { name: "Keep email visible" });
    expect(document.activeElement).toBe(keep);
    fireEvent.keyDown(keep, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(api.get).not.toHaveBeenCalled();
    expect(api.send).not.toHaveBeenCalled();
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it("keeps existing masking rules and writes only once after explicit confirmation", async () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Hide email" }));
    const yes = within(screen.getByRole("alertdialog")).getByRole("button", { name: "Hide email" });
    fireEvent.click(yes);
    fireEvent.click(yes);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(api.get).toHaveBeenCalledOnce();
    expect(api.send).toHaveBeenCalledExactlyOnceWith("/settings/masking", "POST", {
      ...rules, names: ["existing", word], bodyNames: ["password", word],
    });
  });

  it("does not offer the action to a read-only user", () => {
    show({ ...me, write: false });
    expect(screen.queryByRole("button", { name: "Hide email" })).toBeNull();
  });
});
