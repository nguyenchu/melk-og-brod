import { describe, expect, it } from 'vitest';
import { formatSeenDate, isOpenPricesFile, mergeOpenPrices, type OpenPricesFile, type OpenPricesProduct } from './open-prices';
import type { MenyProduct } from './types';

const kassalRow = (over: Partial<MenyProduct> = {}): MenyProduct => ({
  ean: '7038010000058',
  name: 'Kokt skinke',
  brand: null,
  image_url: null,
  vendor_url: 'https://meny.no/varer/skinke',
  chain: 'Meny',
  current_price: 39.9,
  median_30d: null,
  original_price: null,
  price_source: null,
  drop_pct: null,
  campaign_text: null,
  cheapest_price: 39.9,
  cheapest_chain: 'Meny',
  stores: [{ chain: 'Meny', code: 'MENY_NO', price: 39.9, drop_pct: null }],
  computed_at: '2026-12-12T02:00:00Z',
  price_history: [{ date: '2026-12-01', price: 39.9 }],
  ...over,
});

const opProduct = (offers: OpenPricesProduct['offers'], over: Partial<OpenPricesProduct> = {}) => ({
  ean: '7038010000058',
  name: 'Kokt skinke 100g',
  brand: null,
  image_url: null,
  price_measure: null,
  offers,
  ...over,
});

const file = (products: OpenPricesProduct[]): OpenPricesFile => ({
  license: 'ODbL-1.0',
  source: 'https://prices.openfoodfacts.org',
  attribution: 'x',
  computed_at: '2026-12-12T02:00:00Z',
  since: '2026-11-12',
  products,
});

const rema = (price: number, drop: number | null = null, regular: number | null = null) => ({
  chain: 'REMA 1000',
  price,
  regular_price: regular,
  drop_pct: drop,
  seen_at: '2026-12-10',
});

describe('mergeOpenPrices', () => {
  it('gir samme liste tilbake uten fil', () => {
    const products = [kassalRow()];
    expect(mergeOpenPrices(products, null)).toBe(products);
    expect(mergeOpenPrices(products, file([]))).toBe(products);
  });

  it('legger til en kjede Kassal mangler, og billigst følger med', () => {
    const [row] = mergeOpenPrices([kassalRow()], file([opProduct([rema(34.9)])]));
    expect(row.stores?.map((s) => s.chain)).toEqual(['REMA 1000', 'Meny']);
    expect(row.stores?.[0]).toMatchObject({ seen_at: '2026-12-10', code: null });
    expect(row).toMatchObject({ cheapest_chain: 'REMA 1000', cheapest_price: 34.9 });
  });

  it('lar Kassal gå foran når begge har samme kjede', () => {
    const products = [kassalRow()];
    const out = mergeOpenPrices(products, file([opProduct([{ ...rema(20), chain: 'Meny' }])]));
    expect(out[0]).toBe(products[0]);
  });

  it('gjør et tilbud fra Open Prices til overskrift når Kassal ikke har tilbud', () => {
    const [row] = mergeOpenPrices([kassalRow()], file([opProduct([rema(24.9, 37.6, 39.9)])]));
    expect(row).toMatchObject({
      chain: 'REMA 1000',
      current_price: 24.9,
      median_30d: 39.9,
      drop_pct: 37.6,
      price_source: 'median',
      vendor_url: null,
      price_history: null,
      seen_at: '2026-12-10',
    });
  });

  it('beholder et større Kassal-tilbud som overskrift', () => {
    const products = [kassalRow({ drop_pct: 50, median_30d: 79.8, price_source: 'median' })];
    const [row] = mergeOpenPrices(products, file([opProduct([rema(24.9, 20, 31.1)])]));
    expect(row).toMatchObject({ chain: 'Meny', drop_pct: 50 });
    expect(row.stores).toHaveLength(2);
  });

  it('legger til varer bare Open Prices har', () => {
    const out = mergeOpenPrices(
      [kassalRow()],
      file([opProduct([rema(19.9)], { ean: '7040110000017', name: 'Lettmelk' })]),
    );
    expect(out).toHaveLength(2);
    expect(out[1]).toMatchObject({
      ean: '7040110000017',
      name: 'Lettmelk',
      chain: 'REMA 1000',
      current_price: 19.9,
      drop_pct: null,
      cheapest_chain: 'REMA 1000',
    });
  });
});

describe('isOpenPricesFile', () => {
  it('godtar en gyldig fil og avviser søppel', () => {
    expect(isOpenPricesFile(file([]))).toBe(true);
    expect(isOpenPricesFile({ products: 'x' })).toBe(false);
    expect(isOpenPricesFile(null)).toBe(false);
  });
});

describe('formatSeenDate', () => {
  it('viser dag og måned', () => {
    expect(formatSeenDate('2026-12-03')).toMatch(/3\.?\s*des/);
  });
  it('returnerer teksten uendret når datoen er ugyldig', () => {
    expect(formatSeenDate('ukjent')).toBe('ukjent');
  });
});
