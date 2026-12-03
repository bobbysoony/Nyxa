import type { Settings } from "../settings";

// The parts of the look that follow you to your other devices.
// Font size and margins stay on each device, a phone and a PC screen want different ones
const SYNCED = ["font", "lineHeight", "paragraphGap", "theme", "wordsPerMinute", "showTimeLeft"] as const;
export type Look = Pick<Settings, (typeof SYNCED)[number]>;

export function lookOf(settings: Settings): Look {
  return Object.fromEntries(SYNCED.map((key) => [key, settings[key]])) as Look;
}

// Did the synced part change? Moving a slider that only this device keeps (font size) doesn't count
export const sameLook = (a: Settings, b: Settings) => JSON.stringify(lookOf(a)) === JSON.stringify(lookOf(b));
