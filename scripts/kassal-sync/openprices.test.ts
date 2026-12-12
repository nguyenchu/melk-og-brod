import { describe, expect, it } from 'vitest';
import {
  buildOpenPricesFile,
  chainForLocation,
  latestPerChain,
  toOpenPrice,
  type OpenPrice,
} from './openprices.js';

describe('chainForLocation', () => {
  it('bruker OSM-merket og appens kjedenavn', () => {
    expect(chainForLocation({ osm_brand: 'Rema 1000' })).toBe('REMA 1000');
    expect(chainForLocation({ osm_brand: 'Kiwi' })).toBe('KIWI');
    expect(chainForLocation({ osm_brand: 'Extra' })).toBe('Coop Extra');
    expect(chainForLocation({ osm_brand: 'Obs' })).toBe('Coop Obs');
  });

  it('faller tilbake på starten av butikknavnet', () => {
    expect(chainForLocation({ osm_brand: null, osm_name: 'Coop Marked Fjelli' })).toBe('Coop Marked');
    expect(chainForLocation({ osm_name: 'Kiwi Danmarksplass' })).toBe('KIWI');
  });

  it('dropper butikker som ikke er matkjeder', () => {
    expect(chainForLocation({ osm_brand: 'Circle K' })).toBeNull();
    expect(chainForLocation({ osm_name: 'Extrakaffe' })).toBeNull();
  });
});

describe('toOpenPrice', () => {
  const base = {
    product_code: '7050122120929',
    type: 'PRODUCT',
    price: 27.9,
    currency: 'NOK',
    date: '2026-12-08',
    location: { osm_brand: 'Rema 1000' },
    product: { product_name: 'Tortilla', product_quantity: 140, product_quantity_unit: 'g' },
  };

  it('tar med tilbud med ordinærpris', () => {
    const p = toOpenPrice({ ...base, price_is_discounted: true, price_without_discount: 34.9 });
    expect(p).toMatchObject({ chain: 'REMA 1000', price: 27.9, regular_price: 34.9, weight: 140 });
  });

  it('hopper over kilopriser, andre valutaer og ukjente kjeder', () => {
    expect(toOpenPrice({ ...base, price_per: 'KILOGRAM' })).toBeNull();
    expect(toOpenPrice({ ...base, currency: 'SEK' })).toBeNull();
    expect(toOpenPrice({ ...base, location: { osm_brand: 'Shell' } })).toBeNull();
    expect(toOpenPrice({ ...base, product_code: null })).toBeNull();
  });
});

describe('latestPerChain', () => {
  const p = (over: Partial<OpenPrice>): OpenPrice => ({
    ean: '7050122120929',
    chain: 'KIWI',
    price: 30,
    regular_price: null,
    date: '2026-12-10',
    name: 'Tortilla',
    brand: null,
    image_url: null,
    weight: null,
    weight_unit: null,
    ...over,
  });
  const now = new Date('2026-12-12T12:00:00Z').getTime();

  it('beholder nyeste pris per kjede', () => {
    const out = latestPerChain(
      [p({ date: '2026-12-01', price: 20 }), p({ date: '2026-12-10', price: 30 }), p({ chain: 'REMA 1000' })],
      now,
      7,
    );
    const list = out.get('7050122120929')!;
    expect(list).toHaveLength(2);
    expect(list.find((x) => x.chain === 'KIWI')?.price).toBe(30);
  });

  it('gjør et gammelt tilbud om til ordinærpris', () => {
    const out = latestPerChain([p({ date: '2026-11-25', price: 20, regular_price: 30 })], now, 7);
    expect(out.get('7050122120929')![0]).toMatchObject({ price: 30, regular_price: null });
  });

  it('beholder et ferskt tilbud', () => {
    const out = latestPerChain([p({ date: '2026-12-09', price: 20, regular_price: 30 })], now, 7);
    expect(out.get('7050122120929')![0]).toMatchObject({ price: 20, regular_price: 30 });
  });
});

describe('buildOpenPricesFile', () => {
  const now = new Date('2026-12-12T12:00:00Z').getTime();
  const base: OpenPrice = {
    ean: '7050122120929',
    chain: 'REMA 1000',
    price: 20,
    regular_price: 30,
    date: '2026-12-10',
    name: 'Tortilla',
    brand: 'Maarud',
    image_url: null,
    weight: 140,
    weight_unit: 'g',
  };

  it('merker fila med ODbL og regner ut prisfall', () => {
    const file = buildOpenPricesFile([base, { ...base, chain: 'KIWI', regular_price: null, price: 25 }], {
      now,
      since: '2026-11-12',
      offerMaxAgeDays: 7,
      maxDropPct: 85,
    });
    expect(file.license).toBe('ODbL-1.0');
    expect(file.source).toBe('https://prices.openfoodfacts.org');
    expect(file.products).toHaveLength(1);
    const [p] = file.products;
    expect(p.price_measure).toMatchObject({ amount: 0.14, unit: 'kg' });
    expect(p.offers).toEqual([
      { chain: 'REMA 1000', price: 20, regular_price: 30, drop_pct: 33.33, seen_at: '2026-12-10' },
      { chain: 'KIWI', price: 25, regular_price: null, drop_pct: null, seen_at: '2026-12-10' },
    ]);
  });

  it('dropper varer uten navn', () => {
    const file = buildOpenPricesFile([{ ...base, name: null }], {
      now,
      since: '2026-11-12',
      offerMaxAgeDays: 7,
      maxDropPct: 85,
    });
    expect(file.products).toHaveLength(0);
  });
});
