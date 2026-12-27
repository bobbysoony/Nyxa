import { useRef, useState } from "react";
import type { Settings } from "../../settings";
import { applySwaps, hideMyFilters } from "../../reading/clean";

// Your swapped words and hidden lines: making one from the words you selected, and putting them on the page
export function useTextFixes(settings: Settings, onSettingsChange: (settings: Settings) => void) {
  const fixKeyRef = useRef<string | null>(null); // what your fixes point at: the novel's key, or the EPUB's
  const fixesRef = useRef(""); // the fixes that are on the page now, as text so they can be compared
  const [picked, setPicked] = useState("");
  const [hiding, setHiding] = useState<{ everywhere: boolean } | null>(null);

  // Your swaps and hidden lines, right on the page: no reload, so a change shows instantly.
  // Only the whole library ones plus this novel's or book's own, another one's stay out.
  // It gets the settings handed to it, the Reader's load listener is made once and would be stuck on old ones
  function applyMyFixes(doc: Document, fixes: Settings) {
    const key = fixKeyRef.current;
    if (key === null) return;
    applySwaps(doc, fixes.swaps.filter((swap) => swap.novel === undefined || swap.novel === key));
    hideMyFilters(doc, [...fixes.filters, ...fixes.novelFilters.filter((f) => f.novel === key).map((f) => f.find)]);
  }

  // Only when a fix really changed, or every step of a slider would go through all the words again.
  // What's in them and not the lists themselves, a sync makes new lists with the same fixes in
  function updateFixes(pages: { doc: Document }[], settings: Settings) {
    const fixes = JSON.stringify([settings.swaps, settings.filters, settings.novelFilters]);
    if (fixes === fixesRef.current) return;
    fixesRef.current = fixes;
    for (const { doc } of pages) applyMyFixes(doc, settings);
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

  return { fixKeyRef, picked, setPicked, hiding, setHiding, applyMyFixes, updateFixes, hideLines, swapWords };
}
