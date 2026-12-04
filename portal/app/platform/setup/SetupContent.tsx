'use client';

import { useState } from 'react';
import { createBrowserClient } from '@supabase/ssr';
import { useRouter } from 'next/navigation';
import { Shield } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { GlassAlert, GlassAuthHeader, GlassPublicFrame } from '@/components/glass/GlassPublicFrame';

export function SetupContent() {
  const router = useRouter();
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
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
      const res = await fetch('/api/platform/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim(),
          email: form.email.trim(),
          password: form.password,
        }),
      });
      const body = await res.json() as { ok?: boolean; error?: string };
      if (!res.ok || !body.ok) throw new Error(body.error ?? 'Setup failed');

      // Sign in immediately so the user lands on /hq.
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: form.email.trim(),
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
          icon={<Shield size={20} />}
          title="Platform Setup"
          subtitle="Create the first super admin account"
        />

        <form onSubmit={handleSubmit} className="gx-auth-body" aria-busy={loading || undefined}>
          <GlassAlert tone="info" role="status">
            This page is available only once, before the platform is initialized.
            It permanently disables itself after you create this account.
          </GlassAlert>

          {error && <GlassAlert tone="danger">{error}</GlassAlert>}

          <Input
            id="setup-name"
            label="Full Name *"
            required
            autoFocus
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
            placeholder="Alex Smith"
            disabled={loading}
          />

          <Input
            id="setup-email"
            label="Email *"
            type="email"
            required
            value={form.email}
            onChange={(e) => set('email', e.target.value)}
            placeholder="admin@ballparkapp.com"
            disabled={loading}
          />

          <Input
            id="setup-password"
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
            id="setup-confirm"
            label="Confirm Password *"
            type="password"
            required
            minLength={8}
            value={form.confirm}
            onChange={(e) => set('confirm', e.target.value)}
            placeholder="Repeat password"
            disabled={loading}
          />

          <Button type="submit" size="lg" block loading={loading} loadingLabel="Creating Account…">
            Create Super Admin Account
          </Button>
        </form>
      </div>
    </GlassPublicFrame>
  );
}
