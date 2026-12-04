'use client';

import { BallLoader } from '@/components/ui/Loader';
import { LinkButton } from '@/components/ui/Button';
import { GlassAlert, GlassPublicFrame } from '@/components/glass/GlassPublicFrame';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createBrowserClient } from '@supabase/ssr';

export default function AcceptInvitePage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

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

      if (!accessToken || !refreshToken) {
        setError('No tokens found in this invite link. Please request a new invite.');
        return;
      }

      const supabase = createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      );

      const { data, error: sessionError } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });

      if (sessionError || !data.session) {
        setError(
          sessionError?.message ??
          'Could not establish your session. The invite link may have expired — please request a new invite.',
        );
        return;
      }

      const role = data.session.user.user_metadata?.app_role as string | undefined;
      if (role === 'owner') router.replace('/owner');
      else if (role === 'admin') router.replace('/admin');
      else if (role === 'coach') router.replace('/coach');
      else if (role === 'super_admin') router.replace('/hq');
      else router.replace('/login');
    }

    handle();
  }, [router]);

  if (error) {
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
