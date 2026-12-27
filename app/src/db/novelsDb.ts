import type { SourceNovel } from "../sources/types";
import { toList, type List } from "../library/lists";
import { shouldComplete, shouldPause, toStatus, type Status } from "../library/status";
import { further, keyOf, type NovelPlace } from "../sync/places";
import { joinTicks, toRanges } from "../sync/ticks";
import { saveChapterList, takeTicks } from "./chaptersDb";
import { getDb } from "./db";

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

// Not the Dropped ones, you're done with those. On hold stays in, or Nyxa would never see a series come back from hiatus,
// and so does Completed, a site can still add chapters late
export async function novelsForUpdate() {
  const db = await getDb();
  return db.select<Pick<NovelRow, "id" | "name" | "source" | "path" | "status" | "list" | "auto_download" | "auto_limit">[]>(
    "SELECT id, name, source, path, status, list, auto_download, auto_limit FROM novels WHERE list != 'dropped' ORDER BY name",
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
