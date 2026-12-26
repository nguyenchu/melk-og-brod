const { withAndroidManifest } = require('expo/config-plugins');

// expo-image-picker ber om CAMERA-tillatelsen. Uten denne linjen regner Google
// Play da kamera som et krav, og skjuler appen for enheter uten kamera bak.
// Kameraet er valgfritt: brukeren kan også velge et bilde av prislappen.
const FEATURE = 'android.hardware.camera';

module.exports = function withOptionalCamera(config) {
  return withAndroidManifest(config, (cfg) => {
    const { manifest } = cfg.modResults;
    const others = (manifest['uses-feature'] ?? []).filter((f) => f.$['android:name'] !== FEATURE);
    manifest['uses-feature'] = [
      ...others,
      { $: { 'android:name': FEATURE, 'android:required': 'false' } },
    ];
    return cfg;
  });
};
