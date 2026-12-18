import AsyncStorage from '@react-native-async-storage/async-storage';

import type { TodaySnapshot } from './types';

const PREFIX = 'owner-v2-today-v1';

const memory = new Map<string, TodaySnapshot>();

export function todayCacheKey(locationId: string): string {
  return `${PREFIX}:${locationId}`;
}

export function peekTodayCache(locationId: string): TodaySnapshot | null {
  return memory.get(todayCacheKey(locationId)) ?? null;
}

export async function readTodayCache(locationId: string): Promise<TodaySnapshot | null> {
  const key = todayCacheKey(locationId);
  const hot = memory.get(key);
  if (hot) return hot;
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TodaySnapshot;
    if (!parsed || parsed.locationId !== locationId || !Array.isArray(parsed.sessions)) return null;
    memory.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export async function writeTodayCache(snapshot: TodaySnapshot): Promise<void> {
  const key = todayCacheKey(snapshot.locationId);
  memory.set(key, snapshot);
  try {
    await AsyncStorage.setItem(key, JSON.stringify(snapshot));
  } catch {
    // The in-memory copy still hydrates this session if disk is full.
  }
}

/** Test-only reset so flow runs don't leak snapshots across cases. */
export function clearTodayCacheMemory(): void {
  memory.clear();
}
