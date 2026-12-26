import AsyncStorage from '@react-native-async-storage/async-storage';

import type { PosAttempt, PosStore } from './posLive';

const keyFor = (locationId: string) => `owner.pos.sale.${locationId}`;

export const posStore: PosStore = {
  async read(locationId) {
    const raw = await AsyncStorage.getItem(keyFor(locationId));
    if (!raw) return null;
    try {
      return JSON.parse(raw) as PosAttempt;
    } catch {
      return null;
    }
  },
  async write(locationId, attempt) {
    if (attempt) await AsyncStorage.setItem(keyFor(locationId), JSON.stringify(attempt));
    else await AsyncStorage.removeItem(keyFor(locationId));
  },
};
