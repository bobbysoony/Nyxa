import { expect, test, vi } from "vitest";
import { checkForUpdates } from "./updates";

const { slow, quick } = vi.hoisted(() => ({ slow: vi.fn(), quick: vi.fn() }));
vi.mock("../sources", () => ({
  sources: [
    { id: "slow", parseNovel: slow },
    { id: "quick", parseNovel: quick },
  ],
}));
vi.mock("./download", () => ({ sleep: async () => {}, queueChapters: vi.fn() }));
vi.mock("./covers", () => ({ refreshCover: vi.fn() }));
vi.mock("../db/chaptersDb", () => ({ chapterPaths: async () => [], saveChapterList: vi.fn() }));

const novels = ["slow", "slow", "quick", "quick"].map((source, i) => ({ id: i, name: `Novel ${i}`, source, path: `${i}`, status: "ongoing", list: "reading" }));
vi.mock("../db/novelsDb", () => ({
  novelsForUpdate: async () => novels,
  getNovel: async (id: number) => novels[id],
  moveIfFinished: vi.fn(),
  saveNovelStatus: vi.fn(),
  setBackFromHiatus: vi.fn(),
}));

test("a site that's down doesn't hold up the other one, and each site gets one request at a time", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const failSlow: (() => void)[] = [];
  slow.mockImplementation(() => new Promise((_, reject) => failSlow.push(() => reject(new Error("timed out")))));
  quick.mockResolvedValue({ chapters: [{ name: "Chapter 1", path: "1" }] });

  let done = 0;
  const check = checkForUpdates((progress) => (done = progress.done));
  await vi.waitFor(() => expect(done).toBe(2)); // both quick ones, while the slow site still hasn't answered
  expect(slow).toHaveBeenCalledTimes(1);

  failSlow[0]();
  await vi.waitFor(() => expect(slow).toHaveBeenCalledTimes(2));
  failSlow[1]();
  expect(await check).toEqual({ done: 4, total: 4, found: 2, failed: 2 });
});
