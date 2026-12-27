import { expect, test } from "vitest";
import { joinMoved, notMoved, sameName } from "./moved";
import type { NovelPlace } from "./places";

const place = (path: string, changedAt: number): NovelPlace => ({
  source: "old", path, name: path, chapter: 1, paragraph: 0, list: "reading", changedAt,
});

test("a moved novel is left out, the others stay", () => {
  expect(notMoved([place("a", 100), place("b", 0)], { "old a": 200 }).map((p) => p.path)).toEqual(["b"]);
});

test("a novel you moved back is newer than the move, so it stays", () => {
  expect(notMoved([place("a", 300)], { "old a": 200 })).toHaveLength(1);
});

test("the later move counts when both devices have one", () => {
  expect(joinMoved({ a: 5, b: 1 }, { a: 3, c: 2 })).toEqual({ a: 5, b: 1, c: 2 });
});

test("names match whatever the apostrophes and capitals", () => {
  expect(sameName("The Author's POV", "The Author’s pov")).toBe(true);
  expect(sameName("Shadow Slave", "Shadow Slave 2")).toBe(false);
});
