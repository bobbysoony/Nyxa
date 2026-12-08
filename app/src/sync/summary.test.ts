import { describe, expect, it } from "vitest";
import { describeSync } from "./summary";
import { defaultSettings } from "../settings";
import type { NovelPlace } from "./places";

const novel = (name: string, changedAt: number, extra: Partial<NovelPlace> = {}): NovelPlace => ({
  source: "example",
  path: name,
  name,
  chapter: 10,
  paragraph: 0,
  list: "reading",
  changedAt,
  ...extra,
});

describe("describeSync", () => {
  const text = describeSync({
    savedAt: 0,
    device: "phone",
    settings: { ...defaultSettings, swaps: [{ find: "a", replace: "b" }] },
    novels: [
      novel("Old One", 100, { chapter: null }),
      novel("Shadow Slave", 200, { chapterName: "Chapter 1900: The Final Door", read: "1-120,125", device: "phone" }),
    ],
  });

  it("counts your fixes instead of printing them", () => {
    expect(text).toContain("Word swaps: 1");
    expect(text).not.toContain("[object");
  });

  it("puts the most recently read novel first", () => {
    expect(text.indexOf("Shadow Slave")).toBeLessThan(text.indexOf("Old One"));
  });

  it("names the chapter, and counts the ticks in the ranges", () => {
    expect(text).toContain("On: Chapter 1900: The Final Door");
    expect(text).toContain("Read: 121 chapters");
    expect(text).toContain("on phone");
  });

  it("handles a novel not started and with no ticks sent", () => {
    expect(text).toContain("On: not started");
    expect(text.match(/Read:/g)).toHaveLength(1);
  });

  it("sums up the settings", () => {
    expect(text).toContain("NOVELS (2)");
    expect(text).toContain("Word swaps: 1");
    expect(text).toContain("Theme: night");
  });
});
