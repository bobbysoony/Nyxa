import type { Settings } from "../settings";

// The parts of the look that follow you to your other devices.
// Font size and margins stay on each device, a phone and a PC screen want different ones
const SYNCED = ["font", "lineHeight", "paragraphGap", "theme", "wordsPerMinute", "showTimeLeft"] as const;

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
  filters: "Hidden lines (every novel)",
  novelFilters: "Hidden lines (one novel)",
  swaps: "Swapped words",
};

export type Preference = keyof typeof preferenceLabels;
export type Selection = Record<Preference, boolean>;
export type SettingTimes = Partial<Record<Preference, number>>;
type SharedSettings = Partial<Pick<Settings, Preference>>;

export const preferences = Object.keys(preferenceLabels) as Preference[];

// Your fixes are on from the start too, you made them by hand so you'll want them everywhere
const originalPreferences = new Set<Preference>([...SYNCED, "filters", "novelFilters", "swaps"]);

// The fixes are lists, and two lists are never === even with the same things in them, so compare what's inside
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Your fixes plus Drive's, each one once
function join<T>(mine: T[], theirs: T[]) {
  const seen = new Set(mine.map((fix) => JSON.stringify(fix)));
  return [...mine, ...theirs.filter((fix) => !seen.has(JSON.stringify(fix)))];
}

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
      // Unticked here, but Drive keeps its value, or saving from this device would lose it for your other ones
      shared[key] = remoteValue;
      stamps[key] = remoteAt;

      if (!selection[key]) return;

      // Same time on both: the value decides, so every device picks the same one instead of swapping forever
      const takeRemote =
        localAt === undefined ||
        remoteAt > localAt ||
        (remoteAt === localAt &&
          JSON.stringify(remoteValue) > JSON.stringify(settings[key]));
      
      // The first time this device shares a list of fixes, it has no time for it yet.
      // Taking Drive's list then would throw away the fixes you made here, so keep both
      // and give the joined list a newer time, so your other device gets yours too
      if (takeRemote && localAt === undefined && Array.isArray(remoteValue)) {
        const both = join(settings[key] as unknown[], remoteValue) as Settings[K];
        if (!same(both, remoteValue)) {
          received ||= !same(settings[key], both);
          settings[key] = both;
          shared[key] = both;
          stamps[key] = times[key] = Math.max(Date.now(), remoteAt + 1);
          upload = true;
          return;
        }
      }

      if (takeRemote) {
        received ||= !same(settings[key], remoteValue);
        settings[key] = remoteValue;
        times[key] = remoteAt;
        return;
      }

      if (localAt === remoteAt && same(settings[key], remoteValue)) return;
    } else if (!selection[key]) {
      return;
    }

    shared[key] = settings[key];
    // if you never changed it here it gets time 0, so any real change on another device beats it
    stamps[key] = times[key] = localAt ?? 0;
    upload = true;
  }

  preferences.forEach(merge);
  return { settings, times, shared, stamps, upload, received };
}
