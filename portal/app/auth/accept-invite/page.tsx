'use client';

import { BallLoader } from '@/components/ui/Loader';
import { LinkButton } from '@/components/ui/Button';
import { GlassAlert, GlassPublicFrame } from '@/components/glass/GlassPublicFrame';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createBrowserClient } from '@supabase/ssr';

type Phase = 'loading' | 'set-password' | 'saving' | 'done' | 'error';

export default function AcceptInvitePage() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState<string | undefined>();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [supabase] = useState(() =>
    createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    )
  );

  useEffect(() => {
    async function handle() {
      // createBrowserClient is cookie-based. When a cookie session already exists
      // it reads that for INITIAL_SESSION and then skips URL hash processing entirely.
      // So we parse the hash fragment ourselves and call setSession() explicitly —
      // this works regardless of any pre-existing session.
      const hash = window.location.hash.slice(1); // strip leading '#'
      const params = new URLSearchParams(hash);
      const accessToken = params.get('access_token');
      const refreshToken = params.get('refresh_token');
      const type = params.get('type');

      if (!accessToken || !refreshToken) {
        setError('No tokens found in this invite link. Please request a new invite.');
        setPhase('error');
        return;
      }

      const { data, error: sessionError } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });

      if (sessionError || !data.session) {
        setError(
          sessionError?.message ??
          'Could not establish your session. The invite link may have expired — please request a new invite.',
        );
        setPhase('error');
        return;
      }

      const userRole = data.session.user.user_metadata?.app_role as string | undefined;
      setRole(userRole);

      // First-time invites must set a password before proceeding.
      if (type === 'invite') {
        setPhase('set-password');
        return;
      }

      redirect(userRole);
    }

    handle();
  }, [supabase, router]); // eslint-disable-line react-hooks/exhaustive-deps

  function redirect(userRole: string | undefined) {
    if (userRole === 'owner') router.replace('/owner');
    else if (userRole === 'admin') router.replace('/admin');
    else if (userRole === 'coach') router.replace('/coach');
    else if (userRole === 'super_admin') router.replace('/hq');
    else router.replace('/login');
  }

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return; }
    if (password !== confirm) { setError('Passwords do not match.'); return; }
    setError(null);
    setPhase('saving');
    const { error: updateError } = await supabase.auth.updateUser({ password });
    if (updateError) {
      setError(updateError.message || 'Could not set password. Please try again.');
      setPhase('set-password');
      return;
    }
    setPhase('done');
    redirect(role);
  }

  if (phase === 'error') {
    return (
      <GlassPublicFrame>
        <div className="gx-panel gx-auth">
          <div className="gx-auth-center">
            <GlassAlert tone="danger">{error}</GlassAlert>
            <LinkButton href="/login" size="lg">
              Go to Login
            </LinkButton>
          </div>
        </div>
      </GlassPublicFrame>
    );
  }

  if (phase === 'set-password' || phase === 'saving') {
    return (
      <GlassPublicFrame>
        <div className="gx-panel gx-auth">
          <div className="gx-auth-center">
            <h1 style={{ marginBottom: 8 }}>Set your password</h1>
            <p style={{ marginBottom: 24, opacity: 0.7 }}>Choose a password to complete your account setup.</p>
            {error && <div style={{ marginBottom: 16 }}><GlassAlert tone="danger">{error}</GlassAlert></div>}
            <form onSubmit={submitPassword} style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span>New password</span>
                <input
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  minLength={8}
                  required
                  disabled={phase === 'saving'}
                  autoFocus
                  placeholder="At least 8 characters"
                  className="gx-input"
                />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span>Confirm password</span>
                <input
                  type="password"
                  value={confirm}
                  onChange={e => setConfirm(e.target.value)}
                  minLength={8}
                  required
                  disabled={phase === 'saving'}
                  placeholder="Repeat your password"
                  className="gx-input"
                />
              </label>
              <button
                type="submit"
                disabled={phase === 'saving' || !password || !confirm}
                className="gx-btn-primary"
              >
                {phase === 'saving' ? 'Setting password…' : 'Set password & continue'}
              </button>
            </form>
          </div>
        </div>
      </GlassPublicFrame>
    );
  }

  return (
    <GlassPublicFrame>
      <div className="gx-panel gx-auth">
        <div className="gx-auth-center">
          <BallLoader label="Setting up your account" />
        </div>
      </div>
    </GlassPublicFrame>
  );
}
