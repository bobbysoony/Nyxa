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

export const preferenceLabels = {
  font: "Font",
  fontSize: "Font size",
  readingMode: "Reading mode",
  theme: "Theme",
  margin: "Margin",
  lineHeight: "Line height",
  paragraphGap: "Paragraph gap",
  wordsPerMinute: "Reading speed",
  showTimeLeft: "Show time left",
};

export type Preference = keyof typeof preferenceLabels;
export type Selection = Record<Preference, boolean>;
export type SettingTimes = Partial<Record<Preference, number>>;
type SharedSettings = Partial<Pick<Settings, Preference>>;

export const preferences = Object.keys(preferenceLabels) as Preference[];

const originalPreferences = new Set<Preference>(SYNCED);

export const defaultSelection = Object.fromEntries(
  preferences.map(key => [key, originalPreferences.has(key)])
) as Selection;

// Older Drive files used one timestamp for the original six preferences.
export function legacyTimes(at: number): SettingTimes {
  return Object.fromEntries(SYNCED.map(key => [key, at]));
}

export function mergeSettings(
  local: Settings,
  localTimes: SettingTimes,
  selection: Selection,
  remote: SharedSettings,
  remoteTimes: SettingTimes
) {
  const settings = { ...local };
  const times = { ...localTimes };
  const shared: SharedSettings = {};
  const stamps: SettingTimes = {};
  let upload = false;
  let received = false;

  function merge<K extends Preference>(key: K) {
    const remoteValue = remote[key];
    const remoteAt = remoteTimes[key];
    const localAt = times[key];

    if (remoteValue !== undefined && remoteAt !== undefined) {
      // Preserve the Drive value even if this device has opted out.
      shared[key] = remoteValue;
      stamps[key] = remoteAt;

      if (!selection[key]) return;

      const takeRemote =
        localAt === undefined ||
        remoteAt > localAt ||
        (remoteAt === localAt &&
          JSON.stringify(remoteValue) > JSON.stringify(settings[key]));

      if (takeRemote) {
        received ||= settings[key] !== remoteValue;
        settings[key] = remoteValue;
        times[key] = remoteAt;
        return;
      }

      if (localAt === remoteAt && settings[key] === remoteValue) return;
    } else if (!selection[key]) {
      return;
    }

    shared[key] = settings[key];
    stamps[key] = times[key] = localAt ?? 0;
    upload = true;
  }

  preferences.forEach(merge);
  return { settings, times, shared, stamps, upload, received };
}
