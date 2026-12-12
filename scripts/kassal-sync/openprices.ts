// Tynn klient mot Open Food Facts Prices (https://prices.openfoodfacts.org).
// Åpne data (ODbL), ingen nøkkel. Prisene er skannet inn av frivillige fra
// prislapper og kvitteringer, så de er spredte, men dekker kjeder Kassal ikke
// lenger oppdaterer (REMA, Coop, KIWI).

import { measureFromMetadata } from '../../lib/price-measure.js';
import {
  OPEN_PRICES_ATTRIBUTION,
  OPEN_PRICES_LICENSE,
  OPEN_PRICES_SOURCE_URL,
  type OpenPricesFile,
  type OpenPricesProduct,
} from '../../lib/open-prices.js';

const BASE = 'https://prices.openfoodfacts.org/api/v1';
const PAGE_SIZE = 100;
const MAX_PAGES = Number(process.env.OPEN_PRICES_MAX_PAGES ?? 100);

export interface OpenPricesItem {
  product_code?: string | null;
  type?: string | null;
  price?: number | null;
  price_is_discounted?: boolean | null;
  price_without_discount?: number | null;
  price_per?: string | null;
  currency?: string | null;
  date?: string | null;
  product?: {
    product_name?: string | null;
    brands?: string | null;
    image_url?: string | null;
    product_quantity?: number | null;
    product_quantity_unit?: string | null;
  } | null;
  location?: {
    osm_brand?: string | null;
    osm_name?: string | null;
  } | null;
}

// Én observert pris i én kjede, klar til å flettes med Kassal-dataene.
export type OpenPrice = {
  ean: string;
  chain: string;
  price: number;
  regular_price: number | null; // ordinærpris når prisen var et tilbud
  date: string; // ÅÅÅÅ-MM-DD
  name: string | null;
  brand: string | null;
  image_url: string | null;
  weight: number | null;
  weight_unit: string | null;
};

// OSM-merkenavn → kjedenavnet appen bruker (samme som Kassal der de finnes).
// Kun rene matbutikk-kjeder; alt annet (bensinstasjoner, apotek …) droppes.
const CHAIN_BY_BRAND: [string, string][] = [
  ['rema 1000', 'REMA 1000'],
  ['rema', 'REMA 1000'],
  ['kiwi', 'KIWI'],
  ['coop extra', 'Coop Extra'],
  ['extra', 'Coop Extra'],
  ['coop mega', 'Coop Mega'],
  ['mega', 'Coop Mega'],
  ['coop prix', 'Coop Prix'],
  ['prix', 'Coop Prix'],
  ['coop obs', 'Coop Obs'],
  ['obs', 'Coop Obs'],
  ['coop marked', 'Coop Marked'],
  ['eurospar', 'SPAR'],
  ['spar', 'SPAR'],
  ['meny', 'Meny'],
  ['joker', 'Joker'],
  ['bunnpris', 'Bunnpris'],
  ['gigaboks', 'Gigaboks'],
  ['matkroken', 'Matkroken'],
  ['nærbutikken', 'Nærbutikken'],
  ['jacobs', 'Jacobs'],
  ['fudi', 'FUDI'],
];

const norm = (s: string) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

/** Kjeden for en OSM-butikk: merkenavnet først, ellers starten av butikknavnet. */
export function chainForLocation(
  location: OpenPricesItem['location'],
): string | null {
  const brand = location?.osm_brand ? norm(location.osm_brand) : null;
  if (brand) {
    const hit = CHAIN_BY_BRAND.find(([key]) => brand === key);
    if (hit) return hit[1];
  }
  const name = location?.osm_name ? norm(location.osm_name) : null;
  if (name) {
    const hit = CHAIN_BY_BRAND.find(([key]) => name === key || name.startsWith(`${key} `));
    if (hit) return hit[1];
  }
  return null;
}

/** Gjør ett API-element om til en OpenPrice, eller null hvis vi ikke kan bruke det. */
export function toOpenPrice(item: OpenPricesItem): OpenPrice | null {
  const ean = item.product_code?.trim();
  if (!ean || !/^\d{8,14}$/.test(ean)) return null;
  if (item.type && item.type !== 'PRODUCT') return null;
  if (item.currency && item.currency !== 'NOK') return null;
  // Kilopriser (løsvekt) har ingen kjent mengde – hopp over heller enn å vise feil.
  if (item.price_per && item.price_per !== 'UNIT') return null;
  const price = item.price;
  if (typeof price !== 'number' || !(price > 0) || !item.date) return null;
  const chain = chainForLocation(item.location);
  if (!chain) return null;
  const regular =
    item.price_is_discounted && typeof item.price_without_discount === 'number' &&
    item.price_without_discount > price
      ? item.price_without_discount
      : null;
  return {
    ean,
    chain,
    price,
    regular_price: regular,
    date: item.date.slice(0, 10),
    name: item.product?.product_name?.trim() || null,
    brand: item.product?.brands?.split(',')[0]?.trim() || null,
    image_url: item.product?.image_url ?? null,
    weight: item.product?.product_quantity ?? null,
    weight_unit: item.product?.product_quantity_unit ?? null,
  };
}

