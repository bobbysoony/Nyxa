import { useState, useEffect, useRef } from "react";
import { sources } from "../../sources";
import type { NovelItem, SourceNovel } from "../../sources/types";
import { queueChapters } from "../../library/download";
import { listNovels, moveNovel, saveAutoDownload, saveNovel, saveNovelList, type LibraryRow } from "../../library/novelsDb";
import { getChapters, setReadUpTo, setAllRead } from "../../library/chaptersDb";
import Confirm from "../../components/Confirm";
import { rememberMove, sameName } from "../../sync/moved";
import { scheduleSync } from "../../sync/sync";
import ReadChapters, { type ReadChoice } from "./ReadChapters";
import { lists, toList, type List } from "../../library/lists";
import { statusLabel, toStatus } from "../../library/status";
import Dropdown from "../../components/Dropdown";
import { downloadCover } from "../../library/covers";
import AutoDownload from "./AutoDownload";
import "./Browse.css";

type BrowseProps = {
  onRead: (novelId: number) => void;
  novelId: number | null; // a library novel to open its page for, like from the Reader's button
};

function Browse({ onRead, novelId }: BrowseProps) {
  // the site you picked last, so Browse doesn't go back to the first one every time
  const [sourceId, setSourceId] = useState(() => localStorage.getItem("browseSource"));
  const source = sources.find((s) => s.id === sourceId) ?? sources[0];
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<NovelItem[]>([]);
  const [novel, setNovel] = useState<SourceNovel | null>(null);
  const [chapterHtml, setChapterHtml] = useState("");
  const [status, setStatus] = useState(source ? "" : "No sources on this computer");
  const [library, setLibrary] = useState<LibraryRow[]>([]);
  const [selection, setSelection] = useState<{ sourceId?: string; savedId?: number }>({});
  const [showAuto, setShowAuto] = useState(false);
  const [showRead, setShowRead] = useState(false);
  const [moveMessage, setMoveMessage] = useState(""); // the "same chapter?" box, empty = closed

  const request = useRef(0);
  const libraryRow = library.find((row) => selection.savedId !== undefined
    ? row.id === selection.savedId
    : row.source === selection.sourceId && row.path === novel?.path);
  const libraryId = libraryRow?.id;
  // the same novel in your library, but from another site
  const elsewhere = novel && library.find((row) => row.source !== selection.sourceId && sameName(row.name, novel.name));
  const novelSource = sources.find((s) => s.id === selection.sourceId);

  useEffect(() => {
    const initial = request.current;
    let active = true;
    listNovels().then((rows) => {
      if (!active) return;
      setLibrary(rows);
      const saved = rows.find((row) => row.id === novelId);
      if (saved && request.current === initial) openNovel(saved, saved);
    });
    return () => {
      active = false;
      request.current++;
    };
  }, [novelId]);

  // the results on screen came from the old site, so they go
  function pickSource(id: string) {
    localStorage.setItem("browseSource", id);
    setSourceId(id);
    request.current++;
    setResults([]);
    setNovel(null);
    setChapterHtml("");
    setStatus("");
  }

  async function findNovels(latest?: boolean) {
    if (!source) return;
    const current = ++request.current;
    setStatus(latest === undefined ? "Searching…" : latest ? "Loading latest novels…" : "Loading popular novels…");
    setNovel(null);
    setChapterHtml("");
    try {
      const found = latest === undefined
        ? await source.searchNovels(query, 1)
        : await source.popularNovels(1, { showLatestNovels: latest });
      if (request.current !== current) return;
      setResults(found);
      setStatus(`${found.length} found`);
    } catch (err) {
      if (request.current === current) setStatus(`Search failed: ${err}`);
    }
  }

  // `saved` is passed in on the first load, before the `library` state has caught up.
  async function openNovel(item: NovelItem, saved = library.find((row) => row.source === source?.id && row.path === item.path)) {
    const current = ++request.current;
    const provider = saved ? sources.find((s) => s.id === saved.source) : source;
    setStatus(`Opening ${item.name}…`);
    setNovel(null);
    setChapterHtml("");
    setSelection({ sourceId: saved?.source ?? source?.id, savedId: saved?.id });
    try {
      if (!provider) throw new Error("Source unavailable");
      const details = await provider.parseNovel(item.path);
      if (request.current !== current) return;
      setNovel(details);
      setStatus("");
    } catch (err) {
      if (request.current !== current) return;
      if (!saved) return setStatus(`Couldn't open it: ${err}`);
      // Offline, but it's in your library: show what Nyxa saved instead.
      const chapters = await getChapters(saved.id);
      if (request.current !== current) return;
      setNovel({
        name: saved.name,
        path: saved.path,
        author: saved.author ?? undefined,
        summary: saved.summary ?? undefined,
        status: saved.status,
        chapters: chapters.map((chapter) => ({ name: chapter.name, path: chapter.path })),
      });
      setStatus(provider ? "Couldn't reach the site, so this is what Nyxa has saved." : "Source unavailable. Showing the saved chapter list.");
    }
  }

  async function previewChapter(path: string) {
    if (!novelSource) return;
    const current = ++request.current;
    setStatus("Loading chapter…");
    try {
      const html = await novelSource.parseChapter(path);
      if (request.current !== current) return;
      setChapterHtml(html);
      setStatus("");
    } catch (err) {
      if (request.current === current) setStatus(`Couldn't load the chapter: ${err}`);
    }
  }

  const allRead = libraryRow?.unread === 0;
  const seriesStatus = statusLabel(toStatus(novel?.status));

  async function markRead(choice: ReadChoice) {
    setShowRead(false);
    if (!libraryId) return;
    if (choice.kind === "upTo") await setReadUpTo(libraryId, choice.chapter);
    else await setAllRead(libraryId, choice.kind === "all");
    setLibrary(await listNovels());
  }

  async function saveAuto(on: boolean, limit: number) {
    setShowAuto(false);
    if (!libraryId) return;
    await saveAutoDownload(libraryId, on, limit);
    setLibrary(await listNovels());
  }

  async function moveToList(list: List) {
    if (!libraryId) return;
    await saveNovelList(libraryId, list);
    // rereading starts you from scratch like AniList, so every tick goes and it shows up in Continue reading again
    if (list === "rereading") await setAllRead(libraryId, false);
    setLibrary(await listNovels());
  }

  async function addToLibrary() {
    // already saved: saving again would line chapters up by number and could put saved text under the wrong chapter
    // new chapters come in through the update check instead
    if (!novel || libraryId || !novelSource) return;
    const current = request.current;
    setStatus("Saving…");
    try {
      const id = await saveNovel(novelSource.id, novel);
      if (novel.cover) downloadCover(`novel-${id}`, novel.cover).catch(console.error);
      setLibrary(await listNovels());
      if (current !== request.current) return;
      setStatus(`Saved with ${novel.chapters?.length ?? 0} chapters`);
    } catch (err) {
      if (current === request.current) setStatus(`Couldn't save it: ${err}`);
    }
  }

  // Sites don't always number chapters the same, so you get to compare before anything moves
  async function askMove() {
    if (!elsewhere) return;
    const number = elsewhere.last_chapter ?? 1;
    const mine = (await getChapters(elsewhere.id)).find((chapter) => chapter.number === number);
    const here = novel?.chapters?.[number - 1];
    if (!here) return setStatus(`This site doesn't have chapter ${number} yet, so your place can't move here`);
    setMoveMessage(`You're on "${mine?.name}". Here that chapter is "${here.name}". Is that the same one?`);
  }

  async function moveHere(yes: boolean) {
    setMoveMessage("");
    if (!yes || !novel || !elsewhere || !novelSource) return;
    setStatus("Moving…");
    try {
      await moveNovel(elsewhere.id, novelSource.id, novel);
      await rememberMove(elsewhere);
      setSelection({ sourceId: novelSource.id, savedId: elsewhere.id });
      setLibrary(await listNovels());
      setStatus(`Moved to ${novelSource.name}`);
      scheduleSync();
    } catch (err) {
      setStatus(`Couldn't move it: ${err}`);
    }
  }

  async function download(count: number) {
    if (!libraryId) return;
    await queueChapters(libraryId, count);
  }

  return (
    <div className="browse">
      <div className="browse-bar">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search for a novel" />
        <button onClick={() => findNovels()} disabled={!source}>Search</button>
        <button onClick={() => findNovels(false)} disabled={!source}>Popular</button>
        <button onClick={() => findNovels(true)} disabled={!source}>Latest</button>
        {sources.length > 1 && (
          <Dropdown
            label="Site"
            value={source.id}
            options={sources.map((s) => ({ value: s.id, label: s.name }))}
            onChange={pickSource}
          />
        )}
      </div>
      <p className="browse-status">{status}</p>

      {!novel && library.length > 0 && (
        <div className="library-list">
          <h3>In your library</h3>
          <ul>
            {library.map((row) => (
              <li key={row.id}>
                <button onClick={() => onRead(row.id)}>📖 {row.name} · Read: {row.total - row.unread} / {row.total.toLocaleString()}</button>
                {row.unread > 0 ? (
                  <span className="unread">{row.unread} unread</span>
                ) : (
                  <span className="read-badge">Read</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!novel && (
        <ul className="browse-results">
          {results.map((item) => (
            <li key={item.path}>
              <button onClick={() => openNovel(item)}>{item.name}</button>
            </li>
          ))}
        </ul>
      )}

      {novel && (
        <div className="novel-page">
          <button onClick={() => {
            request.current++;
            setNovel(null);
            setChapterHtml("");
            setStatus("");
          }}>◀ Results</button>
          <h2>
            {novel.name} {allRead && <span className="read-badge">Read</span>}
          </h2>
          <p className="novel-author">{novel.author}</p>
          <p className="novel-summary">{novel.summary}</p>
          <p>
            {novel.chapters?.length ?? 0} chapters{seriesStatus && ` · ${seriesStatus}`}
          </p>
          <button onClick={addToLibrary} disabled={libraryId !== undefined}>{libraryId ? "In your library ✓" : "Add to library"}</button>
          {elsewhere && <button onClick={askMove}>⇄ Move my {sources.find((s) => s.id === elsewhere.source)?.name} copy here</button>}
          {moveMessage && <Confirm title={`Move to ${novelSource?.name}?`} message={moveMessage} no="No" yes="Yes, move it" onAnswer={moveHere} />}
          {libraryId && (
            <div className="download">
              <button onClick={() => onRead(libraryId)}>📖 Read</button>
              <button onClick={() => setShowRead(true)}>✓ Mark read…</button>
              {showRead && libraryRow && (
                <ReadChapters total={libraryRow.total} onPick={markRead} onClose={() => setShowRead(false)} />
              )}
              {libraryRow && (
                <Dropdown
                  label="List"
                  value={toList(libraryRow.list)}
                  options={lists}
                  onChange={(picked) => moveToList(toList(picked))}
                />
              )}
              {libraryRow && (
                <button onClick={() => setShowAuto(true)}>
                  ⚙ Auto-download: {libraryRow.auto_download ? `up to ${libraryRow.auto_limit}` : "off"}
                </button>
              )}
              {showAuto && libraryRow && (
                <AutoDownload on={libraryRow.auto_download === 1} limit={libraryRow.auto_limit} onDone={saveAuto} />
              )}
              <button onClick={() => download(50)}>Download 50 chapters</button>
            </div>
          )}

          <ol className="novel-chapters">
            {novel.chapters?.slice(0, 20).map((ch) => (
              <li key={ch.path}>
                <button disabled={!novelSource} onClick={() => previewChapter(ch.path)}>{ch.name}</button>
              </li>
            ))}
          </ol>
        </div>
      )}

      {chapterHtml && (
        <div className="chapter-preview" dangerouslySetInnerHTML={{ __html: chapterHtml }} />
      )}
    </div>
  );
}

export default Browse;
