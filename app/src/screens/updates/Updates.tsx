import { useEffect, useState } from "react";
import { getNovel, saveNovelPosition } from "../../library/novelsDb";
import { clearUpdates, listUpdates, type UpdateRow } from "../../library/chaptersDb";
import type { Check } from "../../library/updates";
import Confirm from "../../components/Confirm";
import "./Updates.css";

type UpdatesProps = {
  check: Check | null;
  onCheck: () => void;
  onRead: (novelId: number) => void;
  onClear: () => void;
};

function checkText(check: Check | null) {
  if (!check) return "";
  if (check.done < check.total) return `Checking for new chapters… ${check.done} of ${check.total}`;
  const found = check.found === 1 ? "1 new chapter" : `${check.found.toLocaleString()} new chapters`;
  const failed = check.failed ? `, ${check.failed} couldn't be checked` : "";
  const novels = check.total === 1 ? "1 novel" : `${check.total} novels`;
  return `Checked ${novels}: ${found}${failed}`;
}

function Updates({ check, onCheck, onRead, onClear }: UpdatesProps) {
  const [rows, setRows] = useState<UpdateRow[]>([]);
  const [asking, setAsking] = useState<{ row: UpdateRow; current: number } | null>(null);
  const [clearing, setClearing] = useState(false);
  const checking = check !== null && check.done < check.total;

  // Load again whenever a check finds more, so new chapters appear while you watch.
  useEffect(() => {
    listUpdates().then(setRows);
  }, [check?.found]);

  // The Reader opens a novel at its saved place, so "start at this chapter" means
  // changing the saved place first. Only do that if the person agrees.
  async function openFromUpdate(row: UpdateRow) {
    const novel = await getNovel(row.novel_id);
    const current = novel?.last_chapter;

    // Already on this chapter: nothing to override, keep the exact spot.
    if (current === row.number) {
      onRead(row.novel_id);
      return;
    }

    // No saved place yet: nothing to lose, so start at this chapter.
    if (!current) {
      await saveNovelPosition(row.novel_id, row.number, 0);
      onRead(row.novel_id);
      return;
    }

    setAsking({ row, current });
  }

  async function clear(yes: boolean) {
    setClearing(false);
    if (!yes) return;
    await clearUpdates();
    setRows([]);
    onClear();
  }

  // "No" (or tapping outside the box) leaves the saved place alone and opens the novel where you were.
  async function answer(override: boolean) {
    if (!asking) return;
    if (override) await saveNovelPosition(asking.row.novel_id, asking.row.number, 0);
    setAsking(null);
    onRead(asking.row.novel_id);
  }

  return (
    <div className="updates">
      <div className="updates-bar">
        <span>{checkText(check)}</span>
        <button onClick={onCheck} disabled={checking}>Check again</button>
        <button onClick={() => setClearing(true)} disabled={checking || rows.length === 0}>Clear</button>
      </div>
      {rows.length === 0 && <p className="updates-empty">No new chapters yet.</p>}
      {rows.map((row) => (
        <button
          key={`${row.novel_id}-${row.number}`}
          className={row.read ? "updates-row" : "updates-row fresh"}
          onClick={() => openFromUpdate(row)}
        >
          <span className="updates-novel">{row.novel_name}</span>
          <span>{row.name}</span>
          {row.downloaded === 1 && <span className="updates-saved">↓ saved</span>}
        </button>
      ))}
      {asking && (
        <Confirm
          title={asking.row.novel_name}
          message={`Your current place is chapter ${asking.current}. Move it to "${asking.row.name}"?`}
          no="No, keep my place"
          yes="Yes, move it"
          onAnswer={answer}
        />
      )}
      {clearing && (
        <Confirm
          title="Clear updates"
          message="Remove every chapter from this list? The chapters themselves stay in your library."
          no="Cancel"
          yes="Clear"
          onAnswer={clear}
        />
      )}
    </div>
  );
}

export default Updates;
