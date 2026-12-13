import { beforeEach, expect, it, vi } from 'vitest';

const secure = vi.hoisted(() => new Map<string, string>());
const local = vi.hoisted(() => new Map<string, string>());

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (k: string) => secure.get(k) ?? null),
  setItemAsync: vi.fn(async (k: string, v: string) => void secure.set(k, v)),
  deleteItemAsync: vi.fn(async (k: string) => void secure.delete(k)),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (k: string) => local.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => void local.set(k, v)),
    removeItem: vi.fn(async (k: string) => void local.delete(k)),
  },
}));

const KEY = 'openprices.session.v1';

beforeEach(() => {
  secure.clear();
  local.clear();
  vi.resetModules();
});

it('er utlogget når ingenting er lagret', async () => {
  const { getSession } = await import('./open-prices-account');
  await expect(getSession()).resolves.toBeNull();
});

it('lagrer innloggingen i nøkkellageret og aldri i vanlig lagring', async () => {
  const { getSession, saveSession } = await import('./open-prices-account');
  await saveSession({ userId: 'kari', token: 'tok' });
  expect(JSON.parse(secure.get(KEY)!)).toEqual({ userId: 'kari', token: 'tok' });
  expect(local.has(KEY)).toBe(false);
  await expect(getSession()).resolves.toEqual({ userId: 'kari', token: 'tok' });
});

it('leser en innlogging fra en tidligere økt', async () => {
  secure.set(KEY, JSON.stringify({ userId: 'ola', token: 'abc' }));
  const { getSession } = await import('./open-prices-account');
  await expect(getSession()).resolves.toEqual({ userId: 'ola', token: 'abc' });
});

it.each([['ikke json'], ['{"userId":"x"}'], ['"tekst"'], ['null']])(
  'behandler ødelagt lagring (%s) som utlogget',
  async (raw) => {
    secure.set(KEY, raw);
    const { getSession } = await import('./open-prices-account');
    await expect(getSession()).resolves.toBeNull();
  },
);

it('logger ut ved å fjerne nøkkelen', async () => {
  const { getSession, saveSession, clearSession } = await import('./open-prices-account');
  await saveSession({ userId: 'kari', token: 'tok' });
  await clearSession();
  expect(secure.has(KEY)).toBe(false);
  await expect(getSession()).resolves.toBeNull();
});

it('husker sist brukte butikk og ignorerer ugyldige data', async () => {
  const { getLastStore, saveLastStore } = await import('./open-prices-account');
  await expect(getLastStore()).resolves.toBeNull();
  const store = { osmId: 1, osmType: 'NODE' as const, name: 'Rema 1000', address: 'Bergen' };
  await saveLastStore(store);
  await expect(getLastStore()).resolves.toEqual(store);
  local.set('openprices.last-store.v1', '{"osmId":"x"}');
  await expect(getLastStore()).resolves.toBeNull();
});
