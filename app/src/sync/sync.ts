import { load } from "@tauri-apps/plugin-store";
import { defaultSettings, Settings } from "../settings";
import { listBookPlaces, listNovelPlaces, saveNovel, takeBookPlace, takeNovelPlace, takeTicks } from "../library/db";
import { sources } from "../sources";
import { downloadCover } from "../library/covers";
import { loadSyncFile, saveSyncFile } from "./drive";
import { googleReady, restoreSignIn, SignInError } from "./google";
import { keyOf, mergePlaces, missingHere, type NovelPlace } from "./places";
import { deviceName } from "./device";
import { mergeBooks, type BookPlace } from "./book";

let running: Promise<NovelPlace[]> | null = null;

// What a sync brought in from another device: the places it took, the ones further along that need
// a Go or Stay (see mergePlaces), the novels it added from your other device,
// the EPUB places it took, and which device saved the file (each place also says which device moved it)
export type Synced = { take: NovelPlace[]; ahead: NovelPlace[]; added: NovelPlace[]; books: BookPlace[]; device: string };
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

// How the last sync went, for the account menu and the sync bar. failures counts the ones in a row,
// so one hiccup doesn't warn you but sync quietly not working for minutes does
export type SyncStatus = { at: number | null; error: string; failures: number };
let status: SyncStatus = { at: null, error: "", failures: 0 };
const statusListeners = new Set<(status: SyncStatus) => void>();
export function watchSyncStatus(listener: (status: SyncStatus) => void) {
  statusListeners.add(listener);
  listener(status); // straight away, so the menu shows the last sync as soon as it opens
  return () => {
    statusListeners.delete(listener);
  };
}

function setStatus(next: SyncStatus) {
  status = next;
  for (const listener of statusListeners) listener(status);
}

function syncError(err: unknown) {
  if (navigator.onLine === false) return "No internet";
  return err instanceof SignInError ? err.message : "Couldn't reach your Google Drive";
}

// Pass settings to send yours too (Save to Drive). Without them the file keeps the settings it has.
// Hands back the places it took from your other device
export function syncNow(settings?: Settings): Promise<NovelPlace[]> {
  // A background sync carries no settings, so Save to Drive waits for it, then does its own
  if (settings && running) {
    const save = () => syncNow(settings);
    return running.then(save, save);
  }
  // If a sync is already going, wait for that one. Two at once could both make a file
  return (running ??= syncOnce(settings)
    .then(
      (take) => {
        if (take !== null) setStatus({ at: Date.now(), error: "", failures: 0 });
        else if (status.at || status.failures) setStatus({ at: null, error: "", failures: 0 });
        return take ?? [];
      },
      (err) => {
        setStatus({ ...status, error: syncError(err), failures: status.failures + 1 });
        throw err;
      },
    )
    .finally(() => (running = null)));
}

async function syncOnce(settings?: Settings) {
  if (!googleReady || !(await restoreSignIn())) {
    if (settings) throw new SignInError("Sign in to Google before saving to Drive.");
    return null;
  }
  const file = await loadSyncFile();
  const keep = new Set(keepMine); // only the Stays made before this sync started count as done after it
  // each of this device's places says it came from here, so with 3 devices the bar names the one that moved it
  const me = await deviceName();
  const mine = (await listNovelPlaces()).map((place) => ({ ...place, device: me }));
  const { take, ahead, changed, file: novels } = mergePlaces(mine, file?.novels ?? [], keep);
  for (const place of take) await takeNovelPlace(place);
  if (take.length) await takeTicks(take);
  const added = await addMissing(missingHere(mine, novels));
  const myBooks = (await listBookPlaces()).map((book) => ({ ...book, device: me }));
  const books = mergeBooks(myBooks, file?.books ?? []);
  for (const book of books.take) await takeBookPlace(book);
  if (file) {
    for (const listener of listeners) listener({ take, ahead, added, books: books.take, device: file.device });
  }
  if (!file || settings || changed || books.changed) {
    await saveSyncFile({
      savedAt: Date.now(),
      device: me,
      settings: settings ?? file?.settings ?? (await savedSettings()),
      novels,
      books: books.file,
    });
  }
  for (const key of keep) keepMine.delete(key);
  return take;
}

// A few per sync, so a fresh device with 30 novels doesn't keep the Go/Stay question waiting behind 30 site trips.
// The rest come in on the next syncs, a minute apart
const ADD_PER_SYNC = 5;
// When a novel last failed to add. A site that's down gets asked again after 30 minutes, not every sync.
// Only in memory: restarting the app tries once more, which is fine
const RETRY_AFTER = 30 * 60 * 1000;
const failedAt = new Map<string, number>();

// Novels your other device has and this one doesn't: fetch each one from its site and add it, place and all.
// One that fails (offline, site down) is still missing next sync, so it's tried again once RETRY_AFTER has passed.
// There's no Remove button yet, so a novel in Drive always comes back. Remove will need a "removed" marker in the file
async function addMissing(missing: NovelPlace[]) {
  const added: NovelPlace[] = [];
  const due = missing.filter(
    (place) =>
      // a source this device doesn't have: skipped, Drive keeps the novel until it does
      sources.some((s) => s.id === place.source) && Date.now() - (failedAt.get(keyOf(place)) ?? 0) > RETRY_AFTER,
  );
  for (const place of due.slice(0, ADD_PER_SYNC)) {
    const source = sources.find((s) => s.id === place.source)!;
    try {
      const novel = await source.parseNovel(place.path);
      const id = await saveNovel(source.id, novel);
      if (novel.cover) downloadCover(`novel-${id}`, novel.cover).catch(console.error);
      await takeNovelPlace(place); // same place, list and time as the other device, so the next sync sees no change
      await takeTicks([place]);
      added.push(place);
      failedAt.delete(keyOf(place));
    } catch (err) {
      failedAt.set(keyOf(place), Date.now());
      console.error(`Couldn't add ${place.name} from your other device:`, err);
    }
  }
  return added;
}

// Go on the sync bar: take the other device's place, and tell the Reader so it jumps there if that novel is open
export async function goThere(place: NovelPlace, device: string) {
  await takeNovelPlace(place);
  await takeTicks([place]);
  for (const listener of listeners) listener({ take: [place], ahead: [], added: [], books: [], device });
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
