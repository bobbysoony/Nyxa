import { expect, test, vi } from "vitest";
import { coverLink, knownCover, refreshCover, saveCover, thumbnailSize } from "./covers";

const { exists, readFile, stat, fetchApi } = vi.hoisted(() => ({
  exists: vi.fn(),
  readFile: vi.fn(),
  stat: vi.fn(),
  fetchApi: vi.fn(async () => ({ ok: false })),
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  BaseDirectory: { AppData: 0 },
  exists,
  readFile,
  stat,
  mkdir: async () => {},
  writeFile: async () => {},
}));
vi.mock("../libs/fetch", () => ({ fetchApi }));

test("a big cover shrinks to 300 wide and keeps its shape", () => {
  expect(thumbnailSize(1200, 1800)).toEqual({ width: 300, height: 450 });
});

test("a small cover is never made bigger", () => {
  expect(thumbnailSize(200, 300)).toEqual({ width: 200, height: 300 });
});

test("a cover's file is only read once", async () => {
  exists.mockResolvedValue(true);
  readFile.mockResolvedValue(new Uint8Array([1]));
  const link = await coverLink("book-1");
  expect(await coverLink("book-1")).toBe(link);
  expect(knownCover("book-1")).toBe(link);
  expect(readFile).toHaveBeenCalledTimes(1);
});

test("no cover isn't remembered, so one that turns up later shows", async () => {
  exists.mockResolvedValueOnce(false);
  expect(await coverLink("book-2")).toBe(null);
  exists.mockResolvedValue(true);
  readFile.mockResolvedValue(new Uint8Array([1]));
  expect(await coverLink("book-2")).toMatch(/^blob:/);
});

test("Refresh only downloads a cover that's missing or over a month old", async () => {
  const daysAgo = (days: number) => ({ mtime: new Date(Date.now() - days * 24 * 60 * 60 * 1000) });
  exists.mockResolvedValue(true);
  stat.mockResolvedValue(daysAgo(29));
  await refreshCover("novel-1", "cover.jpg");
  expect(fetchApi).toHaveBeenCalledTimes(0);

  stat.mockResolvedValue(daysAgo(31));
  await refreshCover("novel-1", "cover.jpg");
  expect(fetchApi).toHaveBeenCalledTimes(1);

  exists.mockResolvedValue(false);
  await refreshCover("novel-1", "cover.jpg");
  expect(fetchApi).toHaveBeenCalledTimes(2);
});

test("saving a new cover replaces the old link", async () => {
  exists.mockResolvedValue(true);
  readFile.mockResolvedValue(new Uint8Array([1]));
  const old = await coverLink("book-3");
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  vi.stubGlobal("createImageBitmap", async () => ({ width: 10, height: 10, close() {} }));
  vi.stubGlobal("document", {
    createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob: (done: (b: Blob) => void) => done(new Blob(["new"])) }),
  });
  await saveCover("book-3", new Blob(["big"]));
  vi.unstubAllGlobals();
  expect(revoke).toHaveBeenCalledWith(old);
  expect(knownCover("book-3")).not.toBe(old);
});
