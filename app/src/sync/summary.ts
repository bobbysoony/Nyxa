import type { SyncFile } from "./drive";
import { fromRanges } from "./ticks";

// The sync file as plain text, for you to open in Drive and read. Nyxa never reads it back,
// it only ever reads the .json, so this can say things however reads best
export function describeSync(data: SyncFile) {
  const when = (time: number) => new Date(time).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  const novels = [...(data.novels ?? [])].sort((a, b) => b.changedAt - a.changedAt); // most recently read first
  const { settings } = data;

  const lines = [
    "Nyxa sync",
    `Last saved ${when(data.savedAt)} by ${data.device}`,
    "Only for reading: Nyxa writes over this every sync and syncs from Nyxa sync.json, not from here.",
    "",
    `NOVELS (${novels.length})`,
  ];
  for (const novel of novels) {
    const read = fromRanges(novel.read ?? "").reduce((sum, [first, last]) => sum + last - first + 1, 0);
    lines.push(
      "",
      novel.name,
      `  On: ${novel.chapter === null ? "not started" : novel.chapterName || `chapter ${novel.chapter}`}`,
      `  List: ${novel.list}`,
      ...(novel.read === undefined ? [] : [`  Read: ${read} chapter${read === 1 ? "" : "s"}`]),
      `  Last moved: ${when(novel.changedAt)}${novel.device ? ` on ${novel.device}` : ""}`,
    );
  }
  lines.push(
    "",
    "SETTINGS",
    `  Font: ${settings.font}`,
    `  Font size: ${settings.fontSize}`,
    `  Line height: ${settings.lineHeight}`,
    `  Paragraph gap: ${settings.paragraphGap}`,
    `  Margin: ${settings.margin}`,
    `  Theme: ${settings.theme}`,
    `  Reading mode: ${settings.readingMode}`,
    `  Reading speed: ${settings.wordsPerMinute} words a minute`,
    `  Show time left: ${settings.showTimeLeft ? "yes" : "no"}`,
    `  Hidden lines: ${settings.filters.length + settings.novelFilters.length}`,
    `  Word swaps: ${settings.swaps.length}`,
  );
  return lines.join("\n") + "\n";
}
