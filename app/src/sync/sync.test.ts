import { beforeEach, expect, test, vi } from "vitest";
import { defaultSettings } from "../settings";
import { listNovelPlaces } from "../library/novelsDb";
import { listBookPlaces } from "../library/booksDb";
import { loadSyncFile, saveSyncFile, type SyncFile } from "./drive";
import { currentAccount, restoreSignIn, signOut } from "./google";
import { keepThemApart, mixLibraries, setSyncOn, syncNow, watchAccountQuestion, watchSyncStatus } from "./sync";

vi.mock("./drive", () => ({ loadSyncFile: vi.fn(), saveSyncFile: vi.fn() }));
vi.mock("./google", () => ({
  googleReady: true,
  restoreSignIn: vi.fn(),
  currentAccount: vi.fn(),
  signOut: vi.fn(),
  SignInError: class extends Error {},
}));
vi.mock("./device", () => ({ deviceName: async () => "PC" }));
vi.mock("../library/novelsDb", () => ({ listNovelPlaces: vi.fn(async () => []), takeNovelPlace: vi.fn() }));
vi.mock("../library/chaptersDb", () => ({ takeTicks: vi.fn() }));
vi.mock("../library/booksDb", () => ({ listBookPlaces: vi.fn(async () => []), takeBookPlace: vi.fn() }));
// a pretend nyxa.json, emptied before each test
const saved = new Map<string, unknown>();
vi.mock("@tauri-apps/plugin-store", () => ({
  load: async () => ({ get: async (key: string) => saved.get(key), set: async (key: string, value: unknown) => void saved.set(key, value) }),
}));

const file: SyncFile = { savedAt: 1, device: "PC", settings: defaultSettings, novels: [] };

beforeEach(() => {
  vi.resetAllMocks();
  saved.clear();
  vi.mocked(restoreSignIn).mockResolvedValue({
    name: "Reader", email: "", accessToken: "", refreshToken: "", expiresAt: 0,
  });
  vi.mocked(loadSyncFile).mockResolvedValue(file);
});

test("a newer look from your other device comes in, but your font size stays", async () => {
  saved.set("settings", { ...defaultSettings, fontSize: 30 });
  saved.set("settingsAt", 100);
  vi.mocked(loadSyncFile).mockResolvedValue({ ...file, settings: { ...defaultSettings, theme: "sepia", fontSize: 12 }, settingsAt: 200 });
  await syncNow();
  expect(saved.get("settings")).toMatchObject({ theme: "sepia", fontSize: 30 });
  expect(saved.get("settingsAt")).toBe(200);
  // an older sync file has no times for your fixes, so this device sends its own up once
  expect(saveSyncFile).toHaveBeenCalledTimes(1);
});

test("a newer look here goes to Drive with its time", async () => {
  saved.set("settings", { ...defaultSettings, theme: "light" });
  saved.set("settingsAt", 300);
  vi.mocked(loadSyncFile).mockResolvedValue({ ...file, settingsAt: 200 });
  await syncNow();
  expect(saveSyncFile).toHaveBeenCalledWith(expect.objectContaining({ settingsAt: 300, settings: expect.objectContaining({ theme: "light" }) }));
});

test("the same look time on both writes nothing", async () => {
  saved.set("settingsAt", 200);
  vi.mocked(loadSyncFile).mockResolvedValue({ ...file, settingsAt: 200 });
  await syncNow(); // the old file has no fixes yet, so they go up this once
  const sent = vi.mocked(saveSyncFile).mock.calls[0][0];
  vi.mocked(loadSyncFile).mockResolvedValue(sent);
  await syncNow();
  expect(saveSyncFile).toHaveBeenCalledTimes(1);
});

test("signed-out background checks clear the previous sync status", async () => {
  await syncNow();
  const status = vi.fn();
  const stop = watchSyncStatus(status);
  try {
    expect(status).toHaveBeenLastCalledWith({ at: expect.any(Number), error: "", failures: 0 });
    vi.mocked(restoreSignIn).mockResolvedValue(null);
    await syncNow();
    expect(status).toHaveBeenLastCalledWith({ at: null, error: "", failures: 0 });
  } finally {
    stop();
  }
});

