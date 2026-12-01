import { beforeEach, expect, test, vi } from "vitest";
import { defaultSettings } from "../settings";
import { loadSyncFile, saveSyncFile } from "./drive";
import { restoreSignIn } from "./google";
import { syncNow, watchSyncStatus } from "./sync";

vi.mock("./drive", () => ({ loadSyncFile: vi.fn(), saveSyncFile: vi.fn() }));
vi.mock("./google", () => ({
  googleReady: true,
  restoreSignIn: vi.fn(),
  SignInError: class extends Error {},
}));
vi.mock("./device", () => ({ deviceName: async () => "PC" }));
vi.mock("../library/db", () => ({ listNovelPlaces: async () => [], listBookPlaces: async () => [] }));

const file = { savedAt: 1, device: "PC", settings: defaultSettings, novels: [] };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(restoreSignIn).mockResolvedValue({
    name: "Reader", email: "", accessToken: "", refreshToken: "", expiresAt: 0,
  });
  vi.mocked(loadSyncFile).mockResolvedValue(file);
});

test("a manual save during a background check waits and writes the requested settings", async () => {
  let release!: (value: typeof file) => void;
  vi.mocked(loadSyncFile).mockReturnValueOnce(new Promise<typeof file>((resolve) => { release = resolve; }));
  const background = syncNow();
  const settings = { ...defaultSettings, fontSize: 30 };
  const save = syncNow(settings);
  await vi.waitFor(() => expect(loadSyncFile).toHaveBeenCalledTimes(1));
  expect(saveSyncFile).not.toHaveBeenCalled();
  release(file);
  await Promise.all([background, save]);
  expect(saveSyncFile).toHaveBeenCalledTimes(1);
  expect(saveSyncFile).toHaveBeenCalledWith(expect.objectContaining({ settings }));
});

test("a signed-out manual save reports failure while background checks stay quiet", async () => {
  vi.mocked(restoreSignIn).mockResolvedValue(null);
  await syncNow();
  await expect(syncNow(defaultSettings)).rejects.toThrow("Sign in");
  expect(saveSyncFile).not.toHaveBeenCalled();
});

test("a queued Save still uploads when the background read fails", async () => {
  vi.mocked(loadSyncFile).mockRejectedValueOnce(new Error("temporary failure"));
  const background = syncNow();
  const save = syncNow(defaultSettings);
  await expect(background).rejects.toThrow("temporary failure");
  await expect(save).resolves.toEqual([]);
  expect(saveSyncFile).toHaveBeenCalledOnce();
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
