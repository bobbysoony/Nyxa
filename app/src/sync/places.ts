import { joinTicks } from "./ticks";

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
  device?: string; // the device that moved it there. Missing in older sync files
  read?: string; // read ticks as ranges, like "1-120,125" (see ticks.ts). Missing in older sync files
};

export const keyOf = (place: { source: string; path: string }) => `${place.source} ${place.path}`;

// Is a further along than b? Chapter first, then paragraph
export function further(a: NovelPlace, b: NovelPlace) {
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
// Neither wins on its own there: Drive keeps theirs and the person gets asked. keepMine = ones they said Stay to.
// lastSynced = when this device last synced. joined = places whose ticks got both devices' ticks in a clash
export function mergePlaces(mine: NovelPlace[], theirs: NovelPlace[], keepMine = new Set<string>(), lastSynced = 0) {
  const file = new Map(theirs.map((place) => [keyOf(place), place]));
  const take: NovelPlace[] = [];
  const ahead: NovelPlace[] = [];
  const joined: NovelPlace[] = [];
  let changed = false;
  for (let place of mine) {
    let other = file.get(keyOf(place));
    // Drive's place is this device's own older one: you just scrolled back, so newest wins
    const fromHere = other?.device !== undefined && other.device === place.device;
    // A clash: both devices moved this novel since this one last synced (one was offline, or sync was off).
    // Newest wins could throw away the place that's further along, so the ticks from both are kept,
    // and the further place is never dropped without asking
    if (other && lastSynced > 0 && place.changedAt > lastSynced && other.changedAt > lastSynced) {
      const read = joinTicks(place.read, other.read);
      const before = other.read;
      place = { ...place, read };
      other = { ...other, read };
      joined.push(place);
      // theirs is newer but this one is further: Drive gets this one, and the other device gets asked Go or Stay
      if (other.changedAt > place.changedAt && further(place, other)) {
        file.set(keyOf(place), place);
        changed = true;
        continue;
      }
      // the rest goes the normal way below, Drive just gets the joined ticks too
      if (read !== before) {
        file.set(keyOf(place), other);
        changed = true;
      }
    }
    if (other && other.changedAt > place.changedAt) take.push(other);
    else if (other && !fromHere && other.changedAt < place.changedAt && further(other, place) && !keepMine.has(keyOf(place))) {
      if (place.changedAt - other.changedAt < SWITCH_GAP) take.push(other);
      else ahead.push(other);
    } else if (other?.changedAt !== place.changedAt) {
      file.set(keyOf(place), place);
      changed = true;
    }
    // the same place on both: Drive's copy stays, so it keeps the name of the device that really moved it
  }
  return { take, ahead, joined, changed, file: [...file.values()] };
}

// Novels in the sync file that this device doesn't have yet, like one you added on your phone
export function missingHere(mine: NovelPlace[], file: NovelPlace[]) {
  const here = new Set(mine.map(keyOf));
  return file.filter((place) => !here.has(keyOf(place)));
}
