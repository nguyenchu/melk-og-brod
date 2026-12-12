/**
 * Kassal-sync → Supabase.
 *
 * Henter dagligvarepriser på tvers av ALLE kjeder fra Kassal.app, regner ut
 * "ekte tilbud" (nåpris under normalpris/median), denormaliserer til én rad per
 * EAN med prissammenligning på tvers av butikker, og pusher til Supabase.
 *
 * Erstatter den gamle Meny-skraperen (scripts/deal-finder).
 *
 * Kjør:
 *   export KASSAL_API_TOKEN=...
 *   export SUPABASE_URL=https://xxxx.supabase.co
 *   export SUPABASE_SERVICE_ROLE_KEY=...
 *   npx tsx sync.ts            # full sync + push
 *   DRY_RUN=1 npx tsx sync.ts  # hent + regn, men ikke skriv til Supabase
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import './env.js';
import { measureFromMetadata, type PriceMeasure } from '../../lib/price-measure.js';
import { searchProducts, type KassalPricePoint, type KassalSearchProduct } from './kassal.js';
import { SEED_TERMS } from './seeds.js';
import { compactHistory } from './history.js';
import { fetchNorwegianPrices, latestPerChain, type OpenPrice } from './openprices.js';

const OUT_DIR = process.env.OUT_DIR ?? './out'; // hvor products.json skrives
const DRY_RUN = process.env.DRY_RUN === '1' || process.env.DRY_RUN === 'true';

const MAX_TERMS = Number(process.env.MAX_TERMS ?? 0); // 0 = alle søkeord (sett lavt for rask testkjøring)
const PAGES_PER_TERM = Number(process.env.PAGES_PER_TERM ?? 1);
const PAGE_SIZE = Number(process.env.PAGE_SIZE ?? 100);
const RATE_MS = Number(process.env.RATE_MS ?? 1100); // hold oss under 60/min
const WINDOW_DAYS = Number(process.env.WINDOW_DAYS ?? 90); // vindu for normalpris (median)
const MIN_POINTS = Number(process.env.MIN_POINTS ?? 4); // minst antall punkter for å stole på median
const MAX_DROP_PCT = Number(process.env.MAX_DROP_PCT ?? 85); // kutt urealistiske fall (pr kg/stk-artefakter)
// Dropp butikkpriser Kassal ikke har sett på en stund. Kassal lagrer et
// prispunkt hver dag også når prisen står stille, så et nyeste punkt eldre enn
// dette betyr at kjeden ikke lenger fører varen (f.eks. Nugattisaus hos Meny:
// sist sett 8. sep., halv pris før den forsvant – borte fra meny.no), eller at
// Kassal har sluttet å oppdatere kjeden (Coop/KIWI/REMA = frosset på ~2023-priser).
// Kassal har innimellom hull på opptil ~9 dager, derav 10.
const MAX_PRICE_AGE_DAYS = Number(process.env.MAX_PRICE_AGE_DAYS ?? 10);
// Open Food Facts Prices: tilleggskilde for kjeder Kassal ikke har ferske
// priser for. Prisene er spredte innskanninger, så vinduet er lengre enn
// Kassals, men et tilbud eldre enn OPEN_PRICES_OFFER_DAYS regnes som utgått.
const OPEN_PRICES = process.env.OPEN_PRICES !== '0';
const OPEN_PRICES_DAYS = Number(process.env.OPEN_PRICES_DAYS ?? 30);
const OPEN_PRICES_OFFER_DAYS = Number(process.env.OPEN_PRICES_OFFER_DAYS ?? 7);
const HISTORY_KEEP = 20; // maks antall dager med historikk vi lagrer (holder JSON-fila liten)

// Kjeder vi IKKE tar med – vi viser kun rene fysiske MATBUTIKK-kjeder.
// Utelater (a) rene nettbutikker/priskilder som ikke er i Kassals /physical-stores
// (Oda, Engrosnett, Holdbart, godterinett) og (b) fysiske, men ikke-dagligvare
// varehus (Europris = vari-/lavprisvarehus). Overstyr via env EXCLUDED_CHAINS.
const DEFAULT_EXCLUDED =
  'Oda,Engrosnett,Holdbart,Slowly.no,FastCandy.no,Leske.no,Europris,Havaristen';
const EXCLUDED_CHAINS = new Set(
  (process.env.EXCLUDED_CHAINS ?? DEFAULT_EXCLUDED)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

// Telles opp av ferskhetsvakten i buildRow, logges til slutt i main().
let staleOffersSkipped = 0;

// Internt regneobjekt per butikk. url + median trengs kun for overskriften
// (vendor_url / median_30d) og skrives IKKE ut per butikk – se OutOffer.
type StoreOffer = {
  chain: string | null;
  code: string | null;
  price: number;
  url: string | null;
  median: number | null; // butikkens egen normalpris (median i vinduet)
  price_measure?: PriceMeasure | null;
  unit_price?: number | null;
  drop_pct: number | null; // prisfall mot egen median
  seen_at?: string | null; // satt for Open Prices: dagen prisen ble registrert
};

// Det slanke butikk-tilbudet som faktisk lagres i products.json (det appen rendrer).
// Enhetspris og mengde beholdes for riktig visning av blant annet løsvektvarer.
type OutOffer = {
  chain: string | null;
  code: string | null;
  price: number;
  drop_pct: number | null;
  price_measure?: PriceMeasure | null;
  unit_price?: number | null;
  seen_at?: string | null;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function num(v: unknown): number | null {
  if (v == null) return null;
  const n = typeof v === 'string' ? parseFloat(v.replace(',', '.')) : (v as number);
  return Number.isFinite(n) ? n : null;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function historyPoints(
  rows: KassalPricePoint[] | undefined,
  sinceMs: number,
): { date: string; price: number }[] {
  const out: { date: string; price: number }[] = [];
  for (const p of rows ?? []) {
    const price = num(p.price);
    if (price == null || !p.date) continue;
    if (new Date(p.date).getTime() < sinceMs) continue;
    out.push({ date: p.date, price });
  }
  return out;
}

/**
 * Nyeste prispunkt-dato (ms) i historikken, eller null hvis vi ikke har noen.
 * Brukes som «sist sett»-signal: Kassal slutter å oppdatere enkelte kjeder, og
 * lar `current_price` stå frosset på en gammel verdi (Coop/KIWI = 2023). Et
 * nyeste punkt langt tilbake i tid betyr at prisen ikke kan stoles på lenger.
 */
