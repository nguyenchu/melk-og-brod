# Matkupp 🛒

Finn **ekte** dagligvaretilbud på tvers av alle norske kjeder — med en lokketilbud-detektor
basert på prishistorikk fra [Kassal.app](https://kassal.app). Expo (Android + iOS + web).

## Problemet
«Tilbud» i norske dagligvarebutikker er ofte bare normalpris med en rød lapp. Matkupp sjekker
påstanden mot prishistorikken: et tilbud regnes først som **ekte** når prisen i dag er klart lavere
enn det butikken vanligvis tar. I tillegg får du prisen på samme vare i alle kjeder på ett sted,
så du ser hvem som er billigst akkurat nå.

## Slik fungerer 90-dagers-medianen
For hver vare og hver butikk gjør syncen dette (`scripts/kassal-sync/sync.ts`):

1. Henter prishistorikken til butikken for de siste **90 dagene** (`WINDOW_DAYS`) og legger til
   dagens pris.
2. Regner ut **medianen** av disse prisene — butikkens egen «normalpris». Median i stedet for
   snitt, fordi noen få tilbudsdager ikke skal dra normalprisen ned.
3. Har butikken under 4 prispunkter (`MIN_POINTS`), stoler vi ikke på medianen og viser
   ingen prisfall.
4. Prisfall = `(median − nåpris) / median`. Fall på 85 % eller mer (`MAX_DROP_PCT`) kuttes, siden de
   nesten alltid er feil i kilden (f.eks. pris per kg mot pris per stk).
5. Medianen er **per butikk**, aldri felles for alle kjeder. Ellers ville en billigkjede alltid
   se ut som «tilbud» fordi dyrere kjeder drar en felles median opp.

Appen regner en vare som aktivt tilbud fra 5 % ekte prisfall (`ACTIVE_DEAL_DROP_PCT` i `lib/deals.ts`). Priser Kassal ikke har oppdatert på
over 10 dager (`MAX_PRICE_AGE_DAYS`) droppes, fordi kjeden trolig ikke fører varen lenger.

## Arkitektur
```
Kassal.app ──┐
             ├─► nattlig sync-jobb (Node/tsx) ─► products.json ─► statisk web-rot ─► Expo-app
Open Prices ─┘      regner ut 90-dagers-median    open-prices.json                   (Android/iOS/web)
```
- **Pipeline** ([scripts/kassal-sync](scripts/kassal-sync)): kjører nattlig, henter priser fra
  [Kassal.app](https://kassal.app) og [Open Prices](https://prices.openfoodfacts.org), og skriver
  statiske JSON-filer. Open Prices-data (ODbL-lisens) holdes i en egen fil og flettes først på enheten.
- **App** (Expo + expo-router, TypeScript): henter JSON-filene, cacher dem lokalt, og søker,
  rangerer og filtrerer på enheten. Ingen database, og API-tokenet ligger aldri i app-bundelen.
- **Varsler** (`scripts/super-deal-push.mts`, `deploy/`): en egen tjeneste sjekker katalogen
  hvert kvarter og sender push om kjempetilbud.

## Teknologi
Expo 54 / React Native 0.81 · expo-router · TypeScript · Vitest · ESLint · GitHub Actions (CI på
Linux og Windows) · systemd + nginx for sync og push.

## Tester
```bash
npm install
npm test          # Vitest: prislogikk, tilbudsdeteksjon, handlekurv, sync-hjelpere
npx tsc --noEmit  # typesjekk
npm run lint
```

## Kjør syncen
```bash
cd scripts/kassal-sync
npm install
KASSAL_API_TOKEN=... OUT_DIR=./out npx tsx sync.ts   # → out/products.json
# DRY_RUN=1 henter+regner uten å skrive · MAX_TERMS=8 for rask test
```
Last `out/products.json` opp dit appen leser den.

**Nattlig kjøring – anbefalt som cron på egen server** (null GitHub Actions-kostnad). Skriv
rett til web-roten, så slipper du opplasting:
```cron
# /etc/cron.d/matkupp  (token i scripts/kassal-sync/.env på serveren)
5 4 * * *  www-data  cd /srv/melk-og-brod/scripts/kassal-sync && OUT_DIR=/var/www/matkupp /usr/bin/npm run sync >> /var/log/matkupp-sync.log 2>&1
```
`.github/workflows/kassal-sync.yml` finnes også, men kjører **kun manuelt** (workflow_dispatch)
for å unngå daglig Actions-forbruk.

## Kjør lokalt
Kjør først syncen under for å få en `products.json`, eller pek appen mot en eksisterende.
```bash
npm install
EXPO_PUBLIC_DATA_URL=https://din-server/products.json npx expo start
```

## Lokketilbud-logikk
For hver butikk sammenlignes nåprisen mot **samme butikks** median siste 90 dager. Er prisen
mer enn terskelen under medianen, er det et ekte prisfall — ikke bare normalpris med tilbudsmerke.
Overskriften per vare er butikken med størst ekte fall; `stores` viser pris i alle kjeder, og
`cheapest_*` hvem som er billigst akkurat nå.

## Pushvarsler for kjempetilbud

- Kopier `scripts/super-deal-push.mts` og `lib/super-deals.ts` til tilsvarende
  stier under `/opt/matkupp` på serveren. Tjenestene bruker Node 22.23 eller nyere på
  `/usr/bin/node` og systembrukeren `matkupp-push`.
- Installer systemd-enhetene fra `deploy/`, kjør `systemctl daemon-reload`
  og `systemctl enable --now matkupp-push.service`. Legg til
  `/api/push/subscription` fra nginx-eksempelet i det aktive HTTPS-oppsettet.
- Aktiver `matkupp-push.timer` for å sjekke den publiserte katalogen hvert
  kvarter. Som alternativ kan GitHub Actions starte tjenesten etter prissynk.
  Gi da deploy-brukeren sudo-tilgang til akkurat
  `/usr/bin/systemctl start matkupp-push-send.service` uten passord. Sett
  GitHub Actions-variabelen `MATKUPP_PUSH_ENABLED=true` når serveren er klar.
- Sett `EXPO_PUBLIC_PUSH_URL` til den fullstendige HTTPS-adressen til
  abonnement-endepunktet i EAS. Konfigurer Android FCM v1 og iOS APNs
  for Expo-prosjektet før ny appbygging. Test på en enhet før aktivering.
- SQLite-fila i `/var/lib/matkupp-push` lagrer enhets-ID-er og utsendinger.
  Behold den ved utrulling slik at ukesgrensen og kampanjehistorikken består.

### Chrome

- Kopier også `scripts/super-deal-web-push.mts` til `/opt/matkupp/scripts/`.
  Installer den låste `web-push`-versjonen fra package.json i `/opt/matkupp`.
- Lag ett VAPID-nøkkelpar med `npx web-push generate-vapid-keys`. Lagre
  `MATKUPP_VAPID_PUBLIC_KEY`, `MATKUPP_VAPID_PRIVATE_KEY`,
  `MATKUPP_VAPID_SUBJECT` (kontaktadresse med `mailto:`) og
  `MATKUPP_WEB_ORIGIN=https://matkupp.nguyenchu.com` i
  `/etc/matkupp-push.env` med tilgang bare for root. Behold nøkkelparet ved
  oppgraderinger. Systemd leser fila for begge tjenestene.
- Legg til `/api/push/web` i aktivt nginx-oppsett og publiser webappen.
  Åpne Matkupp i Chrome og velg **Innstillinger → Varsle om kjempetilbud**.
