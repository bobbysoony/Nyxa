import { expect, test, vi } from "vitest";
import { defaultSettings, type Settings } from "../settings";
import { upgradeFixes } from "./fixes";

// a pretend database with one novel, id 7
vi.mock("../db/novelsDb", () => ({
  getNovel: async (id: number) => (id === 7 ? { source: "site", path: "novel/abc" } : null),
}));

test("old fixes swap the novel id for source + path", async () => {
  const old = {
    ...defaultSettings,
    swaps: [{ find: "colour", replace: "color" }, { find: "MC", replace: "Sunny", novelId: 7 }],
    novelFilters: [{ find: "ads", novelId: 7 }],
  } as unknown as Settings;
  const upgraded = await upgradeFixes(old);
  expect(upgraded?.swaps).toEqual([{ find: "colour", replace: "color" }, { find: "MC", replace: "Sunny", novel: "site novel/abc" }]);
  expect(upgraded?.novelFilters).toEqual([{ find: "ads", novel: "site novel/abc" }]);
});

test("a fix for a novel that's gone is dropped", async () => {
  const old = { ...defaultSettings, novelFilters: [{ find: "ads", novelId: 99 }] } as unknown as Settings;
  expect((await upgradeFixes(old))?.novelFilters).toEqual([]);
});

test("nothing to upgrade gives null, so nothing gets saved", async () => {
  expect(await upgradeFixes({ ...defaultSettings, swaps: [{ find: "a", replace: "b", novel: "site x" }] })).toBeNull();
});
