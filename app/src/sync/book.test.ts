import { expect, test } from "vitest";
import { mergeBooks, type BookPlace } from "./book";

const book = (key: string, changedAt: number, position = "epubcfi(/6/4)"): BookPlace => ({
  key, title: key, position, read: [], changedAt,
});

test("the newer place wins, both ways", () => {
  const phone = book("a", 200, "epubcfi(/6/8)");
  expect(mergeBooks([book("a", 100)], [phone])).toEqual({ take: [phone], changed: false, file: [phone] });
  const pc = book("a", 300);
  expect(mergeBooks([pc], [phone])).toEqual({ take: [], changed: true, file: [pc] });
});

test("the same time on both changes nothing", () => {
  expect(mergeBooks([book("a", 100)], [book("a", 100, "epubcfi(/6/10)")]).changed).toBe(false);
});

test("a book only one device has stays in the file", () => {
  const { file, changed } = mergeBooks([book("mine", 0)], [book("theirs", 100)]);
  expect(file.map((b) => b.key).sort()).toEqual(["mine", "theirs"]);
  expect(changed).toBe(true);
});

test("Mix them keeps the further place and the ticks from both, whichever is newer", () => {
  const far = { ...book("a", 100, "epubcfi(/6/20!/4/2)"), read: [0, 1, 2] };
  const near = { ...book("a", 200, "epubcfi(/6/8!/4/6)"), read: [0, 5] };
  const both = { ...far, read: [0, 1, 2, 5], changedAt: 201 };
  expect(mergeBooks([far], [near], true)).toEqual({ take: [both], changed: true, file: [both] });
  expect(mergeBooks([near], [far], true)).toEqual({ take: [both], changed: true, file: [both] });
  // the other account's phone still has the near place, and takes this one on a normal sync
  expect(mergeBooks([near], [both]).take).toEqual([both]);
});

test("Mix them with a book you never opened here takes the other place", () => {
  const unopened = { ...book("a", 0), position: null };
  const read = book("a", 100);
  expect(mergeBooks([unopened], [read], true).file).toMatchObject([{ position: read.position }]);
  expect(mergeBooks([read], [unopened], true).file).toMatchObject([{ position: read.position }]);
});
