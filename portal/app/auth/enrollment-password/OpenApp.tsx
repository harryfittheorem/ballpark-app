'use client';

import { buttonClasses } from '@/components/ui/Button';
import { ANDROID_APP_URL, IOS_APP_URL } from '@/lib/appStores';

/**
 * Next step once the password is saved: one button to the store listing, where
 * the app can be downloaded, updated or opened. A direct app link would fail
 * with a browser error on phones without the app. Client-only: it is rendered
 * after a form submit.
 */
export function OpenApp() {
  const android = /Android/.test(navigator.userAgent);
  const url = android ? ANDROID_APP_URL : IOS_APP_URL;
  if (!url) {
    return (
      <p className="gx-auth-text" style={{ fontSize: 13 }}>
        The Android app is not on Google Play yet. If you already have it, open it and sign in. Otherwise, ask the front desk.
      </p>
    );
  }
  return (
    <a className={buttonClasses({ size: 'lg', block: true })} href={url}>
      Get the app
    </a>
  );
}
