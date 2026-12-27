// Read ticks go in the sync file as ranges, like "1-120,125,130-131".
// A novel you're 1,900 chapters into is "1-1900", not 1,900 numbers

export function toRanges(numbers: number[]) {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < sorted.length; i++) {
    // keep going while the next number follows on, write the range out when it stops
    if (sorted[i + 1] === sorted[i] + 1) continue;
    parts.push(sorted[start] === sorted[i] ? `${sorted[i]}` : `${sorted[start]}-${sorted[i]}`);
    start = i + 1;
  }
  return parts.join(",");
}

export function fromRanges(text: string): [number, number][] {
  if (!text) return [];
  return text.split(",").map((part) => {
    const [first, last = first] = part.split("-").map(Number);
    return [first, last];
  });
}

// Both devices' ticks in one list, for when both read the same novel while apart.
// An older file has no ticks (undefined), then it's just the other side's
export function joinTicks(a?: string, b?: string) {
  if (a === undefined || b === undefined) return a ?? b;
  const numbers: number[] = [];
  for (const [first, last] of [...fromRanges(a), ...fromRanges(b)]) {
    for (let n = first; n <= last; n++) numbers.push(n);
  }
  return toRanges(numbers);
}
