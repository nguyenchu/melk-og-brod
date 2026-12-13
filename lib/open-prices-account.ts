import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import type { Session, Store } from './open-prices-api';

// Innloggingen til Open Food Facts. Bare innloggingsnøkkelen og brukernavnet
// lagres, aldri passordet. På telefon ligger nøkkelen i det krypterte
// nøkkellageret (Keychain/Keystore). Web har ikke noe slikt, så der brukes
// nettleserens lokale lagring.
const SESSION_KEY = 'openprices.session.v1';
const LAST_STORE_KEY = 'openprices.last-store.v1';
const isWeb = process.env.EXPO_OS === 'web';

let sessionCache: Session | null | undefined;
const listeners = new Set<() => void>();

function isSession(value: unknown): value is Session {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<Session>;
  return typeof v.userId === 'string' && !!v.userId && typeof v.token === 'string' && !!v.token;
}

async function readRaw(): Promise<string | null> {
  return isWeb ? AsyncStorage.getItem(SESSION_KEY) : SecureStore.getItemAsync(SESSION_KEY);
}

export async function getSession(): Promise<Session | null> {
  if (sessionCache !== undefined) return sessionCache;
  try {
    const raw = await readRaw();
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    sessionCache = isSession(parsed) ? parsed : null;
  } catch {
    // Ødelagt eller uleselig lagring: behandles som utlogget, uten å cache,
    // så neste kall prøver igjen.
    return null;
  }
  return sessionCache;
}

export async function saveSession(session: Session): Promise<void> {
  const raw = JSON.stringify(session);
  if (isWeb) await AsyncStorage.setItem(SESSION_KEY, raw);
  else await SecureStore.setItemAsync(SESSION_KEY, raw);
  sessionCache = session;
  listeners.forEach((l) => l());
}

export async function clearSession(): Promise<void> {
  try {
    if (isWeb) await AsyncStorage.removeItem(SESSION_KEY);
    else await SecureStore.deleteItemAsync(SESSION_KEY);
  } finally {
    sessionCache = null;
    listeners.forEach((l) => l());
  }
}

/** Innlogget bruker, eller null. undefined mens lagringen leses. */
export function useOpenPricesSession(): Session | null | undefined {
  const [session, setSession] = useState<Session | null | undefined>(sessionCache);
  useEffect(() => {
    let alive = true;
    const sync = () => {
      getSession().then((s) => alive && setSession(s));
    };
    listeners.add(sync);
    sync();
    return () => {
      alive = false;
      listeners.delete(sync);
    };
  }, []);
  return session;
}

function isStore(value: unknown): value is Store {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<Store>;
  return (
    typeof v.osmId === 'number' &&
    (v.osmType === 'NODE' || v.osmType === 'WAY' || v.osmType === 'RELATION') &&
    typeof v.name === 'string' &&
    typeof v.address === 'string'
  );
}

/** Butikken brukeren sist registrerte en pris i, så den slipper å søkes opp hver gang. */
export async function getLastStore(): Promise<Store | null> {
  try {
    const raw = await AsyncStorage.getItem(LAST_STORE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return isStore(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveLastStore(store: Store): Promise<void> {
  try {
    await AsyncStorage.setItem(LAST_STORE_KEY, JSON.stringify(store));
  } catch {
    // best effort
  }
}
