import { useEffect, useState } from 'react';
import { useColorScheme as useRNColorScheme } from 'react-native';

/**
 * To support static rendering, this value needs to be re-calculated on the client side for web
 */
export function useColorScheme() {
  const [hasHydrated, setHasHydrated] = useState(false);

  useEffect(() => {
    setHasHydrated(true);
  }, []);

  const scheme = useRNColorScheme();
  const colorScheme = scheme === 'light' || scheme === 'dark' ? scheme : null;

  if (hasHydrated) {
    return colorScheme;
  }

  return 'light';
}