test("with sync off, Drive isn't touched", async () => {
  await setSyncOn(false);
  await syncNow();
  expect(loadSyncFile).not.toHaveBeenCalled();
});

test("a sync remembers when it started, for spotting clashes next time", async () => {
  const before = Date.now();
  await syncNow();
  expect(saved.get("lastSynced")).toBeGreaterThanOrEqual(before);
});

// signed in as new@, but this device last synced with old@
function switchedAccount() {
  saved.set("syncAccount", "old@gmail.com");
  vi.mocked(currentAccount).mockReturnValue({
    name: "Reader", email: "new@gmail.com", accessToken: "", refreshToken: "", expiresAt: 0,
  });
}

test("Mix them keeps the place that's further along, even when the other one is newer", async () => {
  switchedAccount();
  saved.set("lastSynced", 5000); // with the old account, after both places
  const place = { source: "site", path: "a", name: "A", paragraph: 0, list: "reading" };
  vi.mocked(listNovelPlaces).mockResolvedValue([{ ...place, chapter: 151, changedAt: 1000, read: "1-150" }]);
  vi.mocked(loadSyncFile).mockResolvedValue({
    savedAt: 1, device: "your phone", settings: defaultSettings,
    novels: [{ ...place, chapter: 3, changedAt: 2000, read: "1-2", device: "your phone" }],
  });
  await syncNow();
  await mixLibraries();
  expect(vi.mocked(saveSyncFile).mock.lastCall?.[0].novels).toMatchObject([{ chapter: 151, read: "1-150" }]);
  vi.mocked(listNovelPlaces).mockResolvedValue([]);
});

test("Mix them keeps the further place in an EPUB too", async () => {
  switchedAccount();
  saved.set("lastSynced", 5000);
  const book = { key: "a", title: "A", read: [] };
  vi.mocked(listBookPlaces).mockResolvedValue([{ ...book, position: "epubcfi(/6/20!/4/2)", changedAt: 1000 }]);
  vi.mocked(loadSyncFile).mockResolvedValue({ ...file, books: [{ ...book, position: "epubcfi(/6/8!/4/2)", changedAt: 2000 }] });
  await syncNow();
  await mixLibraries();
  expect(vi.mocked(saveSyncFile).mock.lastCall?.[0].books).toMatchObject([{ position: "epubcfi(/6/20!/4/2)" }]);
});

test("another account that already has a library: nothing is mixed until you pick", async () => {
  switchedAccount();
  const asked = vi.fn();
  const stop = watchAccountQuestion(asked);
  try {
    await syncNow();
    expect(saveSyncFile).not.toHaveBeenCalled();
    expect(asked).toHaveBeenLastCalledWith(expect.objectContaining({ was: "old@gmail.com", now: "new@gmail.com" }));
    await mixLibraries(); // Mix them
    expect(saveSyncFile).toHaveBeenCalled();
    expect(saved.get("syncAccount")).toBe("new@gmail.com");
    expect(asked).toHaveBeenLastCalledWith(null);
  } finally {
    stop();
  }
});

test("another account with an empty Drive just starts syncing, there's nothing to mix", async () => {
  switchedAccount();
  vi.mocked(loadSyncFile).mockResolvedValue(null);
  await syncNow();
  expect(saveSyncFile).toHaveBeenCalled();
  expect(saved.get("syncAccount")).toBe("new@gmail.com");
});

test("Sign out on the question signs out and mixes nothing", async () => {
  switchedAccount();
  await syncNow();
  await keepThemApart();
  expect(signOut).toHaveBeenCalled();
  expect(saveSyncFile).not.toHaveBeenCalled();
});

test("signing out from the menu takes the question away too", async () => {
  switchedAccount();
  const asked = vi.fn();
  const stop = watchAccountQuestion(asked);
  try {
    await syncNow();
    expect(asked).toHaveBeenLastCalledWith(expect.objectContaining({ now: "new@gmail.com" }));
    vi.mocked(restoreSignIn).mockResolvedValue(null);
    await syncNow();
    expect(asked).toHaveBeenLastCalledWith(null);
  } finally {
    stop();
  }
});
