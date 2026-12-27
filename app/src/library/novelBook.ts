import { invoke } from "@tauri-apps/api/core";
import { type NovelRow } from "./novelsDb";
import { type ChapterRow } from "./chaptersDb";
import { getDb } from "./db";
import { escapeHtml } from "../sources/html";
import { sources } from "../sources";
import type { Source } from "../sources/types";
import type { FoliateBook, FoliateSection } from "../foliate";
import { findParagraph } from "./position";
import { cleanChapter } from "./clean";
import { chapterCache } from "./chapterCache";


export type Volume = {
  label: string;
  chapters: ChapterRow[];
};

// "Volume 3 - Chapter 12" → "Volume 3". No volume in the title → null.
function volumeFromTitle(name: string) {
  const match = name.match(/\b(?:volume|vol\.?)\s*(\d+)/i);
  return match ? `Volume ${match[1]}` : null;
}

// Chapter 312 with blocks of 250 → "Chapters 251–500"
function blockLabel(number: number, size: number) {
  const start = Math.floor((number - 1) / size) * size + 1;
  return `Chapters ${start}–${start + size - 1}`;
}

// Group chapters into volumes: from the site, else from the chapter
// titles, else in blocks of 250.
export function groupVolumes(chapters: ChapterRow[], blockSize = 250): Volume[] {
  const volumes: Volume[] = [];
  for (const chapter of chapters) {
    const label =
      chapter.volume ?? volumeFromTitle(chapter.name) ?? blockLabel(chapter.number, blockSize);
    const last = volumes[volumes.length - 1];
    if (last && last.label === label) last.chapters.push(chapter);
    else volumes.push({ label, chapters: [chapter] });
  }
  return volumes;
}

export function chapterHref(number: number) {
  return `chapter-${number}`;
}

// One chapter as a small web page that foliate can show.
function chapterPage(title: string, body: string) {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body>
<h2>${escapeHtml(title)}</h2>
${body}
</body>
</html>`;
}

// A downloaded chapter comes from chapters.db. Any other chapter comes
// straight from the site, like LNReader, without being saved.
// null means it isn't downloaded and its site isn't on this device.
async function chapterBody(chapter: ChapterRow, source?: Source) {
  const saved = await invoke<string | null>("load_chapter_text", { chapterId: chapter.id });
  if (saved !== null) return saved;
  return source ? source.parseChapter(chapter.path) : null;
}

function errorBody(err: unknown) {
  return `<p>Couldn't load this chapter: ${escapeHtml(String(err))}</p>
<p>Check your internet, or download it to read it offline.</p>`;
}

export type NovelBook = FoliateBook & {
  novelId: number;
  key: string; // "source path", what your fixes point at
  chapters: ChapterRow[];
  places: string[];
  failed: Set<number>; // chapters showing an error instead of their text, so going past one doesn't tick it
};

// Your own hidden lines and swaps aren't baked in here: the Reader puts them on the page after it loads,
// so changing one shows right away without reopening the book.
export async function makeNovelBook(novelId: number): Promise<NovelBook | null> {
  const db = await getDb();
  const novels = await db.select<NovelRow[]>("SELECT * FROM novels WHERE id = $1", [novelId]);
  const chapters = await db.select<ChapterRow[]>(
    "SELECT * FROM chapters WHERE novel_id = $1 ORDER BY number",
    [novelId],
  );
  if (novels.length === 0 || chapters.length === 0) return null;
  const source = sources.find((s) => s.id === novels[0].source);

  const failed = new Set<number>();
  const openChapter = chapterCache((index) => chapterBody(chapters[index], source), chapters.length);
  const sections: FoliateSection[] = chapters.map((chapter, index) => {
    let url = "";
    return {
      id: chapterHref(chapter.number),
      size: 20000,
      linear: "yes",
      async load() {
        // foliate hides errors and shows nothing, so a chapter that fails gets a page that says so
        let body: string;
        try {
          const text = await openChapter(index);
          if (text === null) failed.add(index);
          else failed.delete(index);
          body = text ?? "<p>This chapter isn't downloaded.</p>";
        } catch (err) {
          failed.add(index);
          body = errorBody(err);
        }
        const page = chapterPage(chapter.name, cleanChapter(body));
        url = URL.createObjectURL(new Blob([page], { type: "text/html" }));
        return url;
      },
      unload() {
        URL.revokeObjectURL(url);
      },
    };
  });

  const volumes = groupVolumes(chapters);
  const places = volumes.flatMap((volume) =>
    volume.chapters.map((chapter) =>
      volume.label.startsWith("Chapters ")
        ? `Chapter ${chapter.number}`
        : `${volume.label} · Chapter ${chapter.number}`,
    ),
  );

  const toc = volumes.map((volume) => ({
    label: volume.label,
    href: chapterHref(volume.chapters[0].number),
    subitems: volume.chapters.map((chapter) => ({
      label: chapter.name,
      href: chapterHref(chapter.number),
    })),
  }));

  return {
    novelId,
    key: `${novels[0].source} ${novels[0].path}`,
    chapters,
    places,
    failed,
    metadata: { title: novels[0].name },
    sections,
    toc,
    resolveHref(href) {
      const [id, fragment] = href.split("#");
      const index = sections.findIndex((section) => section.id === id);
      if (index < 0) return null;
      return { index, anchor: (doc: Document) => findParagraph(doc, fragment) ?? 0 };
    },
    splitTOCHref(href) {
      return href.split("#");
    },
    getTOCFragment(doc, fragment) {
      return findParagraph(doc, fragment);
    },
  };
}
