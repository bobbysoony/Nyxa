import Database from "@tauri-apps/plugin-sql";
import type { ChapterItem, SourceNovel } from "../sources/types";
import { toList, type List } from "./lists";
import { shouldComplete, shouldPause, toStatus, type Status } from "./status";
import { further, keyOf, type NovelPlace } from "../sync/places";
import { fromRanges, joinTicks, toRanges } from "../sync/ticks";
import type { BookPlace } from "../sync/book";

export type NovelRow = {
  id: number;
  source: string;
  path: string;
  name: string;
  author: string | null;
  summary: string | null;
  last_chapter: number | null;
  last_paragraph: number;
  auto_download: number;
  auto_limit: number;
  opened_at: number | null;
  list: string;
  status: string;
  back_from_hiatus: number; // 1 = waiting in Notifications for you to pick a list
  changed_at: number; // when the place or list last changed, so the sync file can tell which device is newer
};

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

let opening: Promise<Database> | undefined;

// Open nyxa.db once, then keep using the same connection.
export function getDb() {
  opening ??= Database.load("sqlite:nyxa.db").catch((error) => {
    opening = undefined;
    throw error;
  });
  return opening;
}

export async function saveNovel(source: string, novel: SourceNovel) {
  const db = await getDb();
  await db.execute(
    `INSERT INTO novels (source, path, name, author, summary, status)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (source, path) DO UPDATE
     SET name = excluded.name, author = excluded.author, summary = excluded.summary, status = excluded.status`,
    [source, novel.path, novel.name, novel.author ?? null, novel.summary ?? null, toStatus(novel.status)],
  );

  const rows = await db.select<{ id: number }[]>(
    "SELECT id FROM novels WHERE source = $1 AND path = $2",
    [source, novel.path],
  );
  const novelId = rows[0].id;
  await saveChapterList(novelId, novel.chapters ?? []);
  return novelId;
}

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

// Not the Dropped ones, you're done with those. On hold stays in, or Nyxa would never see a series come back from hiatus,
// and so does Completed, a site can still add chapters late
export async function novelsForUpdate() {
  const db = await getDb();
  return db.select<Pick<NovelRow, "id" | "name" | "source" | "path" | "status" | "list" | "auto_download" | "auto_limit">[]>(
    "SELECT id, name, source, path, status, list, auto_download, auto_limit FROM novels WHERE list != 'dropped' ORDER BY name",
  );
}

export async function chapterPaths(novelId: number) {
  const db = await getDb();
  return db.select<Pick<ChapterRow, "number" | "path">[]>(
    "SELECT number, path FROM chapters WHERE novel_id = $1 ORDER BY number",
    [novelId],
  );
}

export type LibraryRow = NovelRow & { total: number; unread: number; fresh: number };