function newestPriceMs(rows: KassalPricePoint[] | undefined): number | null {
  let newest: number | null = null;
  for (const p of rows ?? []) {
    if (!p.date) continue;
    const t = new Date(p.date).getTime();
    if (Number.isFinite(t) && (newest === null || t > newest)) newest = t;
  }
  return newest;
}

function bestProductMeta(rows: KassalSearchProduct[], extra: OpenPrice[]) {
  if (rows.length === 0) {
    return {
      name: extra.find((p) => p.name)?.name ?? '',
      brand: extra.find((p) => p.brand)?.brand ?? null,
      image_url: extra.find((p) => p.image_url)?.image_url ?? null,
      category: null,
    };
  }
  const withImage = rows.find((r) => r.image) ?? rows[0];
  const name =
    rows
      .map((r) => r.name)
      .filter(Boolean)
      .sort((a, b) => b.length - a.length)[0] ?? withImage.name;
  return {
    name,
    brand: rows.find((r) => r.brand)?.brand ?? null,
    image_url: withImage.image ?? null,
    category:
      rows.find((r) => Array.isArray(r.category) && r.category[0]?.name)?.category?.[0]?.name ??
      null,
  };
}

type Row = {
  ean: string;
  name: string;
  brand: string | null;
  image_url: string | null;
  vendor_url: string | null;
  chain: string | null;
  current_price: number;
  median_30d: number | null;
  original_price: number | null;
  price_source: 'median' | null;
  drop_pct: number | null;
  campaign_text: string | null;
  stores: OutOffer[];
  price_history: { date: string; price: number }[] | null;
  price_measure?: PriceMeasure | null;
  unit_price?: number | null;
  seen_at?: string | null; // Open Prices: dagen overskriftsprisen ble registrert
  computed_at: string;
  cheapest_price: number; // billigste nåpris på tvers av kjeder
  cheapest_chain: string | null;
  multibuy: { quantity: number; price: number; single: number } | null; // fastpris-multibuy, f.eks. «3 for 100»
};

const round2 = (n: number) => Math.round(n * 100) / 100;

