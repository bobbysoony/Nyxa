// One novel's place, the way it goes in the sync file. Ids are different on every device,
// so a novel is matched by its source and path instead, those are the same everywhere
export type NovelPlace = {
  source: string;
  path: string;
  name: string;
  chapter: number | null;
  // Sent by the device that read it, because the other device may not have that chapter in its list yet.
  // Missing in older files, null when the chapter isn't in this device's list
  chapterName?: string | null;
  paragraph: number;
  list: string;
  changedAt: number;
  device?: string; // the device that moved it there. Missing in files saved before 26d's fixes
  read?: string; // read ticks as ranges, like "1-120,125" (see ticks.ts). Missing in files saved before 26d3b
};

export const keyOf = (place: NovelPlace) => `${place.source} ${place.path}`;

// Is a further along than b? Chapter first, then paragraph
function further(a: NovelPlace, b: NovelPlace) {
  if (a.chapter === null) return false;
  if (b.chapter === null) return true;
  return a.chapter > b.chapter || (a.chapter === b.chapter && a.paragraph > b.paragraph);
}

// This device moved within 5 minutes of the other one's place: you just switched devices and
// scrolled before the sync landed, so the other device's further place wins without asking
const SWITCH_GAP = 5 * 60 * 1000;

// Newest wins, one novel at a time. take = the ones this device should copy,
// file = what goes back in Drive, which keeps novels this device doesn't have so they aren't lost.
// ahead = the other device is further along but older, like a PC you touched before it synced.
// Neither wins on its own there: Drive keeps theirs and the person gets asked. keepMine = ones they said Stay to
export function mergePlaces(mine: NovelPlace[], theirs: NovelPlace[], keepMine = new Set<string>()) {
  const file = new Map(theirs.map((place) => [keyOf(place), place]));
  const take: NovelPlace[] = [];
  const ahead: NovelPlace[] = [];
  let changed = false;
  for (const place of mine) {
    const other = file.get(keyOf(place));
    if (other && other.changedAt > place.changedAt) take.push(other);
    else if (other && other.changedAt < place.changedAt && further(other, place) && !keepMine.has(keyOf(place))) {
      if (place.changedAt - other.changedAt < SWITCH_GAP) take.push(other);
      else ahead.push(other);
    } else if (other?.changedAt !== place.changedAt) {
      file.set(keyOf(place), place);
      changed = true;
    }
    // the same place on both: Drive's copy stays, so it keeps the name of the device that really moved it
  }
  return { take, ahead, changed, file: [...file.values()] };
}

// Novels in the sync file that this device doesn't have yet, like one you added on your phone
export function missingHere(mine: NovelPlace[], file: NovelPlace[]) {
  const here = new Set(mine.map(keyOf));
  return file.filter((place) => !here.has(keyOf(place)));
}
