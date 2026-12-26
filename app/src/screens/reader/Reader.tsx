import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { load } from "@tauri-apps/plugin-store";
import { syncNow, watchSync } from "../../sync/sync";
import "../../../foliate-js/view.js";
import SettingsPanel from "./SettingsPanel";
import { makeBookCSS, Settings } from "../../settings";
import { getTitle } from "../../library/getTitle";
import { tapAction } from "./taps";
import type { FoliateBook, FoliateView, RelocateDetail } from "../../foliate";
import { makeNovelBook, type NovelBook } from "../../library/novelBook";
import Contents from "./Contents.tsx";
import {
  getBook,
  getChapters,
  getNovel,
  markReadBefore,
  saveBookPosition,
  saveBookRead,
  saveNovelPosition,
  setChapterRead,
  markBookOpened,
  markNovelOpened,
} from "../../library/db";
import { loadBook, tocHrefs } from "../../library/books";
import { chapterFromHref, paragraphAt, paragraphOnly, positionHref } from "../../library/position";
import { finishedChapter } from "../../library/finished";
import { timeLeft, wordsLeft } from "../../library/timeleft";
import { applySwaps, curlyPage, hideMyFilters, tidy } from "../../library/clean";
import { chapterName, hasTitleAlready } from "../../library/chapterName";
import FixBar from "./FixBar";
import Confirm from "../../components/Confirm";
import Icon from "../../components/Icon";
import Placeholder from "./Placeholder";
import "./Reader.css";

type ReaderProps = {
  settings: Settings;
  onSettingsChange: (settings: Settings) => void;
  novelId: number | null;
  bookId: number | null;
  onShowNovel: (novelId: number) => void;
};

