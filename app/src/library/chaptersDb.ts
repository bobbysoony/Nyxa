import type { ChapterItem } from "../sources/types";
import { getDb } from "./db";
import { moveIfFinished } from "./novelsDb";
import type { NovelPlace } from "../sync/places";
import { fromRanges } from "../sync/ticks";

export type ChapterRow = {
  id: number;
  novel_id: number;
  number: number;
  name: string;
  path: string;
  volume: string | null;
  downloaded: number;
  read: number;
};

// Saving 2,000 chapters one at a time would be 2,000 trips to Rust.
// Instead we send them in batches of 100 rows per INSERT.
// Numbers start at `first`. foundAt is when an update check found them.
export async function saveChapterList(
  novelId: number,
  chapters: ChapterItem[],
  first = 1,
  foundAt: number | null = null,
) {
  const db = await getDb();
  for (let start = 0; start < chapters.length; start += 100) {
    const batch = chapters.slice(start, start + 100);
    const values: (string | number | null)[] = [];
    const rows = batch.map((chapter, i) => {
      const n = values.length;
      values.push(novelId, first + start + i, chapter.name, chapter.path, foundAt);
      // A sync can move past chapters this device hasn't fetched yet. Initialise only the new rows.
      const read = foundAt === null ? "0" : `(SELECT COALESCE(last_chapter > $${n + 2}, 0) FROM novels WHERE id = $${n + 1})`;
      return `($${n + 1}, $${n + 2}, $${n + 3}, $${n + 4}, $${n + 5}, ${read})`;
    });

    await db.execute(
      `INSERT INTO chapters (novel_id, number, name, path, found_at, read)
       VALUES ${rows.join(", ")}
       ON CONFLICT (novel_id, number) DO UPDATE
       SET name = excluded.name, path = excluded.path`,
      values,
    );
  }
}

export async function chapterPaths(novelId: number) {
  const db = await getDb();
  return db.select<Pick<ChapterRow, "number" | "path">[]>(
    "SELECT number, path FROM chapters WHERE novel_id = $1 ORDER BY number",
    [novelId],
  );
}

// One line of the Updates screen: a chapter an update check found, with its novel's name.
export type UpdateRow = {
  novel_id: number;
  novel_name: string;
  number: number;
  name: string;
  read: number;
  downloaded: number;
};

export async function listUpdates() {
  const db = await getDb();
  return db.select<UpdateRow[]>(
    `SELECT chapters.novel_id, novels.name AS novel_name,
       chapters.number, chapters.name, chapters.read, chapters.downloaded
     FROM chapters JOIN novels ON novels.id = chapters.novel_id
     WHERE chapters.found_at IS NOT NULL AND chapters.cleared = 0
     ORDER BY chapters.found_at DESC, chapters.number DESC
     LIMIT 200`,
  );
}

// Clear button on Updates: only hides chapters from the list and the counts.
// found_at stays, so auto-download still treats them as new.
export async function clearUpdates() {
  const db = await getDb();
  await db.execute("UPDATE chapters SET cleared = 1 WHERE found_at IS NOT NULL AND cleared = 0");
}

// Only the columns in ChapterRow. A long novel has thousands of rows, so every extra column adds up
export async function getChapters(novelId: number) {
  const db = await getDb();
  return db.select<ChapterRow[]>(
    "SELECT id, novel_id, number, name, path, volume, downloaded, read FROM chapters WHERE novel_id = $1 ORDER BY number",
    [novelId],
  );
}

export async function setChapterRead(novelId: number, number: number, read: boolean) {
  const db = await getDb();
  // read != $1 only touches chapters that actually change, so rowsAffected tells us if any were newly read
  const result = await db.execute(
    "UPDATE chapters SET read = $1 WHERE novel_id = $2 AND number = $3 AND read != $1",
    [read ? 1 : 0, novelId, number],
  );
  if (result.rowsAffected > 0) await ticksChanged(novelId);
  if (read && result.rowsAffected > 0) await moveIfFinished(novelId);
}

// Ticking or unticking is a change your other device should get, so it gets a new time like moving does
async function ticksChanged(novelId: number) {
  const db = await getDb();
  await db.execute("UPDATE novels SET changed_at = $1 WHERE id = $2", [Date.now(), novelId]);
}

// Copies the read ticks that came with places from your other device. Keeps their time, like takeNovelPlace.
// Older sync files have no ticks, so for those every chapter before the place counts as read.
// moveIfFinished moves a novel you finished on the other device to Completed
export async function takeTicks(places: NovelPlace[]) {
  const db = await getDb();
  for (const place of places) {
    const rows = await db.select<{ id: number }[]>("SELECT id FROM novels WHERE source = $1 AND path = $2", [place.source, place.path]);
    const novelId = rows[0]?.id;
    if (novelId === undefined) continue;
    if (place.read === undefined) {
      // not markReadBefore: that gives the novel a new time, and this is the other device's change, not yours
      await db.execute("UPDATE chapters SET read = 1 WHERE novel_id = $1 AND number < $2", [novelId, place.chapter ?? 0]);
    } else {
      // one UPDATE: read = 1 inside any of the ranges, 0 everywhere else
      const ranges = fromRanges(place.read);
      const inside = ranges.map((_, i) => `number BETWEEN $${i * 2 + 2} AND $${i * 2 + 3}`).join(" OR ") || "0";
      await db.execute(`UPDATE chapters SET read = (${inside}) WHERE novel_id = $1`, [novelId, ...ranges.flat()]);
    }
    await moveIfFinished(novelId);
  }
}

export async function markReadBefore(novelId: number, number: number) {
  const db = await getDb();
  const result = await db.execute(
    "UPDATE chapters SET read = 1 WHERE novel_id = $1 AND number < $2 AND read = 0",
    [novelId, number],
  );
  if (result.rowsAffected > 0) {
    await ticksChanged(novelId);
    await moveIfFinished(novelId);
  }
}

// "Read up to chapter N" on the novel page: 1 to N read, everything after unread, so a wrong tick gets fixed too
export async function setReadUpTo(novelId: number, number: number) {
  const db = await getDb();
  // the read != part means rowsAffected only counts chapters that really changed
  const result = await db.execute(
    "UPDATE chapters SET read = (number <= $2) WHERE novel_id = $1 AND read != (number <= $2)",
    [novelId, number],
  );
  if (result.rowsAffected > 0) await ticksChanged(novelId);
  await moveIfFinished(novelId);
}

export async function setAllRead(novelId: number, read: boolean) {
  const db = await getDb();
  const result = await db.execute("UPDATE chapters SET read = $1 WHERE novel_id = $2 AND read != $1", [read ? 1 : 0, novelId]);
  if (result.rowsAffected > 0) await ticksChanged(novelId);
  if (read && result.rowsAffected > 0) await moveIfFinished(novelId);
}

// just the two numbers on the Updates and Notifications tabs, without loading every novel
export async function countBadges() {
  const db = await getDb();
  const rows = await db.select<{ fresh: number; notices: number }[]>(
    `SELECT
       (SELECT COUNT(*) FROM chapters WHERE read = 0 AND found_at IS NOT NULL AND cleared = 0) AS fresh,
       (SELECT COUNT(*) FROM novels WHERE back_from_hiatus = 1) AS notices`,
  );
  return rows[0];
}
