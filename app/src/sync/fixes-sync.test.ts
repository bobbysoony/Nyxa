import { expect, test } from "vitest";
import { defaultSettings, type Swap } from "../settings";
import { defaultSelection, mergeSettings, preferences, type SettingTimes } from "./look";

const mine = { ...defaultSettings, swaps: [{ find: "MC", replace: "Sunny" }] };
// every setting at one time, then swaps at its own
const at = (time: number, swaps?: number): SettingTimes => ({
  ...Object.fromEntries(preferences.map((key) => [key, time])),
  ...(swaps === undefined ? { swaps: undefined } : { swaps }),
});
const drive = (swaps: Swap[]) => ({ ...defaultSettings, swaps });

test("the same fixes at the same time upload nothing (no ping-pong)", () => {
  const result = mergeSettings(mine, at(100, 100), defaultSelection, drive([{ find: "MC", replace: "Sunny" }]), at(100, 100));
  expect(result.upload).toBe(false);
  expect(result.received).toBe(false);
});

test("the first time, your fixes and Drive's are joined and sent back", () => {
  const result = mergeSettings(mine, at(100), defaultSelection, drive([{ find: "teh", replace: "the" }]), at(100, 100));
  expect(result.settings.swaps).toEqual([{ find: "MC", replace: "Sunny" }, { find: "teh", replace: "the" }]);
  expect(result.received).toBe(true);
  expect(result.upload).toBe(true);
  expect(result.stamps.swaps).toBeGreaterThan(100);
});

test("after that, newest wins, so removing a fix on one device removes it on the other", () => {
  const result = mergeSettings(mine, at(100, 100), defaultSelection, drive([]), at(100, 200));
  expect(result.settings.swaps).toEqual([]);
  expect(result.upload).toBe(false);
});

test("untick Swapped words and Drive's list stays, but yours isn't touched", () => {
  const selection = { ...defaultSelection, swaps: false };
  const result = mergeSettings(mine, at(100), selection, drive([]), at(100, 200));
  expect(result.settings.swaps).toEqual(mine.swaps);
  expect(result.shared.swaps).toEqual([]);
});
