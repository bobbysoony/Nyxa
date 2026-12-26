import { describe, expect, it } from "vitest";
import { fromRanges, joinTicks, toRanges } from "./ticks";

describe("toRanges", () => {
  it("joins chapters that follow on", () => {
    expect(toRanges([1, 2, 3, 5, 7, 8])).toBe("1-3,5,7-8");
  });

  it("doesn't care about order or doubles", () => {
    expect(toRanges([3, 1, 2, 2])).toBe("1-3");
  });

  it("is empty when nothing's read", () => {
    expect(toRanges([])).toBe("");
  });
});

describe("fromRanges", () => {
  it("reads ranges and single chapters", () => {
    expect(fromRanges("1-3,5,7-8")).toEqual([[1, 3], [5, 5], [7, 8]]);
  });

  it("reads nothing as nothing", () => {
    expect(fromRanges("")).toEqual([]);
  });
});

describe("joinTicks", () => {
  it("keeps the ticks from both devices", () => {
    expect(joinTicks("1-10", "8-12,20")).toBe("1-12,20");
  });

  it("uses the other side's when one is from an older file with no ticks", () => {
    expect(joinTicks(undefined, "1-5")).toBe("1-5");
  });
});
