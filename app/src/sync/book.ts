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

// Newest wins, no Go or Stay question.
// Books only get a new time when you turn the page yourself (see the Reader), so the newest one really is the last place you read.
// Books this device doesn't have stay in the file, so your other device doesn't lose them
export function mergeBooks(mine: BookPlace[], theirs: BookPlace[]) {
  const file = new Map(theirs.map((book) => [book.key, book]));
  const take: BookPlace[] = [];
  let changed = false;
  for (const book of mine) {
    const other = file.get(book.key);
    if (other && other.changedAt > book.changedAt) take.push(other);
    else if (other?.changedAt !== book.changedAt) {
      file.set(book.key, book);
      changed = true;
    }
  }
  return { take, changed, file: [...file.values()] };
}
