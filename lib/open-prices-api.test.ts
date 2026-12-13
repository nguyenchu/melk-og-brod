import { describe, expect, it, vi } from 'vitest';
import {
  OpenPricesError,
  createPrice,
  isValidEan,
  login,
  parsePrice,
  searchStores,
  submitPrice,
  todayIso,
  uploadProof,
  type Store,
} from './open-prices-api';

const store: Store = { osmId: 999701269, osmType: 'NODE', name: 'Rema 1000 Kokstad', address: 'Bergen' };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const blob = () => new Blob(['x'], { type: 'image/jpeg' });

describe('parsePrice', () => {
  it('godtar norsk og engelsk skrivemåte', () => {
    expect(parsePrice('29,90')).toBe(29.9);
    expect(parsePrice('29.90')).toBe(29.9);
    expect(parsePrice(' kr 29,90 ')).toBe(29.9);
    expect(parsePrice('1 299')).toBe(1299);
    expect(parsePrice('30')).toBe(30);
  });
  it('avviser ugyldige priser', () => {
    for (const bad of ['', 'abc', '0', '-5', '29,999', '12.', '10000', '1,2,3']) {
      expect(parsePrice(bad)).toBeNull();
    }
  });
});

describe('isValidEan', () => {
  it('krever 8–14 siffer, så løsvekt-koder faller bort', () => {
    expect(isValidEan('7050122120929')).toBe(true);
    expect(isValidEan('73513537')).toBe(true);
    expect(isValidEan('4011')).toBe(false);
    expect(isValidEan('70501221209A9')).toBe(false);
    expect(isValidEan(null)).toBe(false);
  });
});

