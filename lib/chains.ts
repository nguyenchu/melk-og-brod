import type { MenyProduct } from './types';

export const ALL_CHAINS = 'Alle';

type ChainedProduct = Pick<MenyProduct, 'chain'>;

export type ChainOption = {
  id: string;
  label: string;
  chains: string[] | null;
  count: number;
};

export function normalizeChainName(value: string) {
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

// De utvalgte kjedene: følges som standard og står først i kjede-arket.
export const FEATURED_CHAIN_FILTERS: { id: string; label: string; chains: string[] }[] = [
  { id: 'KIWI', label: 'KIWI', chains: ['KIWI'] },
  { id: 'REMA', label: 'REMA', chains: ['REMA 1000'] },
  { id: 'MENY', label: 'MENY', chains: ['Meny'] },
  { id: 'Extra', label: 'Coop Extra', chains: ['Extra', 'Coop Extra'] },
  { id: 'Joker', label: 'Joker', chains: ['Joker'] },
  { id: 'Bunnpris', label: 'Bunnpris', chains: ['Bunnpris'] },
  { id: 'Gigaboks', label: 'Gigaboks', chains: ['Gigaboks'] },
  { id: 'Coop Mega', label: 'Coop Mega', chains: ['Coop Mega'] },
  { id: 'SPAR', label: 'SPAR', chains: ['SPAR', 'Eurospar'] },
];

const OTHER_CHAIN_FILTERS = [
  { id: 'Coop Marked', label: 'Coop Marked', chains: ['Coop Marked', 'Marked'] },
  { id: 'Coop Prix', label: 'Coop Prix', chains: ['Coop Prix', 'Prix'] },
  { id: 'Coop Obs', label: 'Coop Obs', chains: ['Coop Obs', 'Obs'] },
];
const KNOWN_CHAIN_MEMBERS = new Set(
  [...FEATURED_CHAIN_FILTERS, ...OTHER_CHAIN_FILTERS]
    .flatMap((option) => option.chains)
    .map(normalizeChainName),
);

export const FEATURED_CHAIN_MEMBERS = new Set(
  FEATURED_CHAIN_FILTERS.flatMap((option) => option.chains).map(normalizeChainName),
);

export function chainCountsFor(deals: ChainedProduct[] | null) {
  const counts = new Map<string, number>();
  for (const deal of deals ?? []) {
    if (!deal.chain) continue;
    const key = normalizeChainName(deal.chain);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export function countChains(chains: string[] | null, counts: Map<string, number>) {
  return (chains ?? []).reduce(
    (sum, chain) => sum + (counts.get(normalizeChainName(chain)) ?? 0),
    0,
  );
}

// Kjedene en ny bruker følger: de utvalgte.
export const DEFAULT_FOLLOWED_CHAINS = FEATURED_CHAIN_FILTERS.map((option) => option.id);

const FEATURED_IDS = new Set(DEFAULT_FOLLOWED_CHAINS.map(normalizeChainName));

export function isFeaturedChainOption(option: Pick<ChainOption, 'id'>) {
  return FEATURED_IDS.has(normalizeChainName(option.id));
}

// Alle kjeder brukeren kan følge: de utvalgte først (også uten tilbud nå), så
// øvrige kjeder som har tilbud, hver gruppe alfabetisk, med antall.
export function chainOptionsFor(deals: ChainedProduct[] | null): ChainOption[] {
  const counts = chainCountsFor(deals);
  const byLabel = (a: ChainOption, b: ChainOption) => a.label.localeCompare(b.label, 'nb');
  const featured = FEATURED_CHAIN_FILTERS.map((option) => ({
    ...option,
    count: countChains(option.chains, counts),
  })).sort(byLabel);

  const present = new Map<string, string>();
  for (const deal of deals ?? []) {
    if (!deal.chain) continue;
    const key = normalizeChainName(deal.chain);
    if (!present.has(key)) present.set(key, deal.chain);
  }
  const groupedOthers = OTHER_CHAIN_FILTERS.map((option) => ({
    ...option,
    count: countChains(option.chains, counts),
  })).filter((option) => option.count > 0);
  const others = Array.from(present)
    .filter(([key]) => !KNOWN_CHAIN_MEMBERS.has(key))
    .map(([key, chain]) => ({
      id: chain,
      label: chain,
      chains: [chain],
      count: counts.get(key) ?? 0,
    }))
    .concat(groupedOthers)
    .sort(byLabel);

  return [...featured, ...others];
}

// Kjeder vi ikke har noen kilde til akkurat nå (Tjek er borte, og Kassal har
// frosne priser for Coop/KIWI/REMA). Vises i en egen liste uten avkrysning, så
// lenge ingen tilbud dukker opp for dem.
export const CHAINS_WITHOUT_SOURCE = [
  'Coop Prix',
  'Coop Obs',
  'Coop Marked',
  'Matkroken',
  'Jacobs',
  'Nærbutikken',
];

// Kundeavisen (eller tilbudssiden) til hver kjede, nøklet på normalisert
// kjedenavn. Gir alle kjedene et sted å gå også når vi mangler prisdata.
// Nærbutikken har ingen fungerende nettside og står derfor uten lenke.
const FLYER_URLS: Record<string, `https://${string}`> = {
  kiwi: 'https://kiwi.no/kundeavis',
  'rema 1000': 'https://www.rema.no/kampanjer/',
  meny: 'https://meny.no/varer/tilbud',
  'coop extra': 'https://www.coop.no/extra/tilbud',
  extra: 'https://www.coop.no/extra/tilbud',
  'coop mega': 'https://www.coop.no/coop-mega',
  'coop prix': 'https://www.coop.no/coop-prix',
  'coop obs': 'https://www.coop.no/obs',
  'coop marked': 'https://www.coop.no/coop-marked-matkroken',
  joker: 'https://joker.no/tilbud',
  spar: 'https://spar.no/varer',
  eurospar: 'https://spar.no/varer',
  bunnpris: 'https://www.bunnpris.no/',
  gigaboks: 'https://gigaboks.no/',
  matkroken: 'https://www.matkrokn.no/',
  jacobs: 'https://meny.no/jacobs',
  fudi: 'https://fudi.no/',
};

/** Kundeavis-lenken for en kjede, ut fra id, navn eller et av kjedenavnene. */
export function flyerUrlFor(
  chain: string | Pick<ChainOption, 'id' | 'label' | 'chains'>,
): `https://${string}` | null {
  // «Alle mine» samler flere kjeder og har derfor ingen egen kundeavis.
  if (typeof chain !== 'string' && chain.id === ALL_CHAINS) return null;
  const names =
    typeof chain === 'string' ? [chain] : [chain.id, chain.label, ...(chain.chains ?? [])];
  for (const name of names) {
    const url = FLYER_URLS[normalizeChainName(name)];
    if (url) return url;
  }
  return null;
}

// Kjedene uten tilbud nå, delt i valgbare (utvalgte med 0 tilbud) og rene
// navn vi ikke har kilde til. Brukes av «Mangler prisdata»-lista i kjedearket.
export function missingChainsFor(options: ChainOption[]) {
  const known = new Set(options.flatMap((o) => o.chains ?? [o.id]).map(normalizeChainName));
  const empty = options.filter((o) => o.count === 0);
  const unsourced = CHAINS_WITHOUT_SOURCE.filter((name) => !known.has(normalizeChainName(name)));
  return { empty, unsourced };
}

// Kjedene brukeren følger, i samme rekkefølge som chainOptionsFor. En fulgt
// kjede uten tilbud akkurat nå (og som ikke er utvalgt) er ikke med.
export function followedOptionsFor(options: ChainOption[], followed: string[]): ChainOption[] {
  const keys = new Set(followed.map(normalizeChainName));
  return options.filter((option) => keys.has(normalizeChainName(option.id)));
}

// «Alle mine»: summen av de fulgte kjedene. Lagres som ALL_CHAINS, slik at et
// gammelt «Alle»-filter fortsatt betyr «alt jeg følger».
export function allFollowedOption(followed: ChainOption[]): ChainOption {
  return {
    id: ALL_CHAINS,
    label: 'Alle mine',
    chains: followed.flatMap((option) => option.chains ?? []),
    count: followed.reduce((sum, option) => sum + option.count, 0),
  };
}

export function findChainOption(
  options: ChainOption[],
  chainFilter: string,
): ChainOption | undefined {
  const key = normalizeChainName(chainFilter);
  return (
    options.find((option) => normalizeChainName(option.id) === key) ??
    options.find((option) => option.chains?.some((chain) => normalizeChainName(chain) === key))
  );
}

export function productMatchesChain(product: ChainedProduct, option: ChainOption) {
  if (!option.chains) return true;
  if (!product.chain) return false;
  const selectedChains = new Set(option.chains.map(normalizeChainName));
  return selectedChains.has(normalizeChainName(product.chain));
}

// Store kjeder vi ikke får priser fra Kassal for. Prismodalen ber brukeren
// registrere prisen når en vare mangler pris hos en av dem.
export const PRICE_WANTED_CHAINS: { label: string; chains: string[] }[] = [
  { label: 'REMA 1000', chains: ['REMA 1000'] },
  { label: 'KIWI', chains: ['KIWI'] },
  { label: 'Coop Extra', chains: ['Extra', 'Coop Extra'] },
];

export function chainsMissingPrice(
  stores: readonly { chain?: string | null; price?: number | null }[],
): string[] {
  const priced = new Set(
    stores.filter((s) => s.price != null && s.chain).map((s) => normalizeChainName(s.chain!)),
  );
  return PRICE_WANTED_CHAINS.filter(
    (c) => !c.chains.some((name) => priced.has(normalizeChainName(name))),
  ).map((c) => c.label);
}

// «Rema 1000 Kokstad» hører til kjeden «REMA 1000».
export function storeBelongsToChain(storeName: string, chainLabel: string): boolean {
  const option = PRICE_WANTED_CHAINS.find((c) => c.label === chainLabel);
  const names = option ? option.chains : [chainLabel];
  const store = normalizeChainName(storeName);
  return names.some((n) => store.startsWith(normalizeChainName(n)));
}
