import { sources } from "../sources";
import type { ChapterItem } from "../sources/types";
import { getNovel, novelsForUpdate, moveIfFinished, saveNovelStatus, setBackFromHiatus } from "../db/novelsDb";
import { chapterPaths, saveChapterList } from "../db/chaptersDb";
import { cameOffHiatus, toStatus } from "./status";
import { toList } from "./lists";
import { queueChapters, sleep } from "./download";
import { refreshCover } from "./covers";

// The chapters on the site that Nyxa doesn't have yet, in the site's order.
// A chapter is known by its path, because names can change ("Chapter 12" → "Chapter 12: The Spire").
export function newChapters(known: string[], fetched: ChapterItem[]) {
  const have = new Set(known);
  return fetched.filter((chapter) => {
    if (have.has(chapter.path)) return false;
    have.add(chapter.path);
    return true;
  });
}

export type Check = { done: number; total: number; found: number; failed: number };

type Novel = Awaited<ReturnType<typeof novelsForUpdate>>[number];

let running = false;

// Asks each novel's site for its chapter list and saves the chapters Nyxa didn't have.
// One novel at a time per site, with a short pause between, so no site gets a burst of requests.
// The sites go at the same time, so one that's slow or down doesn't hold up the others.
// covers = also bring each cover up to date from the same page (the Library's Refresh), so it's one trip per novel, not two
export async function checkForUpdates(onProgress: (check: Check) => void, covers = false) {
  if (running) return; // already checking (React runs effects twice in development)
  running = true;
  try {
    const novels = await novelsForUpdate();
    const check: Check = { done: 0, total: novels.length, found: 0, failed: 0 };
    onProgress({ ...check });
    const sites = new Map<string, Novel[]>();
    for (const novel of novels) sites.set(novel.source, [...(sites.get(novel.source) ?? []), novel]);

    async function checkSite(novels: Novel[]) {
      for (const [i, novel] of novels.entries()) {
        try {
          const source = sources.find((s) => s.id === novel.source);
          if (!source) throw new Error(`no source called ${novel.source} on this device`);
          const site = await source.parseNovel(novel.path);
          // you can move a novel while this waits for the old site, and its whole list would go in twice
          if ((await getNovel(novel.id))?.source !== novel.source) throw new Error("it moved to another site");
          // a cover that won't download shouldn't count as a failed check, the chapters are what matter
          if (covers && site.cover) await refreshCover(`novel-${novel.id}`, site.cover).catch(console.error);
          const chapters = await chapterPaths(novel.id);
          const found = newChapters(chapters.map((c) => c.path), site.chapters ?? []);
          // New chapters go after the last one Nyxa has.
          const lastNumber = chapters[chapters.length - 1]?.number ?? 0;
          if (found.length) await saveChapterList(novel.id, found, lastNumber + 1, Date.now());
          check.found += found.length;
          // the site might say the series has finished since last time
          const status = toStatus(site.status);
          const before = toStatus(novel.status);
          // unknown would overwrite what we knew (like hiatus) and hide the change when the site comes back
          if (status !== "unknown" && status !== before) await saveNovelStatus(novel.id, status);
          // only when it changes, so a novel you moved back to Reading yourself stays there
          if ((status === "completed" || status === "hiatus") && status !== before) await moveIfFinished(novel.id);
          if (cameOffHiatus(before, status, toList(novel.list))) await setBackFromHiatus(novel.id, true);
          // auto_limit is the cap: a novel you haven't opened for months could have hundreds waiting.
          if (novel.auto_download && found.length > 0) await queueChapters(novel.id, novel.auto_limit, true);
        } catch (err) {
          console.error(`Couldn't check ${novel.name}:`, err);
          check.failed++;
        }
        check.done++;
        onProgress({ ...check });
        if (i + 1 < novels.length) await sleep(500);
      }
    }
    await Promise.all([...sites.values()].map(checkSite));
    return check;
  } finally {
    running = false;
  }
}
