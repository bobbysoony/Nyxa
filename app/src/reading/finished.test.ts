import { expect, test } from "vitest";
import { finishedChapters } from "./finished";

test("turning into the next chapter finishes the one before", () => {
  expect(finishedChapters(4, 5, false)).toEqual([4]);
});

test("one long scroll finishes every chapter it went past", () => {
  expect(finishedChapters(4, 7, true)).toEqual([4, 5, 6]);
});

test("turning pages inside a chapter finishes nothing", () => {
  expect(finishedChapters(5, 5, false)).toEqual([]);
  expect(finishedChapters(5, 5, true)).toEqual([]);
});

test("jumping ahead or going back finishes nothing", () => {
  expect(finishedChapters(5, 40, false)).toEqual([]);
  expect(finishedChapters(5, 4, false)).toEqual([]);
  expect(finishedChapters(5, 2, true)).toEqual([]);
});

test("the first page after opening the novel finishes nothing", () => {
  expect(finishedChapters(null, 0, false)).toEqual([]);
  expect(finishedChapters(null, 3, true)).toEqual([]);
});
