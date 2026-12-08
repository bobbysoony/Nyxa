import type { SyncFile } from "./drive";
import { fromRanges } from "./ticks";
import { preferences, preferenceLabels } from "./look";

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
  lines.push("", "SETTINGS");

  for (const key of preferences) {
    const value = settings[key];
    if (value === undefined || Array.isArray(value)) continue; // the fixes get counted below

    let display = String(value);
    if (key === "wordsPerMinute") display = `${value} words a minute`;
    if (typeof value === "boolean") display = value ? "yes" : "no";
    lines.push(`  ${preferenceLabels[key]}: ${display}`);
  }

  if (settings.filters || settings.novelFilters) {
    const count = (settings.filters?.length ?? 0) +
      (settings.novelFilters?.length ?? 0);
    lines.push(`  Hidden lines: ${count}`);
  }
  if (settings.swaps) {
    lines.push(`  Word swaps: ${settings.swaps.length}`);
    for (const swap of settings.swaps) {
      lines.push(`    "${swap.find}" → ${swap.replace === "" ? "(deleted)" : `"${swap.replace}"`}`);
    }
  }
  return lines.join("\n") + "\n";
}
