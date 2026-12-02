'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckCircle2, KeyRound } from 'lucide-react';
import { GlassAlert, GlassAuthHeader, GlassPublicFrame } from '@/components/glass/GlassPublicFrame';
import { Button } from '@/components/ui/Button';
import { BallLoader } from '@/components/ui/Loader';
import { PasswordInput } from '@/components/ui/PasswordInput';

export default function EnrollmentPasswordPage() {
  const [tokenHash, setTokenHash] = useState('');
  const [tokenReady, setTokenReady] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const tokenRead = useRef(false);

  useEffect(() => {
    if (tokenRead.current) return;
    tokenRead.current = true;
    const hash = new URLSearchParams(window.location.search).get('token_hash') ?? '';
    setTokenHash(hash);
    setTokenReady(true);
    if (hash) window.history.replaceState(null, '', window.location.pathname);
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (!tokenHash) {
      setError('This password link is missing or has expired. Ask the front desk to send a new enrollment link.');
      return;
    }
    if (password.length < 8 || password.length > 128) {
      setError('Choose a password between 8 and 128 characters.');
      return;
    }
    if (password !== confirmation) {
      setError('The passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch('/api/auth/enrollment-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token_hash: tokenHash, password }),
      });
      const body = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !body?.ok) {
        const returnedMessage = body?.error || 'We could not save your password. Please try again.';
        const tokenEchoed = [tokenHash, encodeURIComponent(tokenHash)].some(value => returnedMessage.includes(value));
        setError(tokenEchoed ? 'We could not save your password. Please try again or ask the front desk for a new link.' : returnedMessage);
        return;
      }
      setSaved(true);
      setTokenHash('');
      setPassword('');
      setConfirmation('');
    } catch {
      setError('We could not reach Clubhouse. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <GlassPublicFrame>
      <section className="gx-panel gx-auth">
        <GlassAuthHeader
          icon={saved ? <CheckCircle2 size={22} /> : <KeyRound size={22} />}
          eyebrow="Clubhouse family account"
          title={saved ? 'Password saved' : 'Set your password'}
        />

        {saved ? (
          <div className="gx-auth-body">
            <p className="gx-auth-text gx-auth-text--strong">
              Your password is saved. Sign in to the Clubhouse mobile app with the parent email address used for enrollment and this password.
            </p>
            <p className="gx-auth-text" style={{ fontSize: 13 }}>
              You can close this page and continue in the app.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="gx-auth-body" aria-busy={submitting || undefined}>
            <p className="gx-auth-text">
              Create a password for the parent account. You will use it to sign in to Clubhouse on your phone.
            </p>

            {!tokenReady ? (
              <GlassAlert tone="status" role="status">
                <BallLoader size="inline" label="Checking your secure link…" />
              </GlassAlert>
            ) : !tokenHash ? (
              <GlassAlert tone="warning">
                This password link is missing or has expired. Ask the front desk to send a new enrollment link.
              </GlassAlert>
            ) : (
              <>
                <PasswordInput
                  id="enrollment-password"
                  label="New password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  maxLength={128}
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                  helper="Use 8–128 characters."
                  disabled={submitting}
                />
                <PasswordInput
                  id="enrollment-password-confirm"
                  label="Confirm password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  maxLength={128}
                  value={confirmation}
                  onChange={event => setConfirmation(event.target.value)}
                  disabled={submitting}
                />
              </>
            )}

            {error ? <GlassAlert tone="danger">{error}</GlassAlert> : null}

            {tokenReady && tokenHash ? (
              <Button
                type="submit"
                size="lg"
                block
                loading={submitting}
                loadingLabel="Saving password…"
                disabled={!password || !confirmation}
              >
                Save password
              </Button>
            ) : null}
          </form>
        )}
      </section>
    </GlassPublicFrame>
  );
}
