import { beforeEach, expect, test, vi } from "vitest";
import { defaultSettings } from "../settings";
import { loadSyncFile, saveSyncFile, type SyncFile } from "./drive";
import { restoreSignIn } from "./google";
import { setSyncOn, syncNow, watchSyncStatus } from "./sync";

vi.mock("./drive", () => ({ loadSyncFile: vi.fn(), saveSyncFile: vi.fn() }));
vi.mock("./google", () => ({
  googleReady: true,
  restoreSignIn: vi.fn(),
  SignInError: class extends Error {},
}));
vi.mock("./device", () => ({ deviceName: async () => "PC" }));
vi.mock("../library/db", () => ({ listNovelPlaces: async () => [], listBookPlaces: async () => [] }));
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
