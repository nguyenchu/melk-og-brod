import type { PriceMeasure } from './price-measure';
import type { MenyProduct, StoreOffer } from './types';

// Priser fra Open Food Facts Prices (https://prices.openfoodfacts.org), skannet
// inn av frivillige. Lisensen er ODbL: vi må oppgi kilden, og en database vi
// lager av dataene og deler, må også deles under ODbL. Derfor skriver syncen
// dem til en egen fil (open-prices.json) som publiseres under ODbL, og de
// flettes med Kassal-katalogen først her, på brukerens enhet.

export const OPEN_PRICES_LICENSE = 'ODbL-1.0';
export const OPEN_PRICES_SOURCE_URL = 'https://prices.openfoodfacts.org';
export const OPEN_PRICES_LICENSE_URL = 'https://opendatacommons.org/licenses/odbl/1-0/';
export const OPEN_PRICES_ATTRIBUTION =
  'Priser fra Open Food Facts Prices, tilgjengelig under Open Database License (ODbL).';

export type OpenPricesOffer = {
  chain: string;
  price: number;
  regular_price: number | null; // ordinærpris når prisen er et ferskt tilbud
  drop_pct: number | null;
  seen_at: string; // ÅÅÅÅ-MM-DD
};

export type OpenPricesProduct = {
  ean: string;
  name: string;
  brand: string | null;
  image_url: string | null;
  price_measure: PriceMeasure | null;
  offers: OpenPricesOffer[];
};

export type OpenPricesFile = {
  license: string;
  source: string;
  attribution: string;
  computed_at: string;
  since: string;
  products: OpenPricesProduct[];
};

export function isOpenPricesFile(value: unknown): value is OpenPricesFile {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<OpenPricesFile>;
  return (
    typeof v.computed_at === 'string' &&
    Array.isArray(v.products) &&
    v.products.every(
      (p) => !!p && typeof p === 'object' && typeof p.ean === 'string' && Array.isArray(p.offers),
    )
  );
}

const lower = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

function toStoreOffer(o: OpenPricesOffer, measure: PriceMeasure | null | undefined): StoreOffer {
  return {
    chain: o.chain,
    code: null,
    price: o.price,
    drop_pct: o.drop_pct,
    price_measure: measure ?? null,
    unit_price: null,
    seen_at: o.seen_at,
  };
}

// Overskriften følger samme regel som syncen: størst prisfall vinner, ellers
// billigste butikk.
function pickHeadline(offers: OpenPricesOffer[]): OpenPricesOffer {
  const deals = offers.filter((o) => o.drop_pct != null);
  if (deals.length) return deals.reduce((a, b) => ((b.drop_pct ?? 0) > (a.drop_pct ?? 0) ? b : a));
  return offers.reduce((a, b) => (b.price < a.price ? b : a));
}

function withHeadline(
  row: MenyProduct,
  o: OpenPricesOffer,
  measure: PriceMeasure | null | undefined,
): MenyProduct {
  return {
    ...row,
    chain: o.chain,
    current_price: o.price,
    median_30d: o.drop_pct != null ? o.regular_price : null,
    original_price: null,
    price_source: o.drop_pct != null ? 'median' : null,
    drop_pct: o.drop_pct,
    vendor_url: null,
    price_history: null,
    price_measure: measure ?? null,
    unit_price: null,
    campaign_text: null,
    multibuy: null,
    seen_at: o.seen_at,
  };
}

function cheapestOf(stores: StoreOffer[]) {
  return stores.reduce<StoreOffer | null>((a, b) => (!a || b.price < a.price ? b : a), null);
}

/**
 * Fletter Open Prices inn i Kassal-katalogen. Open Prices fyller bare inn
 * kjeder en vare ikke allerede har en Kassal-pris for; Kassal går alltid foran.
 * Varer bare Open Prices har, legges til. Endrer ikke inndataene.
 */
export function mergeOpenPrices(
  products: MenyProduct[],
  file: OpenPricesFile | null,
): MenyProduct[] {
  if (!file?.products.length) return products;
  const byEan = new Map(file.products.map((p) => [p.ean, p]));
  const seen = new Set<string>();

  const merged = products.map((row) => {
    const op = byEan.get(row.ean);
    if (!op) return row;
    seen.add(row.ean);
    const have = new Set((row.stores ?? []).map((s) => lower(s.chain)));
    if (row.chain) have.add(lower(row.chain));
    const extra = op.offers.filter((o) => !have.has(lower(o.chain)));
    if (!extra.length) return row;

    const measure = row.price_measure ?? op.price_measure;
    const stores = [...(row.stores ?? []), ...extra.map((o) => toStoreOffer(o, measure))].sort(
      (a, b) => a.price - b.price,
    );
    const cheapest = cheapestOf(stores);
    let next: MenyProduct = {
      ...row,
      stores,
      cheapest_price: cheapest?.price ?? row.cheapest_price,
      cheapest_chain: cheapest?.chain ?? row.cheapest_chain,
    };

    const best = pickHeadline(extra);
    const rowDrop = row.drop_pct ?? null;
    const takesOver =
      best.drop_pct != null
        ? rowDrop == null || best.drop_pct > rowDrop
        : rowDrop == null && row.current_price != null && best.price < row.current_price;
    if (takesOver) next = withHeadline(next, best, measure);
    return next;
  });

  for (const op of file.products) {
    if (seen.has(op.ean) || !op.offers.length || !op.name) continue;
    const stores = op.offers
      .map((o) => toStoreOffer(o, op.price_measure))
      .sort((a, b) => a.price - b.price);
    const cheapest = cheapestOf(stores);
    const base: MenyProduct = {
      ean: op.ean,
      name: op.name,
      brand: op.brand,
      image_url: op.image_url,
      vendor_url: null,
      chain: null,
      current_price: null,
      median_30d: null,
      original_price: null,
      price_source: null,
      drop_pct: null,
      campaign_text: null,
      cheapest_price: cheapest?.price ?? null,
      cheapest_chain: cheapest?.chain ?? null,
      stores,
      computed_at: file.computed_at,
      price_history: null,
      multibuy: null,
    };
    merged.push(withHeadline(base, pickHeadline(op.offers), op.price_measure));
  }
  return merged;
}

// «3. des.» – dagen en pris fra Open Prices ble sett i butikk.
export function formatSeenDate(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  if (Number.isNaN(d.getTime())) return date;
  return d.toLocaleDateString('nb-NO', { day: 'numeric', month: 'short' });
}