/** Alle norske priser registrert fra og med `since` (ÅÅÅÅ-MM-DD). */
export async function fetchNorwegianPrices(since: string): Promise<OpenPrice[]> {
  const out: OpenPrice[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = new URL(`${BASE}/prices`);
    url.searchParams.set('location__osm_address_country_code', 'NO');
    url.searchParams.set('date__gte', since);
    url.searchParams.set('order_by', '-date');
    url.searchParams.set('size', String(PAGE_SIZE));
    url.searchParams.set('page', String(page));
    const res = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'matkupp-sync/1.0' },
    });
    if (!res.ok) throw new Error(`Open Prices ${res.status}: ${await res.text()}`);
    const body = (await res.json()) as { items?: OpenPricesItem[]; pages?: number };
    for (const item of body.items ?? []) {
      const p = toOpenPrice(item);
      if (p) out.push(p);
    }
    if (!body.items?.length || (body.pages != null && page >= body.pages)) break;
  }
  return out;
}

/**
 * Ett prispunkt per (EAN, kjede): det nyeste, og ved samme dag det billigste.
 * Et tilbud eldre enn `offerMaxAgeDays` har trolig gått ut – da brukes
 * ordinærprisen i stedet, uten tilbudsmerking.
 */
export function latestPerChain(
  prices: OpenPrice[],
  now: number,
  offerMaxAgeDays: number,
): Map<string, OpenPrice[]> {
  const best = new Map<string, OpenPrice>();
  for (const p of prices) {
    const key = `${p.ean}|${p.chain}`;
    const cur = best.get(key);
    if (!cur || p.date > cur.date || (p.date === cur.date && p.price < cur.price)) {
      best.set(key, p);
    }
  }
  const byEan = new Map<string, OpenPrice[]>();
  for (let p of best.values()) {
    const ageDays = (now - new Date(p.date).getTime()) / 86_400_000;
    if (p.regular_price != null && ageDays > offerMaxAgeDays) {
      p = { ...p, price: p.regular_price, regular_price: null };
    }
    const list = byEan.get(p.ean);
    if (list) list.push(p);
    else byEan.set(p.ean, [p]);
  }
  return byEan;
}

/**
 * Lager innholdet i open-prices.json: én vare per EAN med siste pris per kjede.
 * Fila bygger bare på Open Prices-data og publiseres under ODbL.
 */
export function buildOpenPricesFile(
  prices: OpenPrice[],
  opts: { now: number; since: string; offerMaxAgeDays: number; maxDropPct: number },
): OpenPricesFile {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const products: OpenPricesProduct[] = [];
  for (const [ean, list] of latestPerChain(prices, opts.now, opts.offerMaxAgeDays)) {
    const name = list.find((p) => p.name)?.name;
    if (!name) continue; // uten navn kan appen ikke vise varen
    const sample = list.find((p) => p.weight != null) ?? list[0];
    products.push({
      ean,
      name,
      brand: list.find((p) => p.brand)?.brand ?? null,
      image_url: list.find((p) => p.image_url)?.image_url ?? null,
      price_measure: measureFromMetadata({
        name,
        ean,
        weight: sample.weight,
        weight_unit: sample.weight_unit,
      }),
      offers: list
        .map((p) => {
          let drop: number | null = null;
          if (p.regular_price != null) {
            const pct = round2(((p.regular_price - p.price) / p.regular_price) * 100);
            if (pct > 0 && pct < opts.maxDropPct) drop = pct;
          }
          return {
            chain: p.chain,
            price: p.price,
            regular_price: drop != null ? p.regular_price : null,
            drop_pct: drop,
            seen_at: p.date,
          };
        })
        .sort((a, b) => a.price - b.price),
    });
  }
  return {
    license: OPEN_PRICES_LICENSE,
    source: OPEN_PRICES_SOURCE_URL,
    attribution: OPEN_PRICES_ATTRIBUTION,
    computed_at: new Date(opts.now).toISOString(),
    since: opts.since,
    products,
  };
}
