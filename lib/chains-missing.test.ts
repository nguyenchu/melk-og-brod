import { describe, expect, it } from 'vitest';
import { chainsMissingPrice, storeBelongsToChain } from './chains';

describe('chainsMissingPrice', () => {
  it('lister de store kjedene uten pris', () => {
    expect(chainsMissingPrice([{ chain: 'Meny', price: 20 }])).toEqual([
      'REMA 1000',
      'KIWI',
      'Coop Extra',
    ]);
  });
  it('regner Extra som Coop Extra og ser bort fra store uten pris', () => {
    expect(
      chainsMissingPrice([
        { chain: 'extra', price: 19.9 },
        { chain: 'KIWI', price: 21 },
        { chain: 'REMA 1000', price: null },
      ]),
    ).toEqual(['REMA 1000']);
  });
  it('gir tom liste når alle har pris', () => {
    expect(
      chainsMissingPrice([
        { chain: 'REMA 1000', price: 1 },
        { chain: 'KIWI', price: 1 },
        { chain: 'Coop Extra', price: 1 },
      ]),
    ).toEqual([]);
  });
});

describe('storeBelongsToChain', () => {
  it('kjenner igjen butikker i kjeden', () => {
    expect(storeBelongsToChain('Rema 1000 Kokstad', 'REMA 1000')).toBe(true);
    expect(storeBelongsToChain('Extra Lagunen', 'Coop Extra')).toBe(true);
    expect(storeBelongsToChain('Kiwi Skårersletta', 'KIWI')).toBe(true);
  });
  it('avviser butikker i andre kjeder', () => {
    expect(storeBelongsToChain('Kiwi Skårersletta', 'REMA 1000')).toBe(false);
  });
});
