// Innsending av priser til Open Food Facts Prices (https://prices.openfoodfacts.org).
// Ren logikk uten native avhengigheter, så den kan testes. Selve kallene tar
// inn fetch som parameter.
//
// Flyten: logg inn (brukernavn + passord → innloggingsnøkkel), last opp bilde av
// prislappen som bevis (POST /proofs/upload), og registrer prisen mot beviset
// (POST /prices). Butikken slås opp i OpenStreetMap, siden Open Prices
// identifiserer butikker med OSM-id.

// Prisene kan sendes til testmiljøet (prices.openfoodfacts.net) under utvikling:
// EXPO_PUBLIC_OPEN_PRICES_API=https://prices.openfoodfacts.net/api/v1
const API = (
  process.env.EXPO_PUBLIC_OPEN_PRICES_API || 'https://prices.openfoodfacts.org/api/v1'
).replace(/\/$/, '');
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';

export const OFF_SIGNUP_URL = 'https://world.openfoodfacts.org/cgi/user.pl';

export class OpenPricesError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'OpenPricesError';
  }
}

export type Session = { userId: string; token: string };

export type OsmType = 'NODE' | 'WAY' | 'RELATION';

export type Store = {
  osmId: number;
  osmType: OsmType;
  name: string;
  address: string;
};

// En fil som kan sendes: en Blob på web, eller uri + navn + type på native.
export type UploadFile = Blob | { uri: string; name: string; type: string };

type FetchLike = typeof fetch;

