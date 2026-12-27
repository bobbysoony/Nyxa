import { fetch } from "@tauri-apps/plugin-http";
import type { Settings } from "../settings";
import { accessToken, currentAccount, SignInError, type GoogleAccount } from "./google";
import type { NovelPlace } from "./places";
import { describeSync } from "./summary";
import type { BookPlace } from "./book";
import type { SettingTimes } from "./look";
import type { Moved } from "./moved";

const FILES = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";

// The file Nyxa syncs with, in a folder of its own in My Drive. Next to it, a text copy for you to read
const NAME = "Nyxa sync.json";
const SUMMARY = "What's synced.txt";
const FOLDER = "Nyxa sync";
const FOLDER_TYPE = "application/vnd.google-apps.folder";

// What goes in the file. novels is missing in a file saved before lesson 26d, books before 26d3c
// and settingsAt (when the look last changed) before 26d4, so they're optional
export type SyncFile = {
  savedAt: number;
  device: string;
  settings: Partial<Settings>;
  settingsAt?: number;
  settingTimes?: SettingTimes;
  novels?: NovelPlace[];
  moved?: Moved; // novels that went to another site, so no device brings the old one back
  books?: BookPlace[];
};

// Every Drive request goes through here so the token and the error checks are in one place
type DriveInit = { method?: string; headers?: Record<string, string>; body?: string };

// status is Google's answer, 404 = the file is gone
class DriveError extends Error {
  constructor(readonly status: number, text: string) {
    super(`drive ${status}: ${text}`);
  }
}

function isGone(err: unknown) {
  return err instanceof DriveError && err.status === 404;
}

async function drive(url: string, init: DriveInit = {}, fresh = false): Promise<Response> {
  const token = await accessToken(fresh);
  const res = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  // Google can refuse a pass before its hour is up, so get a new one and try once more
  if (res.status === 401 && !fresh) return drive(url, init, true);
  if (res.status === 401) throw new SignInError("Google won't let Nyxa in. Sign out and sign in again.");
  if (!res.ok) throw new DriveError(res.status, await res.text());
  return res;
}

// A file in Drive that was found before. body is what was in it at time, so it's only downloaded again when time changes
type KnownFile = { id: string; parents: string[]; time: string; body: string | null };

// What Nyxa remembers about your Drive, so a sync where nothing changed is one small question.
// Only in memory, and it goes with one sign-in: signing out or switching account starts a new one,
// so one account's file can never be used for another
type Memory = { account: GoogleAccount | null; folder: string | null; files: Map<string, KnownFile> };
let memory: Memory | null = null;

function remembered(): Memory {
  const account = currentAccount();
  if (!memory || memory.account !== account) memory = { account, folder: null, files: new Map() };
  return memory;
}

function forget() {
  memory = null;
}

// With drive.file Google only ever lists files Nyxa made, so this can't find anything else of yours.
// It looks everywhere, not just in the folder, so a file saved before the folder existed is still found
async function findFile(name: string): Promise<KnownFile | null> {
  const known = remembered();
  const before = known.files.get(name);
  if (before) return before;
  // Drive's search puts the name in '...', so an apostrophe in it (What's synced.txt) has to be escaped as \'
  const q = encodeURIComponent(`name = '${name.replace(/'/g, "\\'")}' and trashed = false`);
  const res = await drive(`${FILES}?q=${q}&fields=files(id,parents)`);
  const { files } = await res.json();
  if (!files[0]) return null;
  const file: KnownFile = { id: files[0].id, parents: files[0].parents ?? [], time: "", body: null };
  known.files.set(name, file);
  return file;
}

async function findFolder(): Promise<string> {
  const known = remembered();
  if (known.folder) return known.folder;
  const q = encodeURIComponent(`name = '${FOLDER}' and mimeType = '${FOLDER_TYPE}' and trashed = false`);
  const { files } = await (await drive(`${FILES}?q=${q}&fields=files(id)`)).json();
  if (files[0]) return (known.folder = files[0].id as string);
  const res = await drive(FILES, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: FOLDER, mimeType: FOLDER_TYPE }),
  });
  return (known.folder = (await res.json()).id as string);
}

// The first save makes an empty file in the folder, after that we just write over it
async function writeFile(name: string, type: string, body: string): Promise<void> {
  const known = remembered();
  const knewIt = known.files.has(name);
  const folder = await findFolder();
  let file = await findFile(name);
  if (!file) {
    const res = await drive(FILES, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, mimeType: type, parents: [folder] }),
    });
    file = { id: (await res.json()).id, parents: [folder], time: "", body: null };
    known.files.set(name, file);
  } else if (!file.parents.includes(folder)) {
    // a file from before the folder: move it in, so there's still only one
    const from = file.parents.length ? `&removeParents=${file.parents.join(",")}` : "";
    await drive(`${FILES}/${file.id}?addParents=${folder}${from}`, { method: "PATCH" });
    file.parents = [folder];
  }

  let gone = false;
  try {
    const res = await drive(`${UPLOAD}/${file.id}?uploadType=media&fields=modifiedTime,trashed`, {
      method: "PATCH",
      headers: { "Content-Type": type },
      body,
    });
    const saved = await res.json();
    gone = saved.trashed;
    // the time Drive gave this save, so the next sync doesn't download what this device just sent
    file.time = saved.modifiedTime;
    file.body = body;
  } catch (err) {
    if (!knewIt || !isGone(err)) throw err;
    gone = true;
  }
  // You deleted it since Nyxa found it. Drive still lets you write to a file in the bin, so look again or make a new one
  if (knewIt && gone) {
    forget();
    await writeFile(name, type, body);
  }
}

export async function saveSyncFile(data: SyncFile) {
  try {
    await writeFile(NAME, "application/json", JSON.stringify(data));
    // the text copy is only for you to read, so if it fails the sync still counts
    await writeFile(SUMMARY, "text/plain", describeSync(data)).catch(console.error);
  } catch (err) {
    forget(); // you may have deleted the folder: the next sync looks for it again, or makes a new one
    throw err;
  }
}

export async function loadSyncFile(lookAgain = true): Promise<SyncFile | null> {
  const file = await findFile(NAME);
  if (!file) return null;
  try {
    const { modifiedTime, trashed } = await (await drive(`${FILES}/${file.id}?fields=modifiedTime,trashed`)).json();
    if (trashed) throw new DriveError(404, "in the bin");
    if (file.body === null || file.time !== modifiedTime) {
      file.body = await (await drive(`${FILES}/${file.id}?alt=media`)).text();
      file.time = modifiedTime;
    }
    return JSON.parse(file.body);
  } catch (err) {
    if (!isGone(err)) throw err;
    forget();
    // only once. If it's still gone the sync fails, saying there's no file would make a second one
    if (lookAgain) return loadSyncFile(false);
    throw err;
  }
}
