// Keeps the last few chapters' text in memory, and gets the next one while you're still reading this one.
// Only in memory: Download is the only thing that saves chapters.
const KEEP = 3;

export function chapterCache(getText: (index: number) => Promise<string | null>, total: number) {
  // the promise and not the text, so a chapter that's already on its way never gets asked for twice
  const texts = new Map<number, Promise<string | null>>();
  let last = 0;

  function get(index: number) {
    const known = texts.get(index);
    if (known) return known;

    const text = getText(index);
    texts.set(index, text);
    // a chapter that didn't load gets forgotten, so opening it tries again
    const forget = () => {
      if (texts.get(index) === text) texts.delete(index);
    };
    text.then((found) => found === null && forget(), forget);
    // a Map remembers the order things went in, so the first one is the oldest
    if (texts.size > KEEP) texts.delete(texts.keys().next().value!);
    return text;
  }

  return async function open(index: number) {
    // not when you go back up, or Scroll mode would fetch chapters you've already had
    const ahead = index >= last && index + 1 < total;
    last = index;
    const text = await get(index);
    // if this one fails nobody sees it, it only counts once you really open it
    if (ahead) get(index + 1).catch(() => {});
    return text;
  };
}