/** «29,90», «29.90», «kr 29,90» → 29.9. null når teksten ikke er en gyldig pris. */
export function parsePrice(input: string): number | null {
  const cleaned = input.replace(/kr\.?/gi, '').replace(/\s/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return value > 0 && value < 10_000 ? value : null;
}

/** Strekkode som Open Prices godtar (EAN-8 til EAN-14). Løsvekt-koder er for korte. */
export function isValidEan(ean: string | null | undefined): ean is string {
  return !!ean && /^\d{8,14}$/.test(ean);
}

/** Dagens dato som ÅÅÅÅ-MM-DD i lokal tid. */
export function todayIso(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

async function errorFrom(res: Response): Promise<OpenPricesError> {
  let detail = '';
  try {
    const body = (await res.json()) as unknown;
    if (body && typeof body === 'object') {
      const b = body as Record<string, unknown>;
      if (typeof b.detail === 'string') detail = b.detail;
      else detail = JSON.stringify(b).slice(0, 200);
    }
  } catch {
    // ingen lesbar feilmelding
  }
  if (res.status === 401 || res.status === 403) {
    return new OpenPricesError('Innloggingen er utløpt. Logg inn på nytt.', res.status);
  }
  if (res.status === 429) {
    return new OpenPricesError('For mange forsøk. Vent litt og prøv igjen.', res.status);
  }
  return new OpenPricesError(detail || `Open Prices svarte ${res.status}`, res.status);
}

/** Logger inn med Open Food Facts-brukernavn og passord. Passordet lagres aldri. */
export async function login(
  username: string,
  password: string,
  fetchImpl: FetchLike = fetch,
): Promise<Session> {
  const body = new URLSearchParams({ username: username.trim(), password });
  const res = await fetchImpl(`${API}/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: body.toString(),
  });
  if (res.status === 401) {
    throw new OpenPricesError('Feil brukernavn eller passord.', 401);
  }
  if (!res.ok) throw await errorFrom(res);
  const json = (await res.json()) as { user_id?: string; access_token?: string };
  if (!json.access_token || !json.user_id) {
    throw new OpenPricesError('Uventet svar fra Open Prices.', res.status);
  }
  return { userId: json.user_id, token: json.access_token };
}

const SHOP_TYPES = new Set(['supermarket', 'convenience', 'general', 'greengrocer', 'wholesale']);

type NominatimHit = {
  osm_type?: string;
  osm_id?: number;
  category?: string;
  type?: string;
  name?: string;
  display_name?: string;
};

/** Søker etter matbutikker i Norge i OpenStreetMap. Kalles bare etter at brukeren søker. */
export async function searchStores(
  query: string,
  fetchImpl: FetchLike = fetch,
  signal?: AbortSignal,
): Promise<Store[]> {
  const q = query.trim();
  if (q.length < 3) return [];
  const url = new URL(NOMINATIM);
  url.searchParams.set('q', q);
  url.searchParams.set('countrycodes', 'no');
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('limit', '12');
  const res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal });
  if (!res.ok) throw new OpenPricesError('Kunne ikke søke etter butikker.', res.status);
  const hits = (await res.json()) as NominatimHit[];
  const stores: Store[] = [];
  for (const h of hits) {
    const osmType = h.osm_type?.toUpperCase();
    if (
      typeof h.osm_id !== 'number' ||
      (osmType !== 'NODE' && osmType !== 'WAY' && osmType !== 'RELATION') ||
      h.category !== 'shop' ||
      !SHOP_TYPES.has(h.type ?? '')
    ) {
      continue;
    }
    const display = h.display_name ?? '';
    const name = h.name || display.split(',')[0] || 'Butikk';
    stores.push({
      osmId: h.osm_id,
      osmType,
      name,
      address: display.split(',').slice(1, 4).join(',').trim(),
    });
  }
  return stores;
}

function authHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, Accept: 'application/json' };
}

/** Laster opp bilde av prislappen som bevis. Returnerer bevis-id. */
export async function uploadProof(
  token: string,
  input: { file: UploadFile; store: Store; date: string },
  fetchImpl: FetchLike = fetch,
): Promise<number> {
  const form = new FormData();
  // React Native sender { uri, name, type } som en fil; på web er det en Blob.
  if (typeof Blob !== 'undefined' && input.file instanceof Blob) {
    form.append('file', input.file, 'prislapp.jpg');
  } else {
    form.append('file', input.file as unknown as Blob);
  }
  form.append('type', 'PRICE_TAG');
  form.append('location_osm_id', String(input.store.osmId));
  form.append('location_osm_type', input.store.osmType);
  form.append('date', input.date);
  form.append('currency', 'NOK');
  // Content-Type settes av fetch, så grensen i multipart-kroppen blir riktig.
  const res = await fetchImpl(`${API}/proofs/upload`, {
    method: 'POST',
    headers: authHeaders(token),
    body: form,
  });
  if (!res.ok) throw await errorFrom(res);
  const json = (await res.json()) as { id?: number };
  if (typeof json.id !== 'number') {
    throw new OpenPricesError('Uventet svar fra Open Prices.', res.status);
  }
  return json.id;
}

/** Registrerer prisen mot et opplastet bevis. */
export async function createPrice(
  token: string,
  input: {
    ean: string;
    price: number;
    regularPrice: number | null;
    store: Store;
    date: string;
    proofId: number;
  },
  fetchImpl: FetchLike = fetch,
): Promise<number> {
  const discounted = input.regularPrice != null && input.regularPrice > input.price;
  const res = await fetchImpl(`${API}/prices`, {
    method: 'POST',
    headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'PRODUCT',
      product_code: input.ean,
      price: input.price,
      price_is_discounted: discounted,
      price_without_discount: discounted ? input.regularPrice : null,
      price_per: 'UNIT',
      currency: 'NOK',
      date: input.date,
      location_osm_id: input.store.osmId,
      location_osm_type: input.store.osmType,
      proof_id: input.proofId,
    }),
  });
  if (!res.ok) throw await errorFrom(res);
  const json = (await res.json()) as { id?: number };
  return json.id ?? 0;
}

/** Hele innsendingen: bilde først, så prisen. */
export async function submitPrice(
  token: string,
  input: {
    ean: string;
    price: number;
    regularPrice: number | null;
    store: Store;
    file: UploadFile;
    date?: string;
  },
  fetchImpl: FetchLike = fetch,
): Promise<{ proofId: number; priceId: number }> {
  const date = input.date ?? todayIso();
  const proofId = await uploadProof(token, { file: input.file, store: input.store, date }, fetchImpl);
  const priceId = await createPrice(
    token,
    {
      ean: input.ean,
      price: input.price,
      regularPrice: input.regularPrice,
      store: input.store,
      date,
      proofId,
    },
    fetchImpl,
  );
  return { proofId, priceId };
}
