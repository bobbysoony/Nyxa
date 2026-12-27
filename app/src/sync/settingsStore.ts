import { load } from "@tauri-apps/plugin-store";
import { defaultSettings, type Settings } from "../settings";
import { upgradeFixes } from "../reading/fixes";
import type { SyncFile } from "./drive";
import {
  defaultSelection,
  legacyTimes,
  mergeSettings,
  preferences,
  type Preference,
  type Selection,
  type SettingTimes,
} from "./look";

type Store = Awaited<ReturnType<typeof load>>;

// Everything here reads nyxa.json, changes a bit and saves it back, so they take turns.
// Without that, a slider you move during a sync could get overwritten by the old value the sync had read
let pending = Promise.resolve();

function withStore<T>(work: (store: Store) => Promise<T>): Promise<T> {
  const result = pending.then(async () => work(await load("nyxa.json")));
  pending = result.then(() => {}, () => {}); // one that fails mustn't block the ones waiting behind it
  return result;
}

async function readSettings(store: Store) {
  const settings = { ...defaultSettings, ...await store.get<Settings>("settings") };
  // old fixes point at this device's novel ids, swap them for source + path once and save that
  const upgraded = await upgradeFixes(settings);
  if (!upgraded) return settings;
  await store.set("settings", upgraded);
  return upgraded;
}

async function readSelection(store: Store) {
  return {
    ...defaultSelection,
    ...await store.get<Selection>("syncSelection"),
  };
}

async function readTimes(store: Store): Promise<SettingTimes> {
  const times = await store.get<SettingTimes>("settingTimes");
  if (times) return times;

  const oldTime = await store.get<number>("settingsAt");
  return oldTime == null ? {} : legacyTimes(oldTime);
}

const listeners = new Set<() => void>();

export function watchReadingSettings(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const getReadingSettings = () => withStore(readSettings);
export const getSyncSelection = () => withStore(readSelection);

export function selectPreference(key: Preference, enabled: boolean) {
  return withStore(async store => {
    const selection = await readSelection(store);
    if (selection[key] === enabled) return;

    const times = await readTimes(store);
    // No time means this device has no say yet, so ticking it again takes Drive's value
    // instead of sending an old one over it
    delete times[key];

    await store.set("settingTimes", times);
    await store.set("syncSelection", { ...selection, [key]: enabled });
  });
}

export function editReadingSettings(previous: Settings, next: Settings) {
  return withStore(async store => {
    // only what you just changed, so a setting a sync just brought in isn't put back
    const keys = Object.keys(next) as (keyof Settings)[];
    const edits = Object.fromEntries(
      keys.filter(key => previous[key] !== next[key])
        .map(key => [key, next[key]])
    );

    const settings = { ...await readSettings(store), ...edits };
    const selection = await readSelection(store);
    const changed = preferences.filter(key => key in edits && selection[key]);

    if (changed.length) {
      const times = await readTimes(store);
      for (const key of changed) {
        // always later than the last change, even if this device's clock is behind the one that made it
        times[key] = Math.max(Date.now(), (times[key] ?? 0) + 1);
      }
      await store.set("settingTimes", times);
    }

    await store.set("settings", settings);
    return { settings, sharedEdit: changed.length > 0 };
  });
}

export function syncReadingSettings(file: SyncFile | null) {
  return withStore(async store => {
    const times = await readTimes(store);
    const result = mergeSettings(
      await readSettings(store),
      times,
      await readSelection(store),
      file?.settings ?? {},
      file?.settingTimes ?? legacyTimes(file?.settingsAt ?? 0)
    );

    if (result.received) {
      await store.set("settings", result.settings);
      for (const listener of listeners) listener();
    }

    if (preferences.some(key => times[key] !== result.times[key])) {
      await store.set("settingTimes", result.times);
      await store.set("settingsAt", Math.max(0, ...Object.values(result.times)));
    }

    return result;
  });
}
