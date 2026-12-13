import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { openBrowserAsync } from 'expo-web-browser';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  OFF_SIGNUP_URL,
  OpenPricesError,
  isValidEan,
  login,
  parsePrice,
  searchStores,
  submitPrice,
  type Store,
  type UploadFile,
} from '@/lib/open-prices-api';
import {
  clearSession,
  getLastStore,
  saveLastStore,
  saveSession,
  useOpenPricesSession,
} from '@/lib/open-prices-account';
import { storeBelongsToChain } from '@/lib/chains';
import type { MenyProduct } from '@/lib/types';

const isWeb = process.env.EXPO_OS === 'web';

type Photo = { uri: string; file: UploadFile };

function messageOf(e: unknown) {
  return e instanceof Error && e.message ? e.message : 'Noe gikk galt. Prøv igjen.';
}

/** Registrer en pris i Open Food Facts Prices: butikk, pris og bilde av prislappen. */
export function SubmitPriceModal({
  deal,
  chain,
  onClose,
}: {
  deal: MenyProduct;
  /** Kjeden brukeren ble bedt om å registrere pris hos. Fyller butikksøket. */
  chain?: string;
  onClose: () => void;
}) {
  const session = useOpenPricesSession();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const [store, setStore] = useState<Store | null>(null);
  const [query, setQuery] = useState(chain ?? '');
  const [results, setResults] = useState<Store[] | null>(null);
  const [searching, setSearching] = useState(false);

  const [priceText, setPriceText] = useState('');
  const [discounted, setDiscounted] = useState(false);
  const [regularText, setRegularText] = useState('');
  const [photo, setPhoto] = useState<Photo | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    getLastStore().then((s) => {
      // Siste butikk gjelder bare hvis den hører til kjeden vi spør om.
      if (!s || (chain && !storeBelongsToChain(s.name, chain))) return;
      setStore((current) => current ?? s);
    });
  }, [chain]);

  const eanOk = isValidEan(deal.ean);

  async function onLogin() {
    if (!username.trim() || !password) {
      setError('Skriv inn brukernavn og passord.');
      return;
    }
    setLoggingIn(true);
    setError(null);
    try {
      await saveSession(await login(username, password));
      setPassword('');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setLoggingIn(false);
    }
  }

  async function onSearch() {
    setSearching(true);
    setError(null);
    try {
      const found = await searchStores(query);
      setResults(found);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setSearching(false);
    }
  }

  async function pick(fromCamera: boolean) {
    setError(null);
    try {
      if (fromCamera && !isWeb) {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          setError('Kameraet er ikke tillatt. Slå det på i innstillingene, eller velg et bilde.');
          return;
        }
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7 };
      const res = fromCamera
        ? await ImagePicker.launchCameraAsync(options)
        : await ImagePicker.launchImageLibraryAsync(options);
      if (res.canceled || !res.assets[0]) return;
      const asset = res.assets[0];
      const file: UploadFile = isWeb
        ? await (await fetch(asset.uri)).blob()
        : { uri: asset.uri, name: 'prislapp.jpg', type: asset.mimeType ?? 'image/jpeg' };
      setPhoto({ uri: asset.uri, file });
    } catch (e) {
      setError(messageOf(e));
    }
  }

  async function onSubmit() {
    if (!session || !store || !photo || !isValidEan(deal.ean)) return;
    const price = parsePrice(priceText);
    if (price == null) {
      setError('Skriv inn prisen slik den står på prislappen, for eksempel 29,90.');
      return;
    }
    let regularPrice: number | null = null;
    if (discounted) {
      regularPrice = parsePrice(regularText);
      if (regularPrice == null || regularPrice <= price) {
        setError('Ordinærprisen må være høyere enn tilbudsprisen.');
        return;
      }
    }
    setSubmitting(true);
    setError(null);
    try {
      await submitPrice(session.token, {
        ean: deal.ean,
        price,
        regularPrice,
        store,
        file: photo.file,
      });
      await saveLastStore(store);
      setDone(true);
    } catch (e) {
      if (e instanceof OpenPricesError && e.status === 401) await clearSession();
      setError(messageOf(e));
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit = !!store && !!photo && priceText.trim().length > 0 && !submitting;

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.sheet}>
        <View style={styles.handle} />
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>Registrer pris</Text>
          <Text style={styles.product} numberOfLines={2}>
            {deal.name}
          </Text>

          {done ? (
            <View style={styles.block}>
              <View style={styles.doneRow}>
                <Ionicons name="checkmark-circle" size={22} color="#0B6B3A" />
                <Text style={styles.doneTitle}>Takk! Prisen er sendt.</Text>
              </View>
              <Text style={styles.hint}>
                Den vises hos Open Food Facts nå og kommer med i Matkupp etter neste oppdatering i
                natt.
              </Text>
              <Pressable style={styles.primary} onPress={onClose} accessibilityRole="button">
                <Text style={styles.primaryText}>Lukk</Text>
              </Pressable>
            </View>
          ) : !eanOk ? (
            <Text style={styles.hint}>
              Denne varen har ingen strekkode vi kan bruke (løsvekt), så den kan ikke registreres.
            </Text>
          ) : session === undefined ? (
            <ActivityIndicator style={{ marginVertical: 24 }} />
          ) : session === null ? (
            <View style={styles.block}>
              <Text style={styles.hint}>
                Prisene deles med Open Food Facts, et åpent og gratis prisregister. Du trenger en
                konto der. Passordet ditt lagres ikke i Matkupp, bare en innloggingsnøkkel på
                telefonen.
              </Text>
              <TextInput
                style={styles.input}
                value={username}
                onChangeText={setUsername}
                placeholder="Brukernavn hos Open Food Facts"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="username"
                accessibilityLabel="Brukernavn"
              />
              <TextInput
                style={styles.input}
                value={password}
                onChangeText={setPassword}
                placeholder="Passord"
                secureTextEntry
                autoCapitalize="none"
                autoComplete="current-password"
                accessibilityLabel="Passord"
                onSubmitEditing={onLogin}
              />
              <Pressable
                style={[styles.primary, loggingIn && styles.disabled]}
                onPress={onLogin}
                disabled={loggingIn}
                accessibilityRole="button"
              >
                <Text style={styles.primaryText}>{loggingIn ? 'Logger inn…' : 'Logg inn'}</Text>
              </Pressable>
              <Pressable
                onPress={() => openBrowserAsync(OFF_SIGNUP_URL).catch(() => {})}
                accessibilityRole="link"
              >
                <Text style={styles.link}>Opprett konto hos Open Food Facts</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.block}>
              <Text style={styles.label}>Butikk</Text>
              {store ? (
                <View style={styles.storeRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.storeName}>{store.name}</Text>
                    {store.address ? (
                      <Text style={styles.storeAddress}>{store.address}</Text>
                    ) : null}
                  </View>
                  <Pressable
                    onPress={() => {
                      setStore(null);
                      setResults(null);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Bytt butikk"
                  >
                    <Text style={styles.link}>Bytt</Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  <View style={styles.searchRow}>
                    <TextInput
                      style={[styles.input, { flex: 1 }]}
                      value={query}
                      onChangeText={setQuery}
                      placeholder="Søk, for eksempel «Rema Kokstad»"
                      autoCorrect={false}
                      returnKeyType="search"
                      onSubmitEditing={onSearch}
                      accessibilityLabel="Søk etter butikk"
                    />
                    <Pressable
                      style={[styles.searchBtn, searching && styles.disabled]}
                      onPress={onSearch}
                      disabled={searching}
                      accessibilityRole="button"
                      accessibilityLabel="Søk"
                    >
                      <Ionicons name="search" size={18} color="#fff" />
                    </Pressable>
                  </View>
                  {searching ? <ActivityIndicator /> : null}
                  {results?.length === 0 ? (
                    <Text style={styles.hint}>
                      Fant ingen butikker. Prøv med kjede og sted, for eksempel «KIWI Bergen».
                    </Text>
                  ) : null}
                  {results?.map((s) => (
                    <Pressable
                      key={`${s.osmType}${s.osmId}`}
                      style={styles.resultRow}
                      onPress={() => setStore(s)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.storeName}>{s.name}</Text>
                      {s.address ? <Text style={styles.storeAddress}>{s.address}</Text> : null}
                    </Pressable>
                  ))}
                </>
              )}

              <Text style={styles.label}>Pris på prislappen</Text>
              <TextInput
                style={styles.input}
                value={priceText}
                onChangeText={setPriceText}
                placeholder="29,90"
                keyboardType="decimal-pad"
                accessibilityLabel="Pris"
              />
              <Pressable
                style={styles.checkRow}
                onPress={() => setDiscounted((d) => !d)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: discounted }}
              >
                <Ionicons
                  name={discounted ? 'checkbox' : 'square-outline'}
                  size={22}
                  color={discounted ? '#E10A0A' : '#aaa'}
                />
                <Text style={styles.checkLabel}>Dette er en tilbudspris</Text>
              </Pressable>
              {discounted ? (
                <TextInput
                  style={styles.input}
                  value={regularText}
                  onChangeText={setRegularText}
                  placeholder="Ordinærpris (før tilbud)"
                  keyboardType="decimal-pad"
                  accessibilityLabel="Ordinærpris"
                />
              ) : null}

              <Text style={styles.label}>Bilde av prislappen</Text>
              {photo ? (
                <Image source={photo.uri} style={styles.photo} contentFit="contain" />
              ) : null}
              <View style={styles.photoButtons}>
                <Pressable
                  style={styles.secondary}
                  onPress={() => pick(true)}
                  accessibilityRole="button"
                >
                  <Ionicons name="camera-outline" size={18} color="#E10A0A" />
                  <Text style={styles.secondaryText}>{photo ? 'Ta nytt' : 'Ta bilde'}</Text>
                </Pressable>
                <Pressable
                  style={styles.secondary}
                  onPress={() => pick(false)}
                  accessibilityRole="button"
                >
                  <Ionicons name="images-outline" size={18} color="#E10A0A" />
                  <Text style={styles.secondaryText}>Velg bilde</Text>
                </Pressable>
              </View>

              <Text style={styles.hint}>
                Bildet og prisen blir offentlige hos Open Food Facts, under åpen lisens (ODbL). Ta
                bare bilde av prislappen, ikke av personer eller kvitteringer.
              </Text>

              <Pressable
                style={[styles.primary, !canSubmit && styles.disabled]}
                onPress={onSubmit}
                disabled={!canSubmit}
                accessibilityRole="button"
              >
                <Text style={styles.primaryText}>{submitting ? 'Sender…' : 'Send inn pris'}</Text>
              </Pressable>

              <Text style={styles.account}>
                Logget inn som {session.userId}.{' '}
                <Text style={styles.link} onPress={() => clearSession()}>
                  Logg ut
                </Text>
              </Text>
            </View>
          )}

          {error ? (
            <Text style={styles.error} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  account: { fontSize: 12, color: '#888', marginTop: 4 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.3)' },
  block: { gap: 10, marginTop: 8 },
  checkLabel: { fontSize: 15, color: '#222' },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 36 },
  content: { padding: 20, gap: 6 },
  disabled: { opacity: 0.45 },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  doneTitle: { fontSize: 16, fontWeight: '700', color: '#0B6B3A' },
  error: { color: '#B00020', fontSize: 13, marginTop: 10 },
  handle: {
    width: 36,
    height: 4,
    backgroundColor: '#ddd',
    borderRadius: 2,
    alignSelf: 'center',
    marginTop: 10,
    marginBottom: 4,
  },
  hint: { fontSize: 12, color: '#777', lineHeight: 17 },
  input: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#111',
    backgroundColor: '#fff',
  },
  label: { fontSize: 13, fontWeight: '700', color: '#333', marginTop: 6 },
  link: { fontSize: 13, color: '#005B99', fontWeight: '600' },
  photo: { width: '100%', height: 180, backgroundColor: '#f6f6f6', borderRadius: 10 },
  photoButtons: { flexDirection: 'row', gap: 10 },
  primary: {
    backgroundColor: '#E10A0A',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    marginTop: 4,
  },
  primaryText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  product: { fontSize: 14, color: '#666' },
  resultRow: {
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#eee',
    minHeight: 44,
  },
  searchBtn: {
    backgroundColor: '#E10A0A',
    borderRadius: 10,
    width: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchRow: { flexDirection: 'row', gap: 8 },
  secondary: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: '#E10A0A',
    borderRadius: 12,
    paddingVertical: 11,
  },
  secondaryText: { color: '#E10A0A', fontSize: 14, fontWeight: '600' },
  sheet: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingBottom: 32,
    maxHeight: '90%',
  },
  storeAddress: { fontSize: 12, color: '#888' },
  storeName: { fontSize: 15, fontWeight: '600', color: '#222' },
  storeRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 17, fontWeight: '700', color: '#111' },
});
