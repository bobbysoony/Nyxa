import { expect, test } from "vitest";
import { paragraphOnly, positionHref } from "./position";

test("an EPUB place can lose its letters and keep its paragraph", () => {
  expect(paragraphOnly("epubcfi(/6/8!/4/2,/6/1:120,/8/1:35)")).toBe("epubcfi(/6/8!/4/2,/6/1,/8/1)");
});

test("position is correctly converted to href", () => {
  expect(positionHref(1, 0)).toBe("chapter-1#p0");
  expect(positionHref(1, 1)).toBe("chapter-1#p1");
  expect(positionHref(1, 2)).toBe("chapter-1#p2");
});
