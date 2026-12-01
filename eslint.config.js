// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    // .claude/ inneholder worktrees med egne kopier av koden.
    ignores: ['dist/*', '.claude/**'],
  },
  {
    // Nye React Compiler-regler fra eslint-config-expo 56+. Eksisterende kode
    // bryter dem uten å feile ved kjøring; ryddes opp separat, så bare varsel inntil videre.
    rules: {
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
    },
  },
  {
    // kassal-sync er en egen pakke med egne avhengigheter (scripts/kassal-sync/package.json)
    // som ikke installeres i CI-lintingen. Fra Expo SDK 58 kommer ikke dotenv lenger
    // inn i rotens node_modules via expo.
    files: ['scripts/kassal-sync/**'],
    rules: {
      'import/no-unresolved': ['error', { ignore: ['^dotenv$'] }],
    },
  },
]);
