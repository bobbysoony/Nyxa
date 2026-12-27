import { useEffect, useState } from "react";
import {
  goThere, keepThemApart, mixLibraries, stayHere, syncIsOn, watchAccountQuestion, watchSync, watchSyncStatus,
  type AccountQuestion, type SyncStatus,
} from "../sync/sync";
import { timeAgo } from "../library/timeleft";
import type { NovelPlace } from "../sync/places";

type Question = { place: NovelPlace; device: string };

// Shows under the tabs for a few seconds when a sync brings in your place from another device.
// If the other device is further along but this one moved more recently, it asks instead of picking.
// It also stays up while you're offline, or while sync keeps failing, so you know your place isn't going anywhere
function SyncBar() {
  const [message, setMessage] = useState("");
  const [question, setQuestion] = useState<Question | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [status, setStatus] = useState<SyncStatus | null>(null);

  useEffect(() => watchSyncStatus(setStatus), []);

  const [account, setAccount] = useState<AccountQuestion | null>(null);
  const [showWhat, setShowWhat] = useState(false);

  useEffect(() => watchAccountQuestion(setAccount), []);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // a reminder when Nyxa opens, so sync being off isn't a surprise later
  useEffect(() => {
    syncIsOn()
      .then((on) => !on && setMessage("Sync is off on this device"))
      .catch(console.error);
  }, []);

  useEffect(
    () =>
      // place.device is the device that moved it. device (whoever saved the file last) is for older files without one
      watchSync(({ take, ahead, added, books, look, device }) => {
        const from = (places: { device?: string }[]) => [...new Set(places.map((place) => place.device ?? device))].join(" and ");
        // one sync can do both, so both go in one message: "Added A and synced your place in 1 novel from Phone"
        const news: string[] = [];
        if (added.length > 0) {
          const names = added.map((place) => place.name);
          // "A", "A and B", "A, B and C"
          const what =
            names.length > 3
              ? `${names.length} novels`
              : names.length === 1
                ? names[0]
                : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
          news.push(`added ${what}`);
        }
        if (take.length > 0) {
          news.push(take.length === 1 ? `synced your place in ${take[0].name}` : `synced your places in ${take.length} novels`);
        }
        if (books.length > 0) {
          news.push(books.length === 1 ? `synced your place in ${books[0].title}` : `synced your places in ${books.length} books`);
        }
        if (look) news.push("synced your look");
        if (news.length > 0) {
          const text = news.join(" and ");
          // the look has no device of its own, so device (who saved the file) speaks for it
          setMessage(`${text.charAt(0).toUpperCase()}${text.slice(1)} from ${from([...added, ...take, ...books, ...(look ? [{ device }] : [])])}`);
        }
        // one at a time, the next sync asks about the next one
        setQuestion(ahead.length ? { place: ahead[0], device: ahead[0].device ?? device } : null);
      }),
    [],
  );

  // a question waits for an answer, a plain message goes away on its own
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 8_000);
    return () => clearTimeout(timer);
  }, [message]);

  // Before Go / Stay: nothing syncs until this is answered
  if (account) {
    const { was, now, file } = account;
    const names = [...(file.novels ?? []).map((n) => n.name), ...(file.books ?? []).map((b) => b.title)];
    return (
      <div className="top-bar" role="status">
        <span>
          {now} already has a Nyxa library. This device was syncing with {was}.
        </span>
        <button onClick={() => setShowWhat(!showWhat)} aria-expanded={showWhat}>
          Show what's there
        </button>
        <button onClick={() => mixLibraries().catch(console.error)}>Mix them</button>
        <button onClick={() => keepThemApart().catch(console.error)}>Sign out</button>
        {showWhat && (
          <span className="sync-note">
            {names.length} titles, last synced on {file.device} {timeAgo(file.savedAt)}: {names.slice(0, 10).join(", ")}
            {names.length > 10 ? " and more" : ""}
          </span>
        )}
      </div>
    );
  }

  if (question) {
    const { place, device } = question;
    const who = device.charAt(0).toUpperCase() + device.slice(1);
    return (
      <div className="top-bar" role="status">
        <span>
          {who} is on {place.chapterName || `chapter ${place.chapter}`} in {place.name}. Go there?
        </span>
        <button
          onClick={() => {
            setQuestion(null);
            goThere(place, device).catch(console.error);
          }}
        >
          Go
        </button>
        <button
          onClick={() => {
            setQuestion(null);
            stayHere(place).catch(console.error);
          }}
        >
          Stay
        </button>
      </div>
    );
  }

  if (!online) {
    return (
      <div className="top-bar" role="status">
        <span>You're offline. Only downloaded chapters open, and your place syncs when you're back.</span>
      </div>
    );
  }

  // 3 in a row is about 3 minutes of syncs failing, one blip on a bad connection doesn't count
  if (status && status.failures >= 3) {
    return (
      <div className="top-bar" role="status">
        <span>Sync isn't working ({status.error}). Your place is saved here and goes up once it works again.</span>
      </div>
    );
  }

  if (!message) return null;

  return (
    <div className="top-bar" role="status">
      <span>{message}</span>
      <button onClick={() => setMessage("")} aria-label="Close">✕</button>
    </div>
  );
}

export default SyncBar;