function buildRow(ean: string, rows: KassalSearchProduct[], extra: OpenPrice[] = []): Row | null {
  const sinceMs = Date.now() - WINDOW_DAYS * 86_400_000;

  // Ett tilbud per kjede – behold den billigste raden per butikk-kode.
  const byStore = new Map<string, { offer: StoreOffer; row: KassalSearchProduct | null }>();

  for (const r of rows) {
    const price = num(r.current_price);
    if (price == null || price <= 0) continue;
    if (r.store?.name && EXCLUDED_CHAINS.has(r.store.name)) continue; // kun fysiske kjeder
    // Ferskhetsvakt: har butikken et nyeste prispunkt eldre enn grensa, fører
    // kjeden ikke lenger varen (eller Kassal har sluttet å oppdatere kjeden) –
    // prisen er foreldet og ville forurenset både overskrift og «billigst»-
    // sammenligning. Mangler all historikk gir vi tvilen fordel og beholder
    // raden (kan ikke bevises foreldet).
    const lastSeenMs = newestPriceMs(r.price_history);
    if (lastSeenMs != null && Date.now() - lastSeenMs > MAX_PRICE_AGE_DAYS * 86_400_000) {
      staleOffersSkipped++;
      continue;
    }
    const code = r.store?.code ?? r.store?.name ?? 'ukjent';
    const existing = byStore.get(code);
    if (existing && price >= existing.offer.price) continue;

    // Normalpris pr. butikk: median av DENNE butikkens egen historikk i vinduet
    // (+ nåpris). Slik unngår vi falske tilbud der en strukturelt billig kjede
    // ser ut som "tilbud" bare fordi dyrere kjeder drar en felles median opp.
    const ownPrices = historyPoints(r.price_history, sinceMs).map((p) => p.price);
    ownPrices.push(price);
    const med = ownPrices.length >= MIN_POINTS ? median(ownPrices) : null;
    let drop: number | null = null;
    if (med && med > price) {
      const pct = round2(((med - price) / med) * 100);
      if (pct < MAX_DROP_PCT) drop = pct;
    }

    byStore.set(code, {
      offer: {
        chain: r.store?.name ?? null,
        code: r.store?.code ?? null,
        price,
        price_measure: measureFromMetadata(r),
        unit_price: num(r.current_unit_price),
        url: r.url ?? null,
        median: med != null ? round2(med) : null,
        drop_pct: drop,
      },
      row: r,
    });
  }

  // Open Prices fyller bare inn kjeder Kassal ikke har en fersk pris for.
  const kassalChains = new Set(
    [...byStore.values()].map((e) => e.offer.chain?.toLowerCase()).filter(Boolean),
  );
  const fallbackName = rows.find((r) => r.name)?.name ?? extra.find((p) => p.name)?.name ?? '';
  for (const p of extra) {
    if (EXCLUDED_CHAINS.has(p.chain) || kassalChains.has(p.chain.toLowerCase())) continue;
    let drop: number | null = null;
    if (p.regular_price != null) {
      const pct = round2(((p.regular_price - p.price) / p.regular_price) * 100);
      if (pct > 0 && pct < MAX_DROP_PCT) drop = pct;
    }
    byStore.set(`op:${p.chain}`, {
      offer: {
        chain: p.chain,
        code: null,
        price: p.price,
        price_measure: measureFromMetadata({
          name: fallbackName,
          ean,
          weight: p.weight,
          weight_unit: p.weight_unit,
        }),
        unit_price: null,
        url: null,
        median: drop != null ? p.regular_price : null,
        drop_pct: drop,
        seen_at: p.date,
      },
      row: null,
    });
  }

  const entries = [...byStore.values()];
  if (entries.length === 0) return null;

  const sortedOffers = entries.map((e) => e.offer).sort((a, b) => a.price - b.price);
  const cheapest = sortedOffers[0];

  // Overskrift = den butikken med størst ekte prisfall mot egen median (et reelt
  // lokketilbud). Finnes ingen, vis billigste butikk uten tilbudsmerking.
  const dealOffers = entries.filter((e) => e.offer.drop_pct != null);
  const headline = dealOffers.length
    ? dealOffers.sort((a, b) => (b.offer.drop_pct ?? 0) - (a.offer.drop_pct ?? 0))[0]
    : entries.sort((a, b) => a.offer.price - b.offer.price)[0];

  const current_price = headline.offer.price;
  if (current_price < 0.5 || current_price > 10_000) return null;

  const meta = bestProductMeta(rows, extra);
  if (!meta.name) return null;
  const history = compactHistory(historyPoints(headline.row?.price_history, sinceMs), HISTORY_KEEP);

  return {
    ean,
    name: meta.name || '',
    brand: meta.brand,
    image_url: meta.image_url,
    vendor_url: headline.offer.url,
    chain: headline.offer.chain,
    current_price: round2(current_price),
    price_measure: headline.offer.price_measure,
    unit_price: headline.offer.unit_price,
    ...(headline.offer.seen_at ? { seen_at: headline.offer.seen_at } : {}),
    median_30d: headline.offer.median,
    original_price: null,
    price_source: headline.offer.drop_pct != null ? 'median' : null,
    drop_pct: headline.offer.drop_pct,
    campaign_text: null,
    stores: sortedOffers.map((o) => ({
      chain: o.chain,
      code: o.code,
      price: o.price,
      price_measure: o.price_measure,
      unit_price: o.unit_price,
      drop_pct: o.drop_pct,
      ...(o.seen_at ? { seen_at: o.seen_at } : {}),
    })),
    // Alle varer får historikk, men komprimert (se compactHistory) så fila holdes
    // liten nok til at appen kan cache den (AsyncStorage/localStorage ~5–6 MB).
    price_history: history,
    computed_at: new Date().toISOString(),
    cheapest_price: cheapest.price,
    cheapest_chain: cheapest.chain,
    multibuy: null,
  };
}

