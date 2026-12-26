import { expect, test, vi } from "vitest";
import { coverLink, knownCover, saveCover, thumbnailSize } from "./covers";

const { exists, readFile } = vi.hoisted(() => ({ exists: vi.fn(), readFile: vi.fn() }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  BaseDirectory: { AppData: 0 },
  exists,
  readFile,
  mkdir: async () => {},
  writeFile: async () => {},
}));
vi.mock("../libs/fetch", () => ({ fetchApi: vi.fn() }));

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

test("saving a new cover replaces the old link", async () => {
  exists.mockResolvedValue(true);
  readFile.mockResolvedValue(new Uint8Array([1]));
  const old = await coverLink("book-3");
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  vi.stubGlobal("createImageBitmap", async () => ({ width: 10, height: 10 }));
  vi.stubGlobal("document", {
    createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob: (done: (b: Blob) => void) => done(new Blob(["new"])) }),
  });
  await saveCover("book-3", new Blob(["big"]));
  vi.unstubAllGlobals();
  expect(revoke).toHaveBeenCalledWith(old);
  expect(knownCover("book-3")).not.toBe(old);
});
