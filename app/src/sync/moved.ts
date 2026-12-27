import { load } from "@tauri-apps/plugin-store";
import { keyOf, type NovelPlace } from "./places";

// Novels you moved to another site: the old "source path" and when you moved it.
// Without this list, Drive would hand the old one straight back on the next sync
export type Moved = Record<string, number>;

export async function rememberMove(from: { source: string; path: string }) {
  const store = await load("nyxa.json");
  await store.set("moved", { ...(await store.get<Moved>("moved")), [`${from.source} ${from.path}`]: Date.now() });
}

// Both devices' lists in one. If they both moved the same novel, the later time counts
export function joinMoved(a: Moved = {}, b: Moved = {}): Moved {
  const all = { ...a };
  for (const [key, at] of Object.entries(b)) all[key] = Math.max(at, all[key] ?? 0);
  return all;
}

// Leaves out the moved ones. A place newer than the move stays, that means you moved it back
export function notMoved(places: NovelPlace[], moved: Moved) {
  return places.filter((place) => place.changedAt > (moved[keyOf(place)] ?? -1));
}

// Every site writes names a bit differently (’ or ', big or small letters), so only letters and numbers count
export function sameName(a: string, b: string) {
  const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return plain(a) === plain(b);
}
