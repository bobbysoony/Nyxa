import { expect, test } from "vitest";
import { mergePlaces, type NovelPlace } from "./places";

const HOUR = 60 * 60 * 1000;
const place = (chapter: number, changedAt: number, read: string): NovelPlace => ({
  source: "src", path: "a", name: "A", chapter, paragraph: 0, list: "reading", changedAt, read,
});
// this device last synced at 1 hour, both moved after that
const lastSynced = HOUR;

test("theirs is newer but behind: nothing is taken, Drive gets this place with both devices' ticks", () => {
  const { take, ahead, joined, changed, file } = mergePlaces([place(50, 2 * HOUR, "1-49")], [place(12, 3 * HOUR, "1-11,60")], undefined, lastSynced);
  expect(take).toEqual([]);
  expect(ahead).toEqual([]);
  expect(changed).toBe(true);
  expect(file.map((p) => [p.chapter, p.read])).toEqual([[50, "1-49,60"]]);
  expect(joined.map((p) => p.read)).toEqual(["1-49,60"]);
});

test("theirs is newer and further: it's taken, with this device's ticks kept too", () => {
  const { take, file } = mergePlaces([place(10, 2 * HOUR, "1-9,30")], [place(20, 3 * HOUR, "1-19")], undefined, lastSynced);
  expect(take.map((p) => [p.chapter, p.read])).toEqual([[20, "1-19,30"]]);
  expect(file.map((p) => p.read)).toEqual(["1-19,30"]);
});

test("only one side moved since the last sync: newest wins like before, so going back to reread still works", () => {
  const { take, joined } = mergePlaces([place(50, HOUR / 2, "1-49")], [place(12, 3 * HOUR, "1-11")], undefined, lastSynced);
  expect(take.map((p) => p.chapter)).toEqual([12]);
  expect(joined).toEqual([]);
});

test("a device that has never synced has no clashes", () => {
  const { take } = mergePlaces([place(50, 2 * HOUR, "1-49")], [place(12, 3 * HOUR, "1-11")]);
  expect(take.map((p) => p.chapter)).toEqual([12]);
});