async function collectRowsByEan(): Promise<Map<string, KassalSearchProduct[]>> {
  const byEan = new Map<string, KassalSearchProduct[]>();
  let requests = 0;
  const terms = MAX_TERMS > 0 ? SEED_TERMS.slice(0, MAX_TERMS) : SEED_TERMS;
  for (const term of terms) {
    for (let page = 1; page <= PAGES_PER_TERM; page++) {
      try {
        const { data } = await searchProducts(term, page, PAGE_SIZE);
        let added = 0;
        for (const p of data ?? []) {
          if (!p.ean) continue;
          const list = byEan.get(p.ean);
          if (list) list.push(p);
          else byEan.set(p.ean, [p]);
          added++;
        }
        console.log(`[sync] ${term} s.${page}: +${added} rader (${byEan.size} EAN totalt)`);
        if (!data || data.length < PAGE_SIZE) break; // ikke flere sider
      } catch (e) {
        console.error(`[sync] ${term} s.${page} feilet: ${(e as Error).message}`);
      }
      requests++;
      await sleep(RATE_MS);
    }
  }
  console.log(`[sync] hentet ferdig: ${requests} søk, ${byEan.size} unike EAN`);
  return byEan;
}

async function collectOpenPrices(): Promise<Map<string, OpenPrice[]>> {
  if (!OPEN_PRICES) return new Map();
  const since = new Date(Date.now() - OPEN_PRICES_DAYS * 86_400_000).toISOString().slice(0, 10);
  try {
    const prices = await fetchNorwegianPrices(since);
    const byEan = latestPerChain(prices, Date.now(), OPEN_PRICES_OFFER_DAYS);
    const perChain = new Map<string, number>();
    for (const list of byEan.values())
      for (const p of list) perChain.set(p.chain, (perChain.get(p.chain) ?? 0) + 1);
    console.log(
      `[sync] Open Prices siden ${since}: ${prices.length} priser, ${byEan.size} EAN (${[...perChain]
        .sort((a, b) => b[1] - a[1])
        .map(([c, n]) => `${c} ${n}`)
        .join(', ')})`,
    );
    return byEan;
  } catch (e) {
    // Open Prices er en tilleggskilde: feiler den, kjører vi videre med Kassal alene.
    console.error(`[sync] Open Prices feilet, fortsetter uten: ${(e as Error).message}`);
    return new Map();
  }
}

function writeOutput(rows: Row[]) {
  const dir = resolve(OUT_DIR);
  mkdirSync(dir, { recursive: true });
  const json = JSON.stringify({
    computed_at: new Date().toISOString(),
    count: rows.length,
    products: rows,
  });
  const file = resolve(dir, 'products.json');
  writeFileSync(file, json);
  const mb = (Buffer.byteLength(json) / 1e6).toFixed(2);
  console.log(`[sync] skrev ${rows.length} produkter til ${file} (${mb} MB)`);
}