describe('todayIso', () => {
  it('bruker lokal dato med nuller foran', () => {
    expect(todayIso(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});

describe('login', () => {
  it('sender brukernavn og passord som skjema og gir tilbake nøkkelen', async () => {
    const f = vi.fn(async () => json({ user_id: 'kari', access_token: 'tok', token_type: 'bearer' }));
    await expect(login(' Kari ', 'hemmelig', f as never)).resolves.toEqual({
      userId: 'kari',
      token: 'tok',
    });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/auth$/);
    expect(init.headers).toMatchObject({ 'Content-Type': 'application/x-www-form-urlencoded' });
    expect(new URLSearchParams(init.body as string).get('username')).toBe('Kari');
    expect(new URLSearchParams(init.body as string).get('password')).toBe('hemmelig');
  });

  it('gir en tydelig feil ved feil passord', async () => {
    const f = vi.fn(async () => json({ detail: 'Invalid authentication credentials' }, 401));
    await expect(login('kari', 'feil', f as never)).rejects.toMatchObject({
      status: 401,
      message: 'Feil brukernavn eller passord.',
    });
  });

  it('avviser svar uten nøkkel', async () => {
    const f = vi.fn(async () => json({ user_id: 'kari' }));
    await expect(login('kari', 'x', f as never)).rejects.toBeInstanceOf(OpenPricesError);
  });
});

describe('searchStores', () => {
  const hit = (over: Record<string, unknown>) => ({
    osm_type: 'node',
    osm_id: 1,
    category: 'shop',
    type: 'supermarket',
    name: 'Rema 1000 Kokstad',
    display_name: 'Rema 1000 Kokstad, Breiholten, Ytrebygda, Bergen, Vestland, Norge',
    ...over,
  });

  it('søker bare i Norge og gir butikker med OSM-id', async () => {
    const f = vi.fn(async () =>
      json([hit({}), hit({ osm_id: 2, category: 'amenity', type: 'cafe' }), hit({ osm_id: 3, osm_type: 'way' })]),
    );
    const out = await searchStores('Rema Kokstad', f as never);
    expect(out.map((s) => [s.osmId, s.osmType])).toEqual([
      [1, 'NODE'],
      [3, 'WAY'],
    ]);
    expect(out[0]).toMatchObject({ name: 'Rema 1000 Kokstad', address: 'Breiholten, Ytrebygda, Bergen' });
    const url = new URL(String((f.mock.calls[0] as unknown[])[0]));
    expect(url.searchParams.get('countrycodes')).toBe('no');
  });

  it('søker ikke på mindre enn tre tegn', async () => {
    const f = vi.fn();
    await expect(searchStores('re', f as never)).resolves.toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });

  it('feiler tydelig når søket svikter', async () => {
    const f = vi.fn(async () => new Response('', { status: 500 }));
    await expect(searchStores('Rema Bergen', f as never)).rejects.toMatchObject({ status: 500 });
  });
});

describe('uploadProof', () => {
  it('sender bildet som PRICE_TAG med butikk, dato og valuta', async () => {
    const f = vi.fn(async () => json({ id: 77 }));
    await expect(
      uploadProof('tok', { file: blob(), store, date: '2026-12-13' }, f as never),
    ).resolves.toBe(77);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/proofs\/upload$/);
    expect(init.headers).toMatchObject({ Authorization: 'Bearer tok' });
    // Content-Type må ikke settes for hånd, ellers mangler multipart-grensen.
    expect(init.headers).not.toHaveProperty('Content-Type');
    const form = init.body as FormData;
    expect(form.get('type')).toBe('PRICE_TAG');
    expect(form.get('location_osm_id')).toBe('999701269');
    expect(form.get('location_osm_type')).toBe('NODE');
    expect(form.get('date')).toBe('2026-12-13');
    expect(form.get('currency')).toBe('NOK');
    expect(form.get('file')).toBeInstanceOf(Blob);
  });

  it('forklarer utløpt innlogging', async () => {
    const f = vi.fn(async () => json({ detail: 'x' }, 401));
    await expect(
      uploadProof('tok', { file: blob(), store, date: '2026-12-13' }, f as never),
    ).rejects.toMatchObject({ status: 401, message: expect.stringContaining('Logg inn på nytt') });
  });
});

describe('createPrice', () => {
  const base = { ean: '7050122120929', price: 24.9, regularPrice: null, store, date: '2026-12-13', proofId: 77 };

  it('sender en vanlig pris', async () => {
    const f = vi.fn(async () => json({ id: 5 }, 201));
    await expect(createPrice('tok', base, f as never)).resolves.toBe(5);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/prices$/);
    expect(JSON.parse(init.body as string)).toEqual({
      type: 'PRODUCT',
      product_code: '7050122120929',
      price: 24.9,
      price_is_discounted: false,
      price_without_discount: null,
      price_per: 'UNIT',
      currency: 'NOK',
      date: '2026-12-13',
      location_osm_id: 999701269,
      location_osm_type: 'NODE',
      proof_id: 77,
    });
  });

  it('merker tilbud bare når ordinærprisen er høyere', async () => {
    const f = vi.fn(async () => json({ id: 6 }, 201));
    await createPrice('tok', { ...base, regularPrice: 34.9 }, f as never);
    expect(JSON.parse(((f.mock.calls[0] as unknown[])[1] as RequestInit).body as string)).toMatchObject({
      price_is_discounted: true,
      price_without_discount: 34.9,
    });
    await createPrice('tok', { ...base, regularPrice: 20 }, f as never);
    expect(JSON.parse(((f.mock.calls[1] as unknown[])[1] as RequestInit).body as string)).toMatchObject({
      price_is_discounted: false,
      price_without_discount: null,
    });
  });
});

describe('submitPrice', () => {
  it('laster opp bildet først og bruker bevis-id-en til prisen', async () => {
    const f = vi.fn(async (url: unknown) =>
      String(url).endsWith('/proofs/upload') ? json({ id: 41 }) : json({ id: 9 }, 201),
    );
    const out = await submitPrice(
      'tok',
      { ean: '7050122120929', price: 24.9, regularPrice: null, store, file: blob(), date: '2026-12-13' },
      f as never,
    );
    expect(out).toEqual({ proofId: 41, priceId: 9 });
    expect(f).toHaveBeenCalledTimes(2);
    expect(JSON.parse(((f.mock.calls[1] as unknown[])[1] as RequestInit).body as string).proof_id).toBe(41);
  });

  it('registrerer ingen pris når bildet ikke kommer opp', async () => {
    const f = vi.fn(async () => json({ detail: 'Bad image' }, 400));
    await expect(
      submitPrice(
        'tok',
        { ean: '7050122120929', price: 24.9, regularPrice: null, store, file: blob(), date: '2026-12-13' },
        f as never,
      ),
    ).rejects.toMatchObject({ status: 400, message: 'Bad image' });
    expect(f).toHaveBeenCalledTimes(1);
  });
});
