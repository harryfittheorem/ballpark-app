'use client';

import { useState } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import { useRouter } from 'next/navigation';
import { Crown } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { GlassAlert, GlassAuthHeader, GlassPublicFrame } from '@/components/glass/GlassPublicFrame';

interface Props {
  email: string;
  token: string;
}

export function ClaimContent({ email, token }: Props) {
  const router = useRouter();
  const [form, setForm] = useState({ name: '', password: '', confirm: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const supabase = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );

  const set = <K extends keyof typeof form>(k: K, v: string) =>
    setForm((prev) => ({ ...prev, [k]: v }));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (form.password !== form.confirm) {
      setError('Passwords do not match');
      return;
    }
    if (form.password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          name: form.name.trim(),
          email,
          password: form.password,
        }),
      });
      const body = await res.json() as { ok?: boolean; error?: string };
      if (!res.ok || !body.ok) throw new Error(body.error ?? 'Claim failed');

      // Sign in immediately.
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email,
        password: form.password,
      });
      if (signInErr) throw new Error(`Account created but sign-in failed: ${signInErr.message}`);

      router.push('/hq');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  }

  return (
    <GlassPublicFrame>
      <div className="gx-panel gx-auth">
        <GlassAuthHeader
          icon={<Crown size={20} />}
          title="Accept Invitation"
          subtitle="Set up your Clubhouse by Infinite Hitting HQ Admin account"
        />

        <form onSubmit={handleSubmit} className="gx-auth-body" aria-busy={loading || undefined}>
          <Input
            id="claim-email"
            label="Email"
            type="email"
            value={email}
            readOnly
            tabIndex={-1}
            helper="This is the email address your account will be created under."
          />

          <Input
            id="claim-name"
            label="Full Name *"
            required
            autoFocus
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
            placeholder="Your full name"
            disabled={loading}
          />

          <Input
            id="claim-password"
            label="Password *"
            type="password"
            required
            minLength={8}
            value={form.password}
            onChange={(e) => set('password', e.target.value)}
            placeholder="At least 8 characters"
            disabled={loading}
          />

          <Input
            id="claim-confirm"
            label="Confirm Password *"
            type="password"
            required
            minLength={8}
            value={form.confirm}
            onChange={(e) => set('confirm', e.target.value)}
            placeholder="Repeat password"
            disabled={loading}
          />

          {error && <GlassAlert tone="danger">{error}</GlassAlert>}

          <Button type="submit" size="lg" block loading={loading} loadingLabel="Activating Account…">
            Activate My Account
          </Button>
        </form>
      </div>
    </GlassPublicFrame>
  );
}
