// @ts-expect-error foliate-js is plain JavaScript, it has no types for this file
import { compare } from "../../foliate-js/epubcfi.js";

// One EPUB's place, the way it goes in the sync file.
// A book is matched by its key, that's the same on every device that has the file
export type BookPlace = {
  key: string;
  title: string;
  position: string | null; // where you are, as a CFI
  read: number[]; // ticked chapters, the same list the books table keeps
  changedAt: number;
  device?: string;
};

// Is a further along in the book than b? A book you never opened has no place yet
function further(a: BookPlace, b: BookPlace) {
  if (!a.position) return false;
  if (!b.position) return true;
  return compare(a.position, b.position) > 0;
}

// Newest wins, no Go or Stay question.
// Books only get a new time when you turn the page yourself (see the Reader), so the newest one really is the last place you read.
// Books this device doesn't have stay in the file, so your other device doesn't lose them.
// mixing = the first sync after Mix them. Both places are yours but from two accounts, so newest could throw away the further one.
// Then the further place wins and the ticks from both are kept
export function mergeBooks(mine: BookPlace[], theirs: BookPlace[], mixing = false) {
  const file = new Map(theirs.map((book) => [book.key, book]));
  const take: BookPlace[] = [];
  let changed = false;
  for (const book of mine) {
    const other = file.get(book.key);
    if (mixing && other && other.changedAt !== book.changedAt) {
      const both = {
        ...(further(book, other) ? book : other),
        read: [...new Set([...book.read, ...other.read])].sort((a, b) => a - b),
        changedAt: Math.max(book.changedAt, other.changedAt) + 1, // newer than both, so every device takes it
      };
      take.push(both);
      file.set(book.key, both);
      changed = true;
      continue;
    }
    if (other && other.changedAt > book.changedAt) take.push(other);
    else if (other?.changedAt !== book.changedAt) {
      file.set(book.key, book);
      changed = true;
    }
  }
  return { take, changed, file: [...file.values()] };
}
