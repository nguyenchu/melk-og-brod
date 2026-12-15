import { describe, expect, it } from 'vitest';
import { dropAgainstMedian, median } from './median.js';

describe('median', () => {
  it('gir null for tom liste', () => expect(median([])).toBeNull());
  it('tar midtverdien ved oddetall', () => expect(median([9, 1, 5])).toBe(5));
  it('snitter de to midterste ved partall', () => expect(median([4, 1, 2, 10])).toBe(3));
  it('endrer ikke inputlisten', () => {
    const v = [3, 1, 2];
    median(v);
    expect(v).toEqual([3, 1, 2]);
  });
  it('tåler noen få tilbudsdager bedre enn snitt', () => {
    expect(median([30, 30, 30, 30, 30, 15, 15])).toBe(30);
  });
});

describe('dropAgainstMedian', () => {
  const normal = [30, 30, 30, 30, 30, 30];

  it('regner prisfall mot butikkens egen median', () => {
    expect(dropAgainstMedian([...normal, 24], 24, 4, 85)).toEqual({ median: 30, dropPct: 20 });
  });
  it('gir ikke prisfall når prisen er lik eller over medianen', () => {
    expect(dropAgainstMedian([...normal, 30], 30, 4, 85).dropPct).toBeNull();
    expect(dropAgainstMedian([...normal, 35], 35, 4, 85).dropPct).toBeNull();
  });
  it('stoler ikke på medianen med for få punkter', () => {
    expect(dropAgainstMedian([30, 30, 20], 20, 4, 85)).toEqual({ median: null, dropPct: null });
  });
  it('kutter urealistiske fall på maxDropPct eller mer', () => {
    const prices = [100, 100, 100, 100, 10];
    expect(dropAgainstMedian(prices, 10, 4, 85).dropPct).toBeNull();
    expect(dropAgainstMedian(prices, 10, 4, 95).dropPct).toBe(90);
  });
  it('avrunder til to desimaler', () => {
    expect(dropAgainstMedian([30, 30, 30, 30, 29], 29, 4, 85)).toEqual({
      median: 30,
      dropPct: 3.33,
    });
  });
});
