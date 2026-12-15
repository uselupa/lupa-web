// Copyright The Lupa Authors
// SPDX-License-Identifier: Apache-2.0

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { flagOf, ValueTree } from "./ValueTree";

afterEach(cleanup);

test("the Values tree labels clipped Python Unicode text", () => {
  // Python's formatter serializes the first 200 code points, then appends ... inside the quotes.
  const cut = '"' + "🙂".repeat(200) + '..."';
  render(<ValueTree rootId="capture" vals={[["message", cut]]} query="" me={{ name: "reader", write: false }}
    setStatus={() => {}} command={null} python />);
  expect(screen.getByText("cut after 200 characters")).toBeTruthy();
  expect(screen.queryByText(/On a watch you set the cut/)).toBeNull();
});

test("Java keeps UTF-16 limits, and ordinary ellipses and masked values do not become cuts", () => {
  expect(flagOf("message", '"' + "🙂".repeat(100) + '..."', [])?.word).toBe("cut after 200 characters");
  expect(flagOf("message", '"' + "x".repeat(2000) + '..."', [])?.word).toBe("cut after 2,000 characters");
  expect(flagOf("message", '"ends in an ellipsis..."', [], true)).toBeNull();
  expect(flagOf("message", '"' + "🙂".repeat(100) + '..."', [], true)).toBeNull();
  expect(flagOf("password", "***", ["password"], true)?.word).toBe("hidden");
});
