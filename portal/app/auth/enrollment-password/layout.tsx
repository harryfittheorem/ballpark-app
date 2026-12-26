import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { IOS_APP_ID } from '@/lib/appStores';

/** Safari's own banner offers "Open" or "View" depending on whether the app is installed. */
export const metadata: Metadata = { itunes: { appId: IOS_APP_ID } };

export default function EnrollmentPasswordLayout({ children }: { children: ReactNode }) {
  return children;
}
