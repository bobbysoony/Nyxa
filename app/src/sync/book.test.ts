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
