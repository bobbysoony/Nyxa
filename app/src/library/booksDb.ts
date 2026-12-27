import { getDb } from "./db";
import type { BookPlace } from "../sync/book";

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
