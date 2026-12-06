import { useColorScheme as useRNColorScheme } from 'react-native';

// RN 0.83+ kan gi 'unspecified'; appen kjenner bare 'light' og 'dark'.
export function useColorScheme(): 'light' | 'dark' | null {
  const scheme = useRNColorScheme();
  return scheme === 'light' || scheme === 'dark' ? scheme : null;
}