function Reader({ settings, onSettingsChange, novelId, bookId, onShowNovel }: ReaderProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<FoliateView | null>(null);
  const bookIdRef = useRef<number | null>(null);
  const novelRef = useRef<NovelBook | null>(null);
  const fixKeyRef = useRef<string | null>(null); // what your fixes point at: the novel's key, or the EPUB's
  const lastIndexRef = useRef<number | null>(null);
  const tocHrefsRef = useRef<string[]>([]);
  const startedRef = useRef(false);
  const syncTimerRef = useRef(0);
  const [title, setTitle] = useState("");
  const [chapter, setChapter] = useState("");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [welcome, setWelcome] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [barsHidden, setBarsHidden] = useState(false);
  const [showContents, setShowContents] = useState(false);
  const [downloaded, setDownloaded] = useState<number | null>(null);
  const [readChapters, setReadChapters] = useState<Set<number> | null>(null);
  const [words, setWords] = useState(0);
  const [picked, setPicked] = useState("");
  const [hiding, setHiding] = useState<{ everywhere: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  // the book's click listener is made once when a chapter loads, so reading barsHidden there would be stuck on the old value
  // the ref always has the newest one
  const barsHiddenRef = useRef(barsHidden);

  useEffect(() => {
    barsHiddenRef.current = barsHidden;
  }, [barsHidden]);

  function handleKey(e: KeyboardEvent) {
    // while you type, the arrows move around the box instead of turning the page
    // closest and not instanceof, because keys also come from inside the book's iframe
    const typing = (e.target as Element | null)?.closest?.("input, textarea, select");
    if (e.key === "ArrowRight" && !typing) viewRef.current?.goRight();
    if (e.key === "ArrowLeft" && !typing) viewRef.current?.goLeft();
    if (e.key === "Escape") {
      setShowSettings(false);
      setBarsHidden(true);
    }
  }

  function tapAt(x: number) {
    const page = containerRef.current?.getBoundingClientRect();
    if (!page || !viewRef.current) return;
    const action = tapAction(x - page.left, page.width, !barsHiddenRef.current);

    if (action === "left") viewRef.current.goLeft();
    else if (action === "right") viewRef.current.goRight();
    else setBarsHidden(action === "hide bars"); // A tap in the middle shows them. While they're showing, any tap hides them
  }

  function handleBookClick(e: MouseEvent, doc: Document) {
    const target = e.target as Element;
    if (target.closest("a")) return;
    if (!doc.getSelection()?.isCollapsed) return;

    const frame = doc.defaultView?.frameElement;
    tapAt((frame?.getBoundingClientRect().left ?? 0) + e.clientX);
  }

  useEffect(() => {
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    start();
  }, []);

  // Stop layout observers while their chapter frames are still attached.
  useLayoutEffect(() => () => {
    viewRef.current?.close();
    viewRef.current = null;
  }, []);

  // A sync brought in a newer place for the novel that's open (you read on, on another device), so go there,
  // and redraw the contents list's ticks, which came with it (takeTicks has already saved them by now).
  // Same for an open EPUB, its place and ticks come in books
  useEffect(
    () =>
      watchSync(async ({ take, books }) => {
        const openBookId = bookIdRef.current;
        if (openBookId && books.length) {
          const row = await getBook(openBookId);
          const book = books.find((b) => b.key === row?.key);
          // the same check as below, you may have opened something else while that loaded
          if (!book || bookIdRef.current !== openBookId) return;
          if (book.position) viewRef.current?.goTo(book.position);
          setReadChapters(new Set(book.read));
          return;
        }
        const open = novelRef.current;
        if (!open || !take.length) return;
        const novel = await getNovel(open.novelId);
        const place = take.find((p) => p.source === novel?.source && p.path === novel?.path);
        if (!place) return;
        if (place.chapter != null) viewRef.current?.goTo(positionHref(place.chapter, place.paragraph));
        const chapters = await getChapters(open.novelId);
        // you may have opened another novel while that loaded, so only show them if this one is still open
        if (novelRef.current === open) setReadChapters(new Set(chapters.filter((c) => c.read).map((c) => c.number)));
      }),
    [],
  );

  function start() {
    const opening = novelId ? openNovel(novelId) : bookId ? openEpub(bookId) : reopenLastBook();
    // If opening breaks, say so on the page, or the grey lines would wait there forever
    opening.catch((err) => {
      setError("Couldn't open this book");
      console.error(err);
    });
  }

  // The load listener below is made once per book, so it reads the settings from here to get the newest ones.
  const settingsRef = useRef(settings);

  useEffect(() => {
    settingsRef.current = settings;
    applySettings();
  }, [settings]);

  // Your swaps and hidden lines, right on the page: no reload, so a change shows instantly.
  // Only the whole library ones plus this novel's or book's own, another one's stay out.
  function applyMyFixes(doc: Document) {
    const key = fixKeyRef.current;
    if (key === null) return;
    const fixes = settingsRef.current;
    applySwaps(doc, fixes.swaps.filter((swap) => swap.novel === undefined || swap.novel === key));
    hideMyFilters(doc, [...fixes.filters, ...fixes.novelFilters.filter((f) => f.novel === key).map((f) => f.find)]);
  }

  function applySettings() {
    const view = viewRef.current;
    if (!view?.renderer) return;
    // Before setStyles: it re-lays out the page around the paragraph you're on, hidden ones included.
    for (const { doc } of view.renderer.getContents()) applyMyFixes(doc);
    const settings = settingsRef.current;
    view.renderer.setStyles?.(makeBookCSS(settings));
    view.renderer.setAttribute("gap", `${settings.margin}%`);
    view.renderer.setAttribute("flow", settings.readingMode);
  }

  async function openEpub(id: number) {
    const loaded = await loadBook(id);
    if (!loaded) {
      setError("This book's file is missing. Add it again from the Library.");
      return null;
    }

    bookIdRef.current = id;
    novelRef.current = null;
    fixKeyRef.current = loaded.row.key;
    lastIndexRef.current = null;
    setReadChapters(new Set(JSON.parse(loaded.row.read)));
    const store = await load("nyxa.json");
    await store.set("lastNovel", null);
    await store.set("lastBookId", id);
    await markBookOpened(id);
    await openBook(loaded.book, loaded.row.position ?? undefined);
    // sync now instead of within the minute, so if you read on elsewhere it jumps there before you turn a page here.
    // After openBook, so the book is on screen for the jump
    syncNow().catch(console.error);
    return loaded.row.title;
  }

  async function reopenLastBook() {
    try {
      const store = await load("nyxa.json");
      const lastNovel = await store.get<number | null>("lastNovel");
      const lastBookId = await store.get<number>("lastBookId");
      if (!lastNovel && !lastBookId) {
        setError("Nothing open yet. Pick a book or a novel in the Library.");
        return;
      }
      // the last thing you read, a web novel or an EPUB, both get the welcome
      const title = lastNovel ? await openNovel(lastNovel) : lastBookId ? await openEpub(lastBookId) : null;
      if (!title) return;

      setWelcome(`Welcome back to ${title}!`);
      setTimeout(() => setWelcome(""), 3000);
    } catch (err) {
      setError("Failed to reopen last book");
      console.error(err);
    }
  }

  async function openNovel(id: number) {
    bookIdRef.current = null;
    const book = await makeNovelBook(id);
    if (!book) {
      setError("This novel has no chapters yet");
      return;
    }

    const store = await load("nyxa.json");
    await store.set("lastNovel", id);
    await markNovelOpened(id);

    const novel = await getNovel(id);
    const position = novel?.last_chapter
      ? positionHref(novel.last_chapter, novel.last_paragraph)
      : undefined;

    novelRef.current = book;
    fixKeyRef.current = book.key;
    lastIndexRef.current = null;
    setReadChapters(new Set(book.chapters.filter((c) => c.read).map((c) => c.number)));
    await openBook(book, position);
    syncNow().catch(console.error); // same as openEpub, so it jumps before you turn a page here
    setDownloaded(book.chapters.filter((chapter) => chapter.downloaded).length);
    return book.metadata?.title;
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

  function saveFix(fixed: Settings) {
    onSettingsChange(fixed);
    setPicked("");
  }

  function hideLines(yes: boolean) {
    const everywhere = hiding?.everywhere;
    setHiding(null);
    if (!yes) return;
    // a whole library one goes in filters, a this novel one remembers which novel
    if (everywhere || !fixKeyRef.current) saveFix({ ...settings, filters: [...settings.filters, picked] });
    else saveFix({ ...settings, novelFilters: [...settings.novelFilters, { find: picked, novel: fixKeyRef.current }] });
  }

  function swapWords(replace: string, everywhere: boolean) {
    // a whole library swap just has no novel on it
    const novel = everywhere ? undefined : fixKeyRef.current ?? undefined;
    saveFix({ ...settings, swaps: [...settings.swaps, { find: picked, replace, novel }] });
  }

  function readKey(href: string) {
    return novelRef.current ? chapterFromHref(href) : tocHrefsRef.current.indexOf(href);
  }

  // Novels save each tick as it happens (markRead); an EPUB saves its whole list.
  useEffect(() => {
    if (!bookIdRef.current || !readChapters) return;
    saveBookRead(bookIdRef.current, [...readChapters]);
  }, [readChapters]);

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

  // Writes the chapter name in the page's top margin and how far you are in the bottom one.
  // foliate empties these spots every time it lays the page out again.
  // A relocate always comes after that, so filling them on every relocate keeps them full.
  function fillFrame(view: FoliateView, detail: RelocateDetail, words: number) {
    const { heads, feet } = view.renderer;
    if (!heads || !feet) return; // Scroll mode has no top and bottom margins, so there's no frame

    const novel = novelRef.current;
    const place = novel?.places[detail.section?.current ?? 0] ?? "";
    const progress = `${Math.round((detail.fraction ?? 0) * 100)}%`;
    const { showTimeLeft, wordsPerMinute } = settingsRef.current;
    const left = showTimeLeft ? timeLeft(words, wordsPerMinute) : "";

    // With two columns there are two spots, and the text goes in the right one
    heads[heads.length - 1].textContent = detail.tocItem?.label ?? "";
    if (heads.length > 1) heads[0].textContent = getTitle(view.book.metadata?.title);
    feet[feet.length - 1].textContent = [place, progress, left].filter((part) => part !== "").join(" · ");
  }

  // every move restarts the 10 second wait, so your place goes out once you stop scrolling, not on every page
  function syncSoon() {
    clearTimeout(syncTimerRef.current);
    syncTimerRef.current = window.setTimeout(() => syncNow().catch(console.error), 10_000);
  }

  async function openBook(book: File | FoliateBook, position?: string) {
    const container = containerRef.current;
    if (!container) return;
    setDownloaded(null); // EPUB files have no download count
    setLoading(true);
    viewRef.current?.close();
    viewRef.current?.remove();

    const view = document.createElement("foliate-view");
    container.append(view);
    viewRef.current = view;

    view.addEventListener("relocate", (e) => {
      setLoading(false); // the first relocate means the words are on the page
      const remaining = wordsLeft(e.detail.range);
      fillFrame(view, e.detail, remaining);
      setChapter(e.detail.tocItem?.label ?? "");
      setProgress(Math.round((e.detail.fraction ?? 0) * 100));
      setWords(remaining);

      const novel = novelRef.current;
      if (novel) {
        const index = e.detail.section?.current ?? 0;
        saveNovelPosition(novel.novelId, novel.chapters[index].number, paragraphAt(e.detail.range));
        const finished = finishedChapter(lastIndexRef.current, index);
        lastIndexRef.current = index;
        // a chapter that only showed an error wasn't read
        if (finished !== null && !novel.failed.has(finished)) markRead(novel.chapters[finished].number, true);
        syncSoon();
      } else {
        // only a page you turned yourself counts as reading on (see saveBookPosition)
        const moved = e.detail.reason === "page" || e.detail.reason === "snap" || e.detail.reason === "scroll";
        if (bookIdRef.current) saveBookPosition(bookIdRef.current, e.detail.cfi, moved);
        if (moved) syncSoon();
        const index = tocHrefsRef.current.indexOf(e.detail.tocItem?.href ?? "");
        if (index < 0) return;
        const finished = finishedChapter(lastIndexRef.current, index);
        lastIndexRef.current = index;
        if (finished !== null) markRead(finished, true);
      }
    });

    view.addEventListener("load", (e) => {
      const doc = e.detail.doc;
      // curly quotes first, so your swaps match the words you actually see,
      // and taking a swap away puts back the curly version, not the straight one
      curlyPage(doc);
      applyMyFixes(doc);
      // some EPUBs only put the chapter name in Contents, so show it at the top. An attribute, not a new tag,
      // so saved places that count the page's tags still point at the same spot
      if (!doc.body.querySelector("h1, h2, h3, h4, h5, h6")) {
        const name = chapterName(view.book, e.detail.index);
        const firstParagraph = [...doc.body.querySelectorAll("p")].find((p) => tidy(p.textContent ?? "") !== "")?.textContent ?? "";
        if (!hasTitleAlready(firstParagraph, name)) doc.body.dataset.title = name;
      }
      doc.addEventListener("keydown", handleKey);
      doc.addEventListener("click", (ev) => handleBookClick(ev, doc));
      doc.addEventListener("selectionchange", () => {
        const text = tidy(doc.getSelection()?.toString() ?? "");
        if (text !== "") setPicked(text);
      });
    });

    await view.open(book);
    if (viewRef.current !== view) {
      view.close();
      return;
    }
    // Same two levels Contents shows, so an EPUB chapter's number is its place in this list.
    tocHrefsRef.current = tocHrefs(view.book);
    applySettings();
    setTitle(getTitle(view.book.metadata?.title) || (book instanceof File ? book.name : ""));

    if (position) {
      // A place saved in another version of this book may not fit this one: start at the top.
      // If only the exact letter is gone (a swap made that paragraph shorter), its paragraph is close enough.
      await view
        .init({ lastLocation: position })
        .catch(() => view.init({ lastLocation: paragraphOnly(position) }))
        .catch(() => {
          if (viewRef.current === view) return view.init({ showTextStart: true });
        });
    } else {
      await view.init({ showTextStart: true });
    }
  }

  const left = timeLeft(words, settings.wordsPerMinute);

  return (
    <div className={barsHidden ? "reader bars-hidden" : "reader"}>
      <div className="reader-bar reader-top">
        <div className="reader-bar-side">
          <button className="icon-button" aria-label="Contents" title="Contents" onClick={() => setShowContents(true)}>
            <Icon name="contents" />
          </button>
          {novelRef.current && (
            <button
              className="icon-button"
              aria-label="Novel page"
              title="Novel page"
              onClick={() => novelRef.current && onShowNovel(novelRef.current.novelId)}
            >
              <Icon name="info" />
            </button>
          )}
        </div>
        <span className="reader-title">{title}</span>
        <div className="reader-bar-side reader-bar-right">
          <button className="icon-button" aria-label="Text and colours" title="Text and colours" onClick={() => setShowSettings(!showSettings)}>
            <Icon name="text" />
          </button>
        </div>
        {showSettings && (
          <div className="backdrop" onClick={() => setShowSettings(false)}></div>
        )}
        {showSettings && (
          <SettingsPanel settings={settings} onChange={onSettingsChange} />
        )}
      </div>

      {/* It floats over the page and fades out on its own, so the bar never moves */}
      {welcome && <div className="reader-note">{welcome}</div>}

      <div className="reader-page" ref={containerRef} onClick={(e) => tapAt(e.clientX)}></div>
      <Placeholder settings={settings} shown={loading || error !== ""} message={error} />

      {showContents && (
        <Contents
          toc={viewRef.current?.book.toc ?? []}
          current={chapter}
          downloaded={downloaded}
          onPick={(href) => {
            viewRef.current?.goTo(href);
            setShowContents(false);
          }}
          onClose={() => setShowContents(false)}
          isRead={(href) => readChapters?.has(readKey(href)) ?? false}
          onToggleRead={
            readChapters
              ? (href) => {
                const number = readKey(href);
                markRead(number, !readChapters.has(number));
              }
              : undefined
          }
          onReadUpToHere={readChapters ? readUpToHere : undefined}
        />
      )}

      {showContents && <div className="backdrop" onClick={() => setShowContents(false)}></div>}

      {picked && fixKeyRef.current && (
        <FixBar key={picked} text={picked} kind={novelRef.current ? "novel" : "book"} onHide={(everywhere) => setHiding({ everywhere })} onSwap={swapWords} onClose={() => setPicked("")} />
      )}
      {hiding && (
        <Confirm
          title="Hide lines"
          message={`Hide every line that has “${picked}” in it? This counts for ${hiding.everywhere ? "your whole library" : `this ${novelRef.current ? "novel" : "book"} only`}. You can undo it in Aa.`}
          no="Cancel"
          yes="Hide"
          onAnswer={hideLines}
        />
      )}

      <div className="reader-bar reader-bottom">
        <button className="icon-button" aria-label="Back" title="Back" onClick={() => viewRef.current?.prev()}>
          <Icon name="back" />
        </button>
        {settings.readingMode === "scrolled" && (
          <span>
            {chapter} {progress}%
            {settings.showTimeLeft && left && <span className="reader-time-left"> · {left}</span>}
          </span>
        )}
        <button className="icon-button" aria-label="Next" title="Next" onClick={() => viewRef.current?.next()}>
          <Icon name="next" />
        </button>
      </div>
    </div>
  );
}

export default Reader;
