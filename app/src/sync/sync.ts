import { load } from "@tauri-apps/plugin-store";
import { defaultSettings, Settings } from "../settings";
import { listNovelPlaces, takeNovelPlace, tickChaptersBefore } from "../library/db";
import { loadSyncFile, saveSyncFile } from "./drive";
import { googleReady, restoreSignIn } from "./google";
import { keyOf, mergePlaces, type NovelPlace } from "./places";
import { deviceName } from "./device";

let running: Promise<NovelPlace[]> | null = null;

// What a sync brought in from another device: the places it took, the ones further along that need
// a Go or Stay (see mergePlaces), and which device saved the file (each place also says which device moved it)
export type Synced = { take: NovelPlace[]; ahead: NovelPlace[]; device: string };

// Novels you said Stay to, so the next sync sends your place instead of asking again
const keepMine = new Set<string>();

// The sync bar and the Reader both listen here: the bar says what came in, the Reader jumps to a new place
const listeners = new Set<(synced: Synced) => void>();
export function watchSync(listener: (synced: Synced) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Gets the file, takes anything newer from it, and puts the merged file back.
// Pass settings to send yours too (Save to Drive). Without them the file keeps the settings it has.
// Hands back the places it took from your other device
export function syncNow(settings?: Settings): Promise<NovelPlace[]> {
  // A background sync carries no settings, so Save to Drive waits for it, then does its own
  if (settings && running) return running.then(() => syncNow(settings));
  // If a sync is already going, wait for that one. Two at once could both make a file
  return (running ??= syncOnce(settings).finally(() => (running = null)));
}

async function syncOnce(settings?: Settings) {
  if (!googleReady || !(await restoreSignIn())) return []; // not signed in, nothing to sync
  const file = await loadSyncFile();
  const keep = new Set(keepMine); // only the Stays made before this sync started count as done after it
  // each of this device's places says it came from here, so with 3 devices the bar names the one that moved it
  const me = await deviceName();
  const mine = (await listNovelPlaces()).map((place) => ({ ...place, device: me }));
  const { take, ahead, file: novels } = mergePlaces(mine, file?.novels ?? [], keep);
  for (const place of take) await takeNovelPlace(place);
  await tickChaptersBefore(take);
  if (file && take.length + ahead.length > 0) {
    for (const listener of listeners) listener({ take, ahead, device: file.device });
  }
  // nothing here is newer than Drive's copy, so the every-minute syncs don't write the same file again.
  // A Set makes it one lookup per novel instead of checking every novel against every other one
  const known = new Set((file?.novels ?? []).map((f) => `${keyOf(f)} ${f.changedAt}`));
  const same = file && !settings && novels.every((p) => known.has(`${keyOf(p)} ${p.changedAt}`));
  if (same) return take;
  await saveSyncFile({
    savedAt: Date.now(),
    device: me,
    settings: settings ?? file?.settings ?? (await savedSettings()),
    novels,
  });
  for (const key of keep) keepMine.delete(key);
  return take;
}

// Go on the sync bar: take the other device's place, and tell the Reader so it jumps there if that novel is open
export async function goThere(place: NovelPlace, device: string) {
  await takeNovelPlace(place);
  await tickChaptersBefore([place]);
  for (const listener of listeners) listener({ take: [place], ahead: [], device });
}

// Stay on the sync bar: send this device's place to Drive as the one to keep
export async function stayHere(place: NovelPlace) {
  keepMine.add(keyOf(place));
  await syncNow();
  if (keepMine.has(keyOf(place))) await syncNow(); // a sync that was already going didn't know about the Stay yet
}

// The very first sync has no file to copy settings from, so it uses this device's
async function savedSettings() {
  const store = await load("nyxa.json");
  return { ...defaultSettings, ...(await store.get<Settings>("settings")) };
}
