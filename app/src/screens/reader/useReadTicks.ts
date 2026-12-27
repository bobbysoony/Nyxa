import { useEffect, useRef, useState, type RefObject } from "react";
import { markReadBefore, setChapterRead } from "../../library/chaptersDb";
import { saveBookRead } from "../../library/booksDb";
import { finishedChapters } from "../../library/finished";
import type { NovelBook } from "../../library/novelBook";

// Which chapters of the open novel or EPUB are ticked as read.
// A novel's ticks are chapter numbers, an EPUB's are places in its contents list
export function useReadTicks(novelRef: RefObject<NovelBook | null>, bookIdRef: RefObject<number | null>) {
  const lastIndexRef = useRef<number | null>(null); // the chapter you were in before this one
  const [readChapters, setReadChapters] = useState<Set<number> | null>(null);

  // Novels save each tick as it happens (markRead); an EPUB saves its whole list.
  useEffect(() => {
    if (!bookIdRef.current || !readChapters) return;
    saveBookRead(bookIdRef.current, [...readChapters]);
  }, [readChapters]);

  // for a novel or book you just opened
  function startTicks(read: number[]) {
    lastIndexRef.current = null;
    setReadChapters(new Set(read));
  }

  function markRead(number: number, read: boolean) {
    const novel = novelRef.current;
    if (novel) setChapterRead(novel.novelId, number, read);
    setReadChapters((old) => {
      const updated = new Set(old);
      if (read) updated.add(number);
      else updated.delete(number);
      return updated;
    });
  }

  // You're in this chapter now. If you came from the one before it, or scrolled past a few, you finished those
  function reachedChapter(index: number, scrolled: boolean) {
    const finished = finishedChapters(lastIndexRef.current, index, scrolled);
    lastIndexRef.current = index;
    const novel = novelRef.current;
    for (const chapter of finished) {
      if (!novel) markRead(chapter, true);
      // a chapter that only showed an error wasn't read
      else if (!novel.failed.has(chapter)) markRead(novel.chapters[chapter].number, true);
    }
  }

  function readUpToHere() {
    const index = lastIndexRef.current;
    if (index === null) return;
    const novel = novelRef.current;
    if (!novel) {
      setReadChapters((old) => new Set([...(old ?? []), ...Array(index).keys()]));
      return;
    }
    const current = novel.chapters[index].number;
    markReadBefore(novel.novelId, current);
    setReadChapters((old) => {
      const updated = new Set(old);
      for (const chapter of novel.chapters) {
        if (chapter.number < current) updated.add(chapter.number);
      }
      return updated;
    });
  }

  return { readChapters, setReadChapters, startTicks, markRead, reachedChapter, readUpToHere };
}
