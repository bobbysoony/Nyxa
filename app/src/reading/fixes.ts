import type { Settings } from "../settings";
import { getNovel } from "../db/novelsDb";

// Fixes made before 26d4b point at a novel by this device's id, and the same novel has another id on your phone.
// This swaps each id for "source path" once. Returns null when there's nothing to swap
export async function upgradeFixes(settings: Settings): Promise<Settings | null> {
  type Old = { novelId?: number };
  const old = [...settings.swaps, ...settings.novelFilters].filter((fix) => (fix as Old).novelId !== undefined);
  if (old.length === 0) return null;

  const keys = new Map<number, string>();
  for (const fix of old) {
    const id = (fix as Old).novelId!;
    const novel = keys.has(id) ? null : await getNovel(id);
    if (novel) keys.set(id, `${novel.source} ${novel.path}`);
  }

  // a fix for a novel you've since removed can't show anywhere, so it goes
  function upgrade<T extends { novel?: string }>(fix: T) {
    const { novelId, ...rest } = fix as T & Old;
    if (novelId === undefined) return rest as T;
    const novel = keys.get(novelId);
    return novel ? ({ ...rest, novel } as T) : null;
  }

  return {
    ...settings,
    swaps: settings.swaps.map(upgrade).filter((swap) => swap !== null),
    novelFilters: settings.novelFilters.map(upgrade).filter((hide) => hide !== null),
  };
}
