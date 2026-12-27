import { listNovelPlaces, saveNovel, takeNovelPlace } from "../library/novelsDb";
import { takeTicks } from "../library/chaptersDb";
import { listBookPlaces, takeBookPlace } from "../library/booksDb";
import { sources } from "../sources";
import { downloadCover } from "../library/covers";
import { loadSyncFile, saveSyncFile, type SyncFile } from "./drive";
import { currentAccount, googleReady, restoreSignIn, SignInError, signOut } from "./google";
import { keyOf, mergePlaces, missingHere, type NovelPlace } from "./places";
import { deviceName } from "./device";
import { mergeBooks, type BookPlace } from "./book";
import { joinMoved, notMoved, type Moved } from "./moved";
import { syncReadingSettings } from "./settingsStore";
import { load } from "@tauri-apps/plugin-store";

// The Sync this device switch in the account menu. Off = you stay signed in, but nothing goes to or from Drive.
// Your reading keeps its times while it's off, so turning it back on merges like after a day offline
export async function syncIsOn() {
  const store = await load("nyxa.json");
  return (await store.get<boolean>("syncOn")) !== false;
}

// Signed in with a different Google account than this device last synced with, and that one already has a Nyxa library.
// Nyxa waits for you to pick instead of mixing the two for good
export type AccountQuestion = { was: string; now: string; file: SyncFile };
let accountQuestion: AccountQuestion | null = null;
const accountListeners = new Set<(question: AccountQuestion | null) => void>();
export function watchAccountQuestion(listener: (question: AccountQuestion | null) => void) {
  accountListeners.add(listener);
  listener(accountQuestion);
  return () => {
    accountListeners.delete(listener);
  };
}

function askAboutAccount(question: AccountQuestion | null) {
  accountQuestion = question;
  for (const listener of accountListeners) listener(question);
}

// Mix them: this device syncs with the new account from now on, and both libraries end up in it
export async function mixLibraries() {
  const store = await load("nyxa.json");
  await store.set("syncAccount", accountQuestion?.now);
  await store.set("lastSynced", 1); // that time was for the old account, so now the further place is kept
  askAboutAccount(null);
  await syncNow();
}

// Sign out: nothing gets mixed. Sign in with the old account again to carry on with that one
export async function keepThemApart() {
  askAboutAccount(null);
  await signOut();
}

export async function setSyncOn(on: boolean) {
  const store = await load("nyxa.json");
  await store.set("syncOn", on);
  if (on) await syncNow();
  else setStatus({ at: null, error: "", failures: 0 }); // so the sync bar stops warning about a sync that isn't meant to run
}

let running: Promise<NovelPlace[]> | null = null;

// What a sync brought in from another device: the places it took, the ones further along that need
// a Go or Stay (see mergePlaces), the novels it added from your other device,
// the EPUB places it took, whether it took your other device's look,
// and which device saved the file (each place also says which device moved it)
export type Synced = {
  take: NovelPlace[];
  ahead: NovelPlace[];
  added: NovelPlace[];
  books: BookPlace[];
  look: boolean;
  device: string;
};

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

// Hands back the places it took from your other device
export function syncNow(): Promise<NovelPlace[]> {
  // If a sync is already going, wait for that one. Two at once could both make a file
  return (running ??= syncOnce()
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

let syncTimer: ReturnType<typeof setTimeout> | undefined;
let waitingForSync = false;

export function scheduleSync() {
  clearTimeout(syncTimer);

  syncTimer = setTimeout(() => {
    if (!running) {
      syncNow().catch(console.error);
      return;
    }

    if (waitingForSync) return;
    waitingForSync = true;

    const checkAgain = () => {
      waitingForSync = false;
      scheduleSync();
    };

    running.then(checkAgain, checkAgain);
  }, 300);
}

async function syncOnce() {
  if (!googleReady || !(await syncIsOn())) return null;
  if (!(await restoreSignIn())) {
    askAboutAccount(null); // you signed out, so there's no other account to ask about
    return null;
  }

  // When this sync started, not when it ended: something you read during the sync is newer than it
  const startedAt = Date.now();
  const store = await load("nyxa.json");
  const lastSynced = (await store.get<number>("lastSynced")) ?? 0;
  const file = await loadSyncFile();
  // Which account this device synced with last. Older copies of Nyxa never saved it, then whatever you're signed in with is fine
  const email = currentAccount()?.email ?? "";
  const was = await store.get<string>("syncAccount");
  if (was && was !== email && file) {
    askAboutAccount({ was, now: email, file });
    return null;
  }
  const look = await syncReadingSettings(file);
  // only the Stays made before this sync started count as done after it
  const keep = new Set(keepMine);
  const me = await deviceName();

  // kept on this device too, in case an older Nyxa saves the file without it
  const moved = joinMoved(await store.get<Moved>("moved"), file?.moved);
  await store.set("moved", moved);
  const theirs = notMoved(file?.novels ?? [], moved);

  // each of this device's places says it came from here, so with 3 devices the bar names the one that moved it
  const mine = notMoved(await listNovelPlaces(), moved).map(place => ({
    ...place,
    device: me,
  }));

  const { take, ahead, joined, changed, file: novels } = mergePlaces(
    mine, theirs, keep, lastSynced
  );

  for (const place of take) await takeNovelPlace(place);
  if (take.length) await takeTicks(take);
  if (joined.length) await takeTicks(joined); // a clash: this device gets the other one's ticks too

  const myBooks = (await listBookPlaces()).map(book => ({
    ...book,
    device: me,
  }));
  const books = mergeBooks(myBooks, file?.books ?? [], lastSynced === 1); // 1 = Mix them was just pressed
  for (const book of books.take) await takeBookPlace(book);

  let added: NovelPlace[] = [];
  try {
    if (!file || changed || theirs.length !== file.novels?.length || books.changed || look.upload) {
      await saveSyncFile({
        savedAt: Date.now(),
        device: me,
        settings: look.shared,
        settingTimes: look.stamps,
        settingsAt: Math.max(0, ...Object.values(look.stamps)),
        novels,
        moved,
        books: books.file,
      });
    }
    for (const key of keep) keepMine.delete(key);
    // only after Drive has this device's places, a sync that failed halfway hasn't really synced
    await store.set("lastSynced", startedAt);
    await store.set("syncAccount", email);
    added = await addMissing(missingHere(mine, novels));
  } finally {
    // even when the save fails, so the sync bar still shows what came in
    if (file) {
      for (const listener of listeners) {
        listener({
          take, ahead, added,
          books: books.take,
          look: look.received,
          device: file.device,
        });
      }
    }
  }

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
  for (const listener of listeners) listener({ take: [place], ahead: [], added: [], books: [], look: false, device });
}

// Stay on the sync bar: send this device's place to Drive as the one to keep
export async function stayHere(place: NovelPlace) {
  keepMine.add(keyOf(place));
  await syncNow();
  if (keepMine.has(keyOf(place))) await syncNow(); // a sync that was already going didn't know about the Stay yet
}
