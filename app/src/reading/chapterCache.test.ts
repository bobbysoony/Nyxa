import { expect, test, vi } from "vitest";
import { chapterCache } from "./chapterCache";

function setup(total = 100) {
  const getText = vi.fn(async (index: number): Promise<string | null> => `text ${index}`);
  const asked = () => getText.mock.calls.map(([index]) => index);
  return { getText, asked, open: chapterCache(getText, total) };
}

test("the next chapter is fetched early, and only once", async () => {
  const { asked, open } = setup();
  expect(await open(5)).toBe("text 5");
  expect(asked()).toEqual([5, 6]);
  expect(await open(6)).toBe("text 6");
  expect(asked()).toEqual([5, 6, 7]);
});

test("a chapter that's still on its way isn't asked for again", async () => {
  const { asked, open } = setup();
  await Promise.all([open(5), open(5)]);
  expect(asked()).toEqual([5, 6]);
});

test("a chapter that failed early is tried again when you open it", async () => {
  const { getText, asked, open } = setup();
  getText.mockResolvedValueOnce("text 5").mockRejectedValueOnce(new Error("no internet"));
  expect(await open(5)).toBe("text 5");
  expect(await open(6)).toBe("text 6");
  expect(asked()).toEqual([5, 6, 6, 7]);
});

test("a chapter that fails when you open it says so, and nothing is fetched after it", async () => {
  const { getText, asked, open } = setup();
  getText.mockRejectedValueOnce(new Error("no internet"));
  await expect(open(5)).rejects.toThrow("no internet");
  expect(asked()).toEqual([5]);
});

test("a chapter that isn't downloaded is looked for again next time", async () => {
  const { getText, open } = setup(1);
  getText.mockResolvedValueOnce(null);
  expect(await open(0)).toBe(null);
  expect(await open(0)).toBe("text 0");
});

test("old chapters are dropped", async () => {
  const { asked, open } = setup();
  await open(5);
  await open(6);
  await open(7); // now 6, 7 and 8 are kept
  await open(6);
  expect(asked()).toEqual([5, 6, 7, 8]);
  await open(5);
  expect(asked()).toEqual([5, 6, 7, 8, 5]);
});

test("going back up doesn't look ahead, and neither does the last chapter", async () => {
  const { asked, open } = setup(10);
  await open(9);
  await open(4);
  expect(asked()).toEqual([9, 4]);
});
