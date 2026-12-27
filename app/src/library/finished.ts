// Which chapters you finished by moving from one to another: the one before, if you went to the next one.
// Scrolling only tells Nyxa where you are once you stop, so one long scroll can go past a few chapters.
// Those all count. A jump from Contents doesn't, you didn't read what's in between
export function finishedChapters(previous: number | null, current: number, scrolled: boolean): number[] {
  if (previous === null || current <= previous) return [];
  if (!scrolled && current !== previous + 1) return [];
  return Array.from({ length: current - previous }, (_, i) => previous + i);
}
