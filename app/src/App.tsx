import "./App.css";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { load } from "@tauri-apps/plugin-store";
import { exit, onBackButtonPress } from "@tauri-apps/api/app";
import Browse from "./screens/browse/Browse";
import Library from "./screens/library/Library";
import { type Settings, getTheme } from "./settings";
import { Place, browse, goBack, goTo, library, notifications, reader, updates } from "./places";
import Updates from "./screens/updates/Updates";
import Notifications from "./components/Notifications";
import Fps from "./components/Fps";
import { checkForUpdates, type Check } from "./library/updates";
import { countBadges } from "./library/chaptersDb";
import DownloadBar from "./components/DownloadBar";
import SyncBar from "./components/SyncBar";
import AccountMenu from "./components/AccountMenu";
import { retryFailed, startWaiting } from "./library/download";
import { scheduleSync, syncNow } from "./sync/sync";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  editReadingSettings,
  getReadingSettings,
  watchReadingSettings,
} from "./sync/settingsStore";

const Reader = lazy(() => import("./screens/reader/Reader"));

function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [places, setPlaces] = useState<Place[]>([library]);
  const place = places[places.length - 1];
  const [check, setCheck] = useState<Check | null>(null);
  const [fresh, setFresh] = useState(0);
  const [notices, setNotices] = useState(0);
  const latestPlaces = useRef(places); // lets the once-only Back listeners see the current pile
  const settingsRevision = useRef(0);

  useEffect(() => {
    refreshSettings();
    return watchReadingSettings(refreshSettings);
  }, []);

  useEffect(() => {
    checkOnOpen();
    startWaiting(); // finish downloads that were still queued when Nyxa last closed
  }, []);

  // Sync when Nyxa opens, whenever you switch away from it or back to it,
  // and every minute while it's on screen, so reading on your phone shows up on a PC that's just sitting open
  useEffect(() => {
    scheduleSync();
    document.addEventListener("visibilitychange", scheduleSync);
    const focusListener = getCurrentWindow().onFocusChanged(scheduleSync);

    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        syncNow().catch(console.error);
      }
    }, 60_000);

    return () => {
      document.removeEventListener("visibilitychange", scheduleSync);
      focusListener.then(unlisten => unlisten()).catch(console.error);
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    window.addEventListener("online", retryFailed);
    return () => window.removeEventListener("online", retryFailed);
  }, []);

  useEffect(() => {
    latestPlaces.current = places;
  }, [places]);

  // Counted from the database like the covers, so it survives a restart and drops as you read.
  function countFresh() {
    countBadges().then((counts) => {
      setFresh(counts.fresh);
      setNotices(counts.notices);
    });
  }

  // recount when a check ends too: a series can come off hiatus without any new chapters
  const checkFinished = check?.done === check?.total;
  useEffect(countFresh, [place, check?.found, checkFinished]);

  useEffect(() => {
    if (!navigator.userAgent.includes("Android")) return; // only phones have a Back button
    const listener = onBackButtonPress(() => {
      if (!back()) exit(0);
    });
    return () => {
      listener.then((l) => l.unregister());
    };
  }, []);

  useEffect(() => {
    function handleMouseUp(event: MouseEvent) {
      if (event.button !== 3) return; // 3 is the mouse's Back button
      back();
    }

    window.addEventListener("mouseup", handleMouseUp);
    return () => window.removeEventListener("mouseup", handleMouseUp);
  }, []);

  useEffect(() => {
    if (!settings) return;
    const theme = getTheme(settings.theme);
    document.documentElement.style.setProperty("--page", theme.background);
    document.documentElement.style.setProperty("--text", theme.text);
  }, [settings]);

  // At most once an hour, so opening Nyxa ten times doesn't ask every site ten times.
  async function checkOnOpen() {
    const store = await load("nyxa.json");
    const last = (await store.get<number>("lastCheck")) ?? 0;
    if (Date.now() - last < 60 * 60 * 1000) return;
    const result = await checkForUpdates(setCheck);
    // Only once a novel really got checked, so opening Nyxa offline doesn't wait an hour to try again.
    if (result && result.failed < result.total) await store.set("lastCheck", Date.now());
  }

  function refreshSettings() {
    const revision = ++settingsRevision.current;

    getReadingSettings().then(value => {
      if (settingsRevision.current === revision) setSettings(value);
    }).catch(console.error);
  }

  async function changeSettings(next: Settings) {
    if (!settings) return;

    const revision = ++settingsRevision.current;
    setSettings(next);

    const edit = await editReadingSettings(settings, next);
    if (settingsRevision.current === revision) setSettings(edit.settings);
    if (edit.sharedEdit) scheduleSync();
  }

  function go(next: Place) {
    setPlaces(goTo(places, next));
  }

  // Returns false when there's nowhere left to go back to.
  function back() {
    const before = goBack(latestPlaces.current);
    if (before) setPlaces(before);
    return before !== null;
  }

  function readNovel(id: number) {
    go({ ...reader, novelId: id });
  }

  function readBook(id: number) {
    go({ ...reader, bookId: id });
  }

  if (!settings) return <p>Loading…</p>;

  return (
    <div className="app">
      <nav className="app-tabs">
        <button className={place.screen === "library" ? "active" : ""} onClick={() => go(library)}>Library</button>
        <button className={place.screen === "reader" ? "active" : ""} onClick={() => go(reader)}>Reader</button>
        <button className={place.screen === "browse" ? "active" : ""} onClick={() => go(browse)}>Browse</button>
        <button className={place.screen === "updates" ? "active" : ""} onClick={() => go(updates)}>
          Updates{fresh ? ` (${fresh})` : ""}
        </button>
        <button className={place.screen === "notifications" ? "active" : ""} onClick={() => go(notifications)}>
          Notifications{notices ? ` (${notices})` : ""}
        </button>
      </nav>
      <AccountMenu />
      <DownloadBar />
      <SyncBar />
      {import.meta.env.DEV && <Fps />}
      {place.screen === "library" && <Library onReadNovel={readNovel} onReadBook={readBook} check={check} onCheck={() => checkForUpdates(setCheck, true)} />}
      {place.screen === "reader" && (
        <Suspense fallback={<p>Opening reader…</p>}>
          <Reader
            settings={settings}
            onSettingsChange={changeSettings}
            novelId={place.novelId}
            bookId={place.bookId}
            onShowNovel={(id) => go({ ...browse, novelId: id })}
          />
        </Suspense>
      )}
      {/* The key starts Browse fresh when the novel changes, e.g. Back from a novel page to plain Browse. */}
      {place.screen === "browse" && <Browse key={place.novelId ?? "all"} onRead={readNovel} novelId={place.novelId} />}
      {place.screen === "updates" && (
        <Updates check={check} onCheck={() => checkForUpdates(setCheck)} onRead={readNovel} onClear={countFresh} />
      )}
      {place.screen === "notifications" && <Notifications onAnswer={countFresh} />}
    </div>
  );
}

export default App;
