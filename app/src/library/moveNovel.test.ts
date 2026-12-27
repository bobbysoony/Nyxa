import { expect, test, vi } from "vitest";
// @ts-expect-error Node has this built in, the project just doesn't have Node's types
import { DatabaseSync } from "node:sqlite";
import { moveNovel, saveNovel } from "./novelsDb";

// A real SQLite in memory instead of Tauri's, made with Nyxa's own migrations
const sqlite = new DatabaseSync(":memory:");
const migrations = import.meta.glob<string>("../../src-tauri/migrations/*.sql", { query: "?raw", import: "default", eager: true });
for (const file of Object.keys(migrations).sort()) sqlite.exec(migrations[file]);

const named = (values: unknown[] = []) => Object.fromEntries(values.map((value, i) => [`$${i + 1}`, value]));
vi.mock("@tauri-apps/plugin-sql", () => ({
  default: {
    load: async () => ({
      select: async (sql: string, values?: unknown[]) => sqlite.prepare(sql).all(named(values)),
      execute: async (sql: string, values?: unknown[]) => ({ rowsAffected: Number(sqlite.prepare(sql).run(named(values)).changes) }),
    }),
  },
}));

const novel = (path: string) => ({
  name: "A",
  path,
  chapters: [1, 2, 3, 4].map((n) => ({ name: `Chapter ${n}`, path: `${path}/${n}` })),
});
const downloads = () => sqlite.prepare("SELECT id, number FROM chapters WHERE downloaded = 1 ORDER BY number").all().map((row: object) => ({ ...row }));

test("moving onto a copy keeps the downloads from both, with the ids their text is saved under", async () => {
  const old = await saveNovel("old", novel("a"));
  const copy = await saveNovel("new", novel("b"));
  const download = sqlite.prepare("UPDATE chapters SET downloaded = 1 WHERE novel_id = ? AND number = ?");
  for (const number of [1, 2]) download.run(old, number);
  download.run(copy, 4);
  const before = downloads();

  await moveNovel(old, "new", novel("b"));

  expect(downloads()).toEqual(before);
  const chapters = sqlite.prepare("SELECT novel_id, path FROM chapters ORDER BY number").all().map((row: object) => ({ ...row }));
  expect(chapters).toEqual([1, 2, 3, 4].map((n) => ({ novel_id: old, path: `b/${n}` })));
});
