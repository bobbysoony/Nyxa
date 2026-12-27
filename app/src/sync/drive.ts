import { fetch } from "@tauri-apps/plugin-http";
import { accessToken, SignInError } from "./google";
import { Settings } from "../settings";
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

async function drive(url: string, init: DriveInit = {}, fresh = false): Promise<Response> {
  const token = await accessToken(fresh);
  const res = await fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } });
  // Google can refuse a pass before its hour is up, so get a new one and try once more
  if (res.status === 401 && !fresh) return drive(url, init, true);
  if (res.status === 401) throw new SignInError("Google won't let Nyxa in. Sign out and sign in again.");
  if (!res.ok) throw new Error(`drive ${res.status}: ${await res.text()}`);
  return res;
}

// With drive.file Google only ever lists files Nyxa made, so this can't find anything else of yours.
// It looks everywhere, not just in the folder, so a file saved before the folder existed is still found
async function findFile(name: string): Promise<{ id: string; parents: string[] } | null> {
  // Drive's search puts the name in '...', so an apostrophe in it (What's synced.txt) has to be escaped as \'
  const q = encodeURIComponent(`name = '${name.replace(/'/g, "\\'")}' and trashed = false`);
  const res = await drive(`${FILES}?q=${q}&fields=files(id,parents)`);
  const { files } = await res.json();
  return files[0] ? { id: files[0].id, parents: files[0].parents ?? [] } : null;
}

// Kept after the first find, so each sync doesn't ask Drive for it again
let folderId: string | null = null;

async function findFolder(): Promise<string> {
  if (folderId) return folderId;
  const q = encodeURIComponent(`name = '${FOLDER}' and mimeType = '${FOLDER_TYPE}' and trashed = false`);
  const { files } = await (await drive(`${FILES}?q=${q}&fields=files(id)`)).json();
  if (files[0]) return (folderId = files[0].id as string);
  const res = await drive(FILES, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: FOLDER, mimeType: FOLDER_TYPE }),
  });
  return (folderId = (await res.json()).id as string);
}

// The first save makes an empty file in the folder, after that we just write over it
async function writeFile(name: string, type: string, body: string, folder: string) {
  const found = await findFile(name);
  let id: string;
  if (!found) {
    const res = await drive(FILES, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, mimeType: type, parents: [folder] }),
    });
    id = (await res.json()).id;
  } else {
    id = found.id;
    if (!found.parents.includes(folder)) {
      // a file from before the folder: move it in, so there's still only one
      const from = found.parents.length ? `&removeParents=${found.parents.join(",")}` : "";
      await drive(`${FILES}/${id}?addParents=${folder}${from}`, { method: "PATCH" });
    }
  }
  await drive(`${UPLOAD}/${id}?uploadType=media`, { method: "PATCH", headers: { "Content-Type": type }, body });
}

export async function saveSyncFile(data: SyncFile) {
  try {
    const folder = await findFolder();
    await writeFile(NAME, "application/json", JSON.stringify(data), folder);
    // the text copy is only for you to read, so if it fails the sync still counts
    await writeFile(SUMMARY, "text/plain", describeSync(data), folder).catch(console.error);
  } catch (err) {
    folderId = null; // you may have deleted the folder: the next sync looks for it again, or makes a new one
    throw err;
  }
}

export async function loadSyncFile(): Promise<SyncFile | null> {
  const found = await findFile(NAME);
  if (!found) return null;
  const res = await drive(`${FILES}/${found.id}?alt=media`);
  return res.json();
}
