import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  isSuperDealPushEnabled,
  setSuperDealPushEnabled,
  supportsSuperDealPush,
} from '@/lib/super-deal-notifications';

import { prepareWebPush } from '@/lib/super-deal-web-push';
import { clearSession, useOpenPricesSession } from '@/lib/open-prices-account';
import {
  OPEN_PRICES_ATTRIBUTION,
  OPEN_PRICES_LICENSE_URL,
  OPEN_PRICES_SOURCE_URL,
} from '@/lib/open-prices';

const PRIVACY_URL = 'https://nguyenchu.com/privacy/';
const ONBOARDING_KEY = 'onboarding.v1.completed';

export default function SettingsScreen() {
  const router = useRouter();
  const [resetting, setResetting] = useState(false);
  const [pushEnabled, setPushEnabled] = useState<boolean | null>(null);
  const [webPush, setWebPush] = useState<Awaited<ReturnType<typeof prepareWebPush>>>(null);
  const [savingPush, setSavingPush] = useState(false);
  const offSession = useOpenPricesSession();

  useEffect(() => {
    if (supportsSuperDealPush) {
      isSuperDealPushEnabled().then(setPushEnabled).catch(() => setPushEnabled(false));
      return;
    }
    let mounted = true;
    prepareWebPush().then((push) => {
      if (!mounted || !push) return;
      setWebPush(push);
      setPushEnabled(push.enabled);
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);

  async function togglePush() {
    if (savingPush || pushEnabled === null) return;
    setSavingPush(true);
    try {
      if (webPush) {
        await webPush.setEnabled(!pushEnabled);
        setPushEnabled(!pushEnabled);
      } else {
        await setSuperDealPushEnabled(!pushEnabled);
      }
    } catch (error) {
      Alert.alert('Kjempetilbud', error instanceof Error ? error.message : 'Prøv igjen.');
    } finally {
      if (!webPush) await isSuperDealPushEnabled().then(setPushEnabled).catch(() => {});
      setSavingPush(false);
    }
  }

  const version = Constants.expoConfig?.version ?? '—';
  const buildNumber =
    Constants.nativeBuildVersion ??
    (Constants.expoConfig as any)?.android?.versionCode ??
    (Constants.expoConfig as any)?.ios?.buildNumber ??
    '—';

  async function onResetOnboarding() {
    setResetting(true);
    try {
      await AsyncStorage.removeItem(ONBOARDING_KEY);
      Alert.alert('Klart', 'Velkomst-skjermen vises ved neste app-oppstart.');
    } finally {
      setResetting(false);
    }
  }

  function onOpenPrivacy() {
    WebBrowser.openBrowserAsync(PRIVACY_URL).catch(() => {});
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Section title="Om appen">
        <Row label="Versjon" value={`${version} (${buildNumber})`} />
        <Row label="Datakilde" value="Kassal.app og Open Food Facts Prices" />
      </Section>

      <Section title="Kilder og lisens">
        <ActionRow
          icon="pricetags-outline"
          label="Open Food Facts Prices"
          onPress={() => WebBrowser.openBrowserAsync(OPEN_PRICES_SOURCE_URL).catch(() => {})}
          chevron
        />
        <ActionRow
          icon="document-text-outline"
          label="Open Database License (ODbL)"
          onPress={() => WebBrowser.openBrowserAsync(OPEN_PRICES_LICENSE_URL).catch(() => {})}
          chevron
        />
        <Hint>
          {OPEN_PRICES_ATTRIBUTION} Prisene er registrert av frivillige og merket «sett» med dato
          i appen. Øvrige priser kommer fra Kassal.app.
        </Hint>
      </Section>

      {(supportsSuperDealPush || webPush) && (
        <Section title="Varsler">
          <ActionRow
            icon="notifications-outline"
            label={savingPush || pushEnabled === null ? 'Vent litt…' : pushEnabled ? 'Slå av kjempetilbud' : 'Varsle om kjempetilbud'}
            onPress={togglePush}
          />
          <Hint>
            Maks ett varsel per uke. Hvis du slår på varsler, lagrer vi en varslings-ID for enheten.
          </Hint>
        </Section>
      )}

      {offSession ? (
        <Section title="Open Food Facts">
          <Row label="Logget inn som" value={offSession.userId} />
          <ActionRow icon="log-out-outline" label="Logg ut" onPress={() => clearSession()} />
          <Hint>Prisene du registrerer sendes til Open Food Facts med denne kontoen.</Hint>
        </Section>
      ) : null}

      <Section title="Personvern">
        <ActionRow
          icon="shield-checkmark-outline"
          label="Personvernerklæring"
          onPress={onOpenPrivacy}
          chevron
        />
        <Hint>
          Handlelista lagres lokalt på telefonen din. Vi samler ikke brukerkontoer, plassering eller
          analytikk. Registrerer du en pris, sendes den med bilde av prislappen til Open Food
          Facts, der den blir offentlig.
        </Hint>
      </Section>

      <Section title="Avansert">
        <ActionRow
          icon="refresh-outline"
          label={resetting ? 'Tilbakestiller…' : 'Vis velkomst på nytt'}
          onPress={onResetOnboarding}
        />
      </Section>

      {/* Åpnes siden direkte (en lenke eller en oppdatering på web), finnes
          ingen skjerm å gå tilbake til, og back() gjør ingenting. */}
      <Pressable
        style={styles.closeBtn}
        onPress={() => (router.canGoBack() ? router.back() : router.replace('/deals'))}>
        <Text style={styles.closeBtnText}>Lukk</Text>
      </Pressable>
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.sectionCard}>{children}</View>
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value}</Text>
    </View>
  );
}

function ActionRow({
  icon,
  label,
  onPress,
  chevron,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  chevron?: boolean;
}) {
  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      onPress={onPress}
    >
      <View style={styles.actionLabel}>
        <Ionicons name={icon} size={18} color="#E10A0A" />
        <Text style={[styles.rowLabel, { color: '#111' }]}>{label}</Text>
      </View>
      {chevron ? <Ionicons name="chevron-forward" size={18} color="#bbb" /> : null}
    </Pressable>
  );
}

function Hint({ children }: { children: React.ReactNode }) {
  return <Text style={styles.hint}>{children}</Text>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f7' },
  content: { padding: 16, paddingBottom: 48, gap: 24 },
  section: { gap: 8 },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: '#888',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    paddingHorizontal: 4,
  },
  sectionCard: { backgroundColor: '#fff', borderRadius: 12, overflow: 'hidden' },
  row: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#eee',
  },
  rowPressed: { backgroundColor: '#f9f9fb' },
  rowLabel: { fontSize: 15, color: '#444' },
  rowValue: { fontSize: 14, color: '#888' },
  actionLabel: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  hint: { fontSize: 12, color: '#888', paddingHorizontal: 16, paddingVertical: 10, lineHeight: 17 },
  closeBtn: {
    backgroundColor: '#fff',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  closeBtnText: { color: '#E10A0A', fontSize: 15, fontWeight: '700' },
});
