import { Platform } from 'react-native';

export type QaSurface = 'owner' | 'member';

export type OwnerShot =
  | 'today'
  | 'attendance'
  | 'attendance-sheet'
  | 'manage'
  | 'profile'
  | 'people'
  | 'messages'
  | 'money'
  | 'weekly'
  | 'take-payment'
  | 'split-pay'
  | 'new-member'
  | 'waiver';

function search(): URLSearchParams | null {
  if (process.env.EXPO_PUBLIC_OWNER_V2_QA !== '1') return null;
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search);
}

/** Production builds leave this null. The QA server sets EXPO_PUBLIC_OWNER_V2_QA. */
export function readQaSurface(): QaSurface | null {
  const params = search();
  const value = params?.get('qa');
  if (value === 'owner' || value === 'member') return value;
  return null;
}

export function readOwnerShot(): OwnerShot {
  const value = search()?.get('shot');
  if (
    value === 'attendance' ||
    value === 'attendance-sheet' ||
    value === 'manage' ||
    value === 'profile' ||
    value === 'people' ||
    value === 'messages' ||
    value === 'money' ||
    value === 'weekly' ||
    value === 'take-payment' ||
    value === 'split-pay' ||
    value === 'new-member' ||
    value === 'waiver'
  ) {
    return value;
  }
  return 'today';
}

export function holdFreshOnLoad(): boolean {
  return search()?.get('holdFresh') === '1';
}

export interface OwnerQaBridge {
  failNextSend: () => void;
  failNextCharge: () => void;
  releaseFresh: () => void;
  purgeE2e: () => void;
}

export function publishQaBridge(bridge: OwnerQaBridge | null): void {
  if (process.env.EXPO_PUBLIC_OWNER_V2_QA !== '1' || typeof window === 'undefined') return;
  const host = window as Window & { __ownerQa?: OwnerQaBridge | null };
  host.__ownerQa = bridge;
}