export async function listNovels() {
  const db = await getDb();
  return db.select<LibraryRow[]>(
    `SELECT novels.*,
       (SELECT COUNT(*) FROM chapters
        WHERE chapters.novel_id = novels.id) AS total,
       (SELECT COUNT(*) FROM chapters
        WHERE chapters.novel_id = novels.id AND chapters.read = 0) AS unread,
       (SELECT COUNT(*) FROM chapters
        WHERE chapters.novel_id = novels.id AND chapters.read = 0
          AND chapters.found_at IS NOT NULL AND chapters.cleared = 0) AS fresh
     FROM novels
     ORDER BY name`,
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

export async function getChapters(novelId: number) {
  const db = await getDb();
  return db.select<ChapterRow[]>(
    "SELECT * FROM chapters WHERE novel_id = $1 ORDER BY number",
    [novelId],
  );
}

export async function getNovel(novelId: number) {
  const db = await getDb();
  const rows = await db.select<NovelRow[]>("SELECT * FROM novels WHERE id = $1", [novelId]);
  return rows[0] ?? null;
}

export async function saveAutoDownload(novelId: number, on: boolean, limit: number) {
  const db = await getDb();
  await db.execute("UPDATE novels SET auto_download = $1, auto_limit = $2 WHERE id = $3", [
    on ? 1 : 0,
    limit,
    novelId,
  ]);
}

export async function saveNovelPosition(novelId: number, chapter: number, paragraph: number) {
  const db = await getDb();
  await db.execute(
    // Only when you really moved. Just opening a novel shouldn't count as newer than reading it on your phone
    `UPDATE novels SET last_chapter = $1, last_paragraph = $2, changed_at = $4
     WHERE id = $3 AND (last_chapter IS NOT $1 OR last_paragraph != $2)`,
    [chapter, paragraph, novelId, Date.now()],
  );
}

export async function markNovelOpened(novelId: number) {
  const db = await getDb();
  await db.execute("UPDATE novels SET opened_at = $1 WHERE id = $2", [Date.now(), novelId]);
}

// moves a novel to another list, like from Reading to On hold
export async function saveNovelList(novelId: number, list: List) {
  const db = await getDb();
  await db.execute("UPDATE novels SET list = $1, changed_at = $3 WHERE id = $2", [list, novelId, Date.now()]);
}

// Every novel's place, list and read ticks, ready for the sync file
export async function listNovelPlaces() {
  const db = await getDb();
  const rows = await db.select<(NovelPlace & { readList: string | null })[]>(
    `SELECT n.source, n.path, n.name, n.last_chapter AS chapter, n.last_paragraph AS paragraph, n.list,
            n.changed_at AS changedAt, c.name AS chapterName,
            (SELECT GROUP_CONCAT(number) FROM chapters WHERE novel_id = n.id AND read = 1) AS readList
     FROM novels n
     LEFT JOIN chapters c ON c.novel_id = n.id AND c.number = n.last_chapter`,
  );
  // GROUP_CONCAT gives "1,2,3,5", toRanges turns that into "1-3,5"
  return rows.map(({ readList, ...place }) => ({ ...place, read: toRanges(readList ? readList.split(",").map(Number) : []) }));
}

// Copies a newer place from your other device. It keeps that device's time, so the two agree on which is newest
export async function takeNovelPlace(place: NovelPlace) {
  const db = await getDb();
  await db.execute(
    `UPDATE novels SET last_chapter = $1, last_paragraph = $2, list = $3, changed_at = $4
     WHERE source = $5 AND path = $6`,
    [place.chapter, place.paragraph, place.list, place.changedAt, place.source, place.path],
  );
}

// Points a novel at another site. It keeps its row, and chapters are matched by number, so downloads stay where they are.
// If you already added it from that site, the two become one: the further place, and the ticks from both
export async function moveNovel(novelId: number, source: string, novel: SourceNovel) {
  const db = await getDb();
  const from = await getNovel(novelId);
  const chapters = novel.chapters ?? [];
  if (!from || chapters.length === 0) throw new Error("nothing to move");

  const places = await listNovelPlaces();
  const old = places.find((place) => keyOf(place) === keyOf(from))!;
  const copy = places.find((place) => keyOf(place) === keyOf({ source, path: novel.path }));
  const best = copy && further(copy, old) ? copy : old;

  await saveChapterList(novelId, chapters);
  // chapters this site doesn't have would never load, but one you downloaded still opens
  await db.execute("DELETE FROM chapters WHERE novel_id = $1 AND number > $2 AND downloaded = 0", [novelId, chapters.length]);
  if (copy) {
    const [there] = await db.select<{ id: number }[]>("SELECT id FROM novels WHERE source = $1 AND path = $2", [source, novel.path]);
    // The ones only that copy has downloaded come along as they are, their saved text goes by the chapter's id
    await db.execute(
      `DELETE FROM chapters WHERE novel_id = $1 AND downloaded = 0
       AND number IN (SELECT number FROM chapters WHERE novel_id = $2 AND downloaded = 1)`,
      [novelId, there.id],
    );
    await db.execute(
      `UPDATE chapters SET novel_id = $1 WHERE novel_id = $2 AND downloaded = 1
       AND number NOT IN (SELECT number FROM chapters WHERE novel_id = $1)`,
      [novelId, there.id],
    );
    // the chapters first, they point at the novel
    await db.execute("DELETE FROM chapters WHERE novel_id = $1", [there.id]);
    await db.execute("DELETE FROM novels WHERE id = $1", [there.id]);
  }
  await db.execute("UPDATE novels SET source = $1, path = $2 WHERE id = $3", [source, novel.path, novelId]);

  // a new time, so your other devices take this place
  const place = { ...best, source, path: novel.path, read: copy ? joinTicks(old.read, copy.read) : old.read, changedAt: Date.now() };
  await takeNovelPlace(place);
  await takeTicks([place]);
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

// saves what the site says right now, the update check calls this
export async function saveNovelStatus(novelId: number, status: Status) {
  const db = await getDb();
  await db.execute("UPDATE novels SET status = $1 WHERE id = $2", [status, novelId]);
}

// moves a caught-up novel to Completed (series finished) or On hold (series on hiatus)
// only runs right after a chapter gets marked read, or when a series turns finished or goes on hiatus
// so if you move a finished novel back to Reading yourself, rereading old chapters won't throw it back
export async function moveIfFinished(novelId: number) {
  const db = await getDb();
  const rows = await db.select<{ list: string; status: string; total: number; unread: number }[]>(
    `SELECT list, status,
       (SELECT COUNT(*) FROM chapters WHERE chapters.novel_id = novels.id) AS total,
       (SELECT COUNT(*) FROM chapters WHERE chapters.novel_id = novels.id AND chapters.read = 0) AS unread
     FROM novels WHERE id = $1`,
    [novelId],
  );
  const row = rows[0];
  if (!row) return;
  const list = toList(row.list);
  const status = toStatus(row.status);
  if (shouldComplete(list, status, row.unread, row.total)) await saveNovelList(novelId, "completed");
  else if (shouldPause(list, status, row.unread, row.total)) await saveNovelList(novelId, "paused");
}

// the update check sets it, picking a list in Notifications clears it
export async function setBackFromHiatus(novelId: number, on: boolean) {
  const db = await getDb();
  await db.execute("UPDATE novels SET back_from_hiatus = $1 WHERE id = $2", [on ? 1 : 0, novelId]);
}

export type BookRow = {
  id: number;
  key: string;
  file: string;
  title: string;
  position: string | null;
  read: string;
  chapters: number;
  opened_at: number | null;
  changed_at: number;
};

export async function getBook(id: number) {
  const db = await getDb();
  const rows = await db.select<BookRow[]>("SELECT * FROM books WHERE id = $1", [id]);
  return rows[0] ?? null;
}

export async function getBookByKey(key: string) {
  const db = await getDb();
  const rows = await db.select<BookRow[]>("SELECT * FROM books WHERE key = $1", [key]);
  return rows[0] ?? null;
}

// A new book gets a new row; a book that's already there keeps its row
// (and its place and ticks), with the file and title brought up to date.
export async function saveBook(key: string, file: string, title: string) {
  const db = await getDb();
  await db.execute(
    `INSERT INTO books (key, file, title) VALUES ($1, $2, $3)
     ON CONFLICT (key) DO UPDATE SET file = excluded.file, title = excluded.title`,
    [key, file, title],
  );
  const rows = await db.select<{ id: number }[]>("SELECT id FROM books WHERE key = $1", [key]);
  return rows[0].id;
}

// moved = you turned the page yourself. Only that gives the book a new time for sync.
// Opening it or jumping to a synced place lands on a slightly different spot on each screen,
// and that mustn't look like you read on, or two devices would keep sending it back and forth
export async function saveBookPosition(id: number, position: string, moved: boolean) {
  const db = await getDb();
  await db.execute(
    "UPDATE books SET position = $1, changed_at = CASE WHEN $3 THEN $4 ELSE changed_at END WHERE id = $2",
    [position, id, moved ? 1 : 0, Date.now()],
  );
}

export async function markBookOpened(id: number) {
  const db = await getDb();
  await db.execute("UPDATE books SET opened_at = $1 WHERE id = $2", [Date.now(), id]);
}

export async function listBooks() {
  const db = await getDb();
  return db.select<BookRow[]>("SELECT * FROM books ORDER BY title");
}

export async function saveBookChapters(id: number, chapters: number) {
  const db = await getDb();
  await db.execute("UPDATE books SET chapters = $1 WHERE id = $2", [chapters, id]);
}

// Ticks are a change too, so they get a new time.
// The read != part skips it when nothing changed, like when a book opens with the ticks it already had
export async function saveBookRead(id: number, read: number[]) {
  const db = await getDb();
  await db.execute("UPDATE books SET read = $1, changed_at = $3 WHERE id = $2 AND read != $1", [
    JSON.stringify(read),
    id,
    Date.now(),
  ]);
}

// Every book's place and ticks, ready for the sync file
export async function listBookPlaces(): Promise<BookPlace[]> {
  const db = await getDb();
  const rows = await db.select<BookRow[]>("SELECT * FROM books");
  return rows.map((row) => ({
    key: row.key,
    title: row.title,
    position: row.position,
    read: JSON.parse(row.read),
    changedAt: row.changed_at,
  }));
}

// Copies a newer place from your other device, keeping its time like takeNovelPlace.
// A book this device doesn't have just changes nothing
export async function takeBookPlace(book: BookPlace) {
  const db = await getDb();
  await db.execute("UPDATE books SET position = $1, read = $2, changed_at = $3 WHERE key = $4", [
    book.position,
    JSON.stringify(book.read),
    book.changedAt,
    book.key,
  ]);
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
