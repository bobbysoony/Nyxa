import { useState, type ReactNode } from "react";
import type { TocItem } from "../../foliate";
import "./Contents.css";

type ContentsProps = {
  toc: TocItem[];
  current: string;
  downloaded: number | null;
  onPick: (href: string) => void;
  onClose: () => void;
  isRead?: (href: string) => boolean;
  onToggleRead?: (href: string) => void;
  onReadUpToHere?: () => void;
};

type VolumeProps = {
  label: string;
  chapters: TocItem[];
  startsOpen: boolean;
  entry: (item: TocItem) => ReactNode;
};

// Only draws its chapters while it's open, a long novel has thousands of them
function Volume({ label, chapters, startsOpen, entry }: VolumeProps) {
  const [open, setOpen] = useState(startsOpen);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{label}</summary>
      {open && (
        <ol>
          {chapters.map((chapter) => (
            <li key={chapter.href}>{entry(chapter)}</li>
          ))}
        </ol>
      )}
    </details>
  );
}

function Contents({
  toc,
  current,
  downloaded,
  onPick,
  onClose,
  isRead,
  onToggleRead,
  onReadUpToHere,
}: ContentsProps) {

  function entry(item: TocItem) {
    const read = isRead?.(item.href) ?? false;
    return (
      <div className="contents-row">
        <button
          className={item.label === current ? "contents-item current" : "contents-item"}
          onClick={() => onPick(item.href)}
        >
          {item.label}
        </button>
        {onToggleRead && (
          <button
            className={read ? "read-tick read" : "read-tick"}
            aria-pressed={read}
            aria-label="Read"
            onClick={() => onToggleRead(item.href)}
          >
            ✓
          </button>
        )}
      </div>
    );
  }

  return (
    <nav className="contents">
      <button onClick={onClose}>✕ Close</button>
      {onReadUpToHere && <button onClick={onReadUpToHere}>✓ Read up to here</button>}
      {downloaded !== null && <p>{downloaded.toLocaleString()} chapters downloaded</p>}
      <ol>
        {toc.map((item) => (
          <li key={item.href + item.label}>
            {item.subitems?.length ? (
              <Volume
                label={item.label}
                chapters={item.subitems}
                startsOpen={item.subitems.some((sub) => sub.label === current)}
                entry={entry}
              />
            ) : (
              entry(item)
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export default Contents;
