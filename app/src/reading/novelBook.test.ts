import { expect, test, vi } from "vitest";
import type { ChapterRow } from "../db/chaptersDb";
import { groupVolumes, makeNovelBook } from "./novelBook";

const { select, parseChapter } = vi.hoisted(() => ({ select: vi.fn(), parseChapter: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null })); // nothing is downloaded
vi.mock("../db/db", () => ({ getDb: async () => ({ select }) }));
vi.mock("../sources", () => ({ sources: [{ id: "example", parseChapter }] }));

function chapter(number: number, name = `Chapter ${number}`, volume: string | null = null): ChapterRow {
  return { id: number, novel_id: 1, number, name, path: "", volume, downloaded: 1, read: 0 };
}

test("uses the site's volumes when it has them", () => {
  const volumes = groupVolumes([chapter(1, "A", "Book One"), chapter(2, "B", "Book One"), chapter(3, "C", "Book Two")]);
  expect(volumes.map((v) => v.label)).toEqual(["Book One", "Book Two"]);
  expect(volumes[0].chapters).toHaveLength(2);
});

test("reads volumes from chapter titles", () => {
  const volumes = groupVolumes([chapter(1, "Vol. 1 Chapter 1"), chapter(2, "Volume 2 - Chapter 1")]);
  expect(volumes.map((v) => v.label)).toEqual(["Volume 1", "Volume 2"]);
});

test("falls back to blocks of 250", () => {
  const volumes = groupVolumes([chapter(1), chapter(250), chapter(251)]);
  expect(volumes.map((v) => v.label)).toEqual(["Chapters 1–250", "Chapters 251–500"]);
});

async function openBook(source: string) {
  select.mockResolvedValueOnce([{ source, path: "/novel", name: "A novel" }]);
  select.mockResolvedValueOnce([chapter(1), chapter(2)]);
  return (await makeNovelBook(1))!;
}

async function pageText(url: unknown) {
  return (await fetch(String(url))).text();
}

test("a chapter that fails shows an error and counts as failed until it loads", async () => {
  const book = await openBook("example");
  parseChapter.mockRejectedValueOnce(new Error("no internet"));
  expect(await pageText(await book.sections![1].load())).toContain("Couldn't load this chapter");
  expect([...book.failed]).toEqual([1]);

  parseChapter.mockResolvedValueOnce("<p>The story.</p>");
  expect(await pageText(await book.sections![1].load())).toContain("The story.");
  expect(book.failed.size).toBe(0);
});

test("a chapter that isn't downloaded counts as failed when its site isn't here", async () => {
  const book = await openBook("gone");
  expect(await pageText(await book.sections![0].load())).toContain("isn't downloaded");
  expect([...book.failed]).toEqual([0]);
});
