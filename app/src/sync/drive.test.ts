import { beforeEach, expect, test, vi } from "vitest";
import { defaultSettings } from "../settings";
import { loadSyncFile, saveSyncFile, type SyncFile } from "./drive";
import { currentAccount } from "./google";

type DriveFile = { id: string; name: string; parents: string[]; body: string; modifiedTime: string; trashed: boolean };
const { pretend } = vi.hoisted(() => ({ pretend: { files: [] as DriveFile[], asked: [] as string[], clock: 0, failUpload: false } }));

vi.mock("./google", () => ({ accessToken: async () => "pass", currentAccount: vi.fn(), SignInError: class extends Error {} }));

// a pretend Google Drive that writes down every request it gets
vi.mock("@tauri-apps/plugin-http", () => ({
  fetch: async (link: string, init: { method?: string; body?: string }) => {
    const url = new URL(link);
    const method = init.method ?? "GET";
    const upload = url.pathname.startsWith("/upload");
    const id = url.pathname.split("/files/")[1];
    const ok = (body: unknown) => new Response(JSON.stringify(body));
    if (!id && method === "GET") {
      pretend.asked.push("find");
      const name = url.searchParams.get("q")!.match(/^name = '(.*?)' and/)![1].replace("\\'", "'");
      return ok({ files: pretend.files.filter((file) => file.name === name && !file.trashed) });
    }
    if (!id) {
      pretend.asked.push("make");
      const { name, parents = [] } = JSON.parse(init.body!);
      return ok(add(name, "", parents));
    }
    const file = pretend.files.find((one) => one.id === id);
    if (!file) return new Response("not found", { status: 404 });
    if (upload) {
      pretend.asked.push("upload");
      if (pretend.failUpload) return new Response("oops", { status: 500 });
      write(file, init.body!);
      return ok(file);
    }
    if (url.searchParams.get("alt") === "media") {
      pretend.asked.push("download");
      return new Response(file.body);
    }
    pretend.asked.push("time");
    return ok(file);
  },
}));

function write(file: DriveFile, body: string) {
  file.body = body;
  file.modifiedTime = String(++pretend.clock);
}

function add(name: string, body: string, parents: string[] = []) {
  const file = { id: `file${++pretend.clock}`, name, parents, body, modifiedTime: String(pretend.clock), trashed: false };
  pretend.files.push(file);
  return file;
}

const from = (device: string): SyncFile => ({ savedAt: 1, device, settings: defaultSettings, novels: [], books: [] });
const addSyncFile = (device: string) => add("Nyxa sync.json", JSON.stringify(from(device)));

// what Drive got asked since the last time this was called
const asked = () => pretend.asked.splice(0);

function signIn(email: string) {
  const account = { name: "Reader", email, accessToken: "", refreshToken: "", expiresAt: 0 };
  vi.mocked(currentAccount).mockReturnValue(account);
}

beforeEach(() => {
  Object.assign(pretend, { files: [], asked: [], failUpload: false });
  signIn("me@gmail.com"); // a new sign-in, so nothing is remembered from the test before
});

test("a file that didn't change isn't downloaded again", async () => {
  addSyncFile("Phone");
  expect((await loadSyncFile())?.device).toBe("Phone");
  expect(asked()).toEqual(["find", "time", "download"]);
  expect((await loadSyncFile())?.device).toBe("Phone");
  expect(asked()).toEqual(["time"]);
});

test("a file your other device changed is downloaded again", async () => {
  const file = addSyncFile("Phone");
  await loadSyncFile();
  write(file, JSON.stringify(from("Tablet")));
  asked();
  expect((await loadSyncFile())?.device).toBe("Tablet");
  expect(asked()).toEqual(["time", "download"]);
});

test("what this device just saved isn't downloaded either", async () => {
  await saveSyncFile(from("PC"));
  asked();
  expect((await loadSyncFile())?.device).toBe("PC");
  expect(asked()).toEqual(["time"]);
  await saveSyncFile(from("PC"));
  expect(asked()).toEqual(["upload", "upload"]); // the sync file and the text copy, no searching
});

test("a deleted file (404) or one in the bin gets looked for again", async () => {
  addSyncFile("Phone");
  await loadSyncFile();
  pretend.files = [];
  const next = addSyncFile("Tablet");
  asked();
  expect((await loadSyncFile())?.device).toBe("Tablet");
  expect(asked()).toEqual(["find", "time", "download"]);
  next.trashed = true;
  expect(await loadSyncFile()).toBe(null);
});

test("a text copy you put in the bin gets made again", async () => {
  await saveSyncFile(from("PC"));
  const isText = (file: DriveFile) => file.name === "What's synced.txt";
  pretend.files.find(isText)!.trashed = true;
  await saveSyncFile(from("PC"));
  expect(pretend.files.filter((file) => isText(file) && !file.trashed)).toHaveLength(1);
  expect(pretend.files.filter((file) => file.name === "Nyxa sync.json")).toHaveLength(1);
});

test("a save that failed forgets the copy", async () => {
  addSyncFile("Phone");
  await loadSyncFile();
  pretend.failUpload = true;
  await expect(saveSyncFile(from("PC"))).rejects.toThrow("drive 500");
  asked();
  expect((await loadSyncFile())?.device).toBe("Phone");
  expect(asked()).toEqual(["find", "time", "download"]);
});

test("another account starts fresh, and so does signing back in", async () => {
  const mine = addSyncFile("Phone");
  await loadSyncFile();
  signIn("other@gmail.com");
  pretend.files = [];
  expect(await loadSyncFile()).toBe(null);
  pretend.files = [mine];
  signIn("me@gmail.com");
  asked();
  expect((await loadSyncFile())?.device).toBe("Phone");
  expect(asked()).toEqual(["find", "time", "download"]);
});
