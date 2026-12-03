import { expect, test } from "vitest";
import { defaultSettings } from "../settings";
import { lookOf, sameLook } from "./look";

test("the look leaves out font size, margins and your fixes", () => {
  const look = lookOf({ ...defaultSettings, theme: "sepia", filters: ["ad"] });
  expect(look.theme).toBe("sepia");
  expect("fontSize" in look || "margin" in look || "filters" in look).toBe(false);
});

test("only a change to the synced part counts", () => {
  expect(sameLook(defaultSettings, { ...defaultSettings, fontSize: 30, margin: 2 })).toBe(true);
  expect(sameLook(defaultSettings, { ...defaultSettings, theme: "light" })).toBe(false);
});
