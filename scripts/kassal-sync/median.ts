export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Butikkens egen normalpris (median) og prisfallet nåprisen har mot den.
 * `prices` er historikken i vinduet inkludert nåprisen. Har vi færre enn
 * `minPoints` punkter stoler vi ikke på medianen (median = null, drop = null).
 * Fall på `maxDropPct` eller mer kuttes, siden de nesten alltid er artefakter.
 */
export function dropAgainstMedian(
  prices: number[],
  price: number,
  minPoints: number,
  maxDropPct: number,
): { median: number | null; dropPct: number | null } {
  const med = prices.length >= minPoints ? median(prices) : null;
  let dropPct: number | null = null;
  if (med && med > price) {
    const pct = round2(((med - price) / med) * 100);
    if (pct < maxDropPct) dropPct = pct;
  }
  return { median: med != null ? round2(med) : null, dropPct };
}