async function main() {
  if (!process.env.KASSAL_API_TOKEN) {
    console.error(
      'KASSAL_API_TOKEN mangler. Lag scripts/kassal-sync/.env med KASSAL_API_TOKEN=... ' +
        '(se .env.example), eller eksporter den i miljøet.',
    );
    process.exit(1);
  }
  const byEan = await collectRowsByEan();
  const openByEan = await collectOpenPrices();
  for (const ean of openByEan.keys()) if (!byEan.has(ean)) byEan.set(ean, []);

  // Diagnose (DEBUG_EANS=ean1,ean2): skriv ut det Kassal faktisk sender for
  // enkeltvarer – nyttig når en vare vises hos en kjede som ikke fører den.
  const debugEans = new Set((process.env.DEBUG_EANS ?? '').split(',').map((e) => e.trim()));
  // Butikkpriser uten historikk slipper gjennom ferskhetsvakten (kan ikke
  // bevises foreldet). Tell dem per kjede så vi ser hvor utbredt det er.
  const noHistoryByChain = new Map<string, number>();

  const rows: Row[] = [];
  let deals = 0;
  for (const [ean, group] of byEan) {
    for (const r of group) {
      // Kassal sender også rader uten butikk og pris (produktdata alene) –
      // de brukes aldri, så tell bare butikkpriser buildRow faktisk vurderer.
      if (!r.store?.name || !(num(r.current_price) ?? 0)) continue;
      if (!r.price_history?.length) {
        const chain = r.store.name;
        noHistoryByChain.set(chain, (noHistoryByChain.get(chain) ?? 0) + 1);
      }
    }
    if (debugEans.has(ean)) {
      for (const r of group) {
        const dates = (r.price_history ?? [])
          .map((p) => p.date)
          .filter(Boolean)
          .sort();
        const timestamps = Object.fromEntries(
          Object.entries(r).filter(([k]) => /_at$|date|time/i.test(k)),
        );
        console.log(
          `[debug ${ean}] ${r.store?.name}: ${r.current_price} kr, ${dates.length} historikkpunkter` +
            ` (${dates[0] ?? '–'} → ${dates.at(-1) ?? '–'}), felter: ${Object.keys(r).join(',')}` +
            `, tidsstempler: ${JSON.stringify(timestamps)}`,
        );
      }
    }
    const row = buildRow(ean, group, openByEan.get(ean));
    if (!row) continue;
    rows.push(row);
    if (row.drop_pct != null) deals++;
  }
  console.log(
    `[sync] bygde ${rows.length} rader (${deals} med prisfall, ${staleOffersSkipped} butikkpriser droppet som foreldet > ${MAX_PRICE_AGE_DAYS} d)`,
  );
  console.log(
    `[sync] butikkpriser uten historikk (beholdt): ${[...noHistoryByChain]
      .sort((a, b) => b[1] - a[1])
      .map(([chain, n]) => `${chain} ${n}`)
      .join(', ')}`,
  );

  // Vis et par eksempler så vi ser at transformen er riktig.
  for (const r of rows
    .filter((r) => r.drop_pct != null)
    .sort((a, b) => (b.drop_pct ?? 0) - (a.drop_pct ?? 0))
    .slice(0, 8)) {
    const cheap =
      r.cheapest_chain && r.cheapest_price < r.current_price
        ? `, billigst ${r.cheapest_price}@${r.cheapest_chain}`
        : '';
    console.log(
      `  -${r.drop_pct}%  ${r.name}  ${r.current_price}kr @ ${r.chain}  (normal ${r.median_30d}, ${r.stores.length} butikker${cheap})`,
    );
  }

  const byChain = new Map<string, number>();
  for (const r of rows) if (r.chain) byChain.set(r.chain, (byChain.get(r.chain) ?? 0) + 1);
  console.log(
    `[sync] totalt ${rows.length} rader (Kassal + Open Prices), overskrift per kjede: ${[...byChain]
      .sort((a, b) => b[1] - a[1])
      .map(([c, n]) => `${c} ${n}`)
      .join(', ')}`,
  );

  if (DRY_RUN) {
    console.log('[sync] DRY_RUN – hopper over filskriving');
    return;
  }
  writeOutput(rows);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});