'use client';

import { useState } from 'react';
import { Button } from '@/components/ui';

export function ShareReview() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('Anyone with the link can view the samples for seven days.');
  const [fallback, setFallback] = useState('');
  async function copy() {
    setBusy(true);
    setFallback('');
    setMessage('Creating review link…');
    try {
      const response = await fetch('/api/owner/dashboard-review', { method: 'POST', redirect: 'error' });
      if (!response.ok) throw new Error();
      const { path, expires } = await response.json();
      // Use the browser-facing origin, not the internal Next proxy address.
      const url = new URL(path, window.location.origin).href;
      const expiry = new Date(expires).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'long' });
      try {
        await navigator.clipboard.writeText(url);
        setMessage(`Link copied. Expires ${expiry}.`);
      } catch {
        setFallback(url);
        setMessage(`Copy the link below manually. Expires ${expiry}.`);
      }
    } catch {
      setMessage('Could not create a review link. Check your owner session and try again.');
    } finally {
      setBusy(false);
    }
  }
  return <div style={{ display: 'grid', gap: 8, justifyItems: 'start', fontSize: 14 }}>
    <Button onClick={copy} loading={busy}>Copy review link</Button>
    <span role="status">{message}</span>
    {fallback && <input style={{ width: '100%' }} aria-label="Review URL" readOnly value={fallback} onFocus={e => e.target.select()} />}
  </div>;
}
