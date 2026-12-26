'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { brand, fonts } from '@/lib/ownerBrandTokens';
import { OCard, PageHeader, OButton, SectionHeader, FlashToast } from '@/components/owner/ui';
import { ConfirmDialog } from '@/components/ui';
import { LocationAdAccountPanel } from '@/components/marketing/AdAccountSettings';
import { OwnerFacebookLeadFormsPanel } from '@/components/marketing/OwnerFacebookLeadFormsPanel';
import { createClient } from '@/lib/supabase/client';
import { Bell, MapPin, UserPlus } from 'lucide-react';
import { GlassInlineLoading } from '@/components/glass/GlassLoader';

// Nav sections that can be toggled per preset.
const CONFIGURABLE_SECTIONS = [
  { key: 'schedule',    label: 'Schedule',       defaultStaff: true,  defaultInstructor: false },
  { key: 'checkin',     label: 'Check-In',       defaultStaff: true,  defaultInstructor: false },
  { key: 'families',    label: 'Families',        defaultStaff: true,  defaultInstructor: false },
  { key: 'redemptions', label: 'Redemptions',     defaultStaff: true,  defaultInstructor: false },
  { key: 'playbook',    label: 'Training Playbook', defaultStaff: true, defaultInstructor: true },
] as const;

type SectionKey = typeof CONFIGURABLE_SECTIONS[number]['key'];
type AccessConfig = { instructor: SectionKey[]; staff: SectionKey[] };

function defaultConfig(): AccessConfig {
  return {
    instructor: CONFIGURABLE_SECTIONS.filter(s => s.defaultInstructor).map(s => s.key),
    staff: CONFIGURABLE_SECTIONS.filter(s => s.defaultStaff).map(s => s.key),
  };
}

function StaffAccessPanel() {
  const [config, setConfig] = useState<AccessConfig>(defaultConfig());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    (async () => {
      try {
        const { data } = await (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
          .from('tenants').select('staff_access_config').maybeSingle();
        if (data?.staff_access_config && typeof data.staff_access_config === 'object') {
          const raw = data.staff_access_config as Partial<AccessConfig>;
          setConfig({
            instructor: Array.isArray(raw.instructor) ? raw.instructor as SectionKey[] : defaultConfig().instructor,
            staff: Array.isArray(raw.staff) ? raw.staff as SectionKey[] : defaultConfig().staff,
          });
        }
      } catch { /* silent */ }
      finally { setLoading(false); }
    })();
  }, []);

  const toggle = (preset: 'instructor' | 'staff', key: SectionKey) => {
    setConfig(prev => {
      const list = prev[preset];
      return { ...prev, [preset]: list.includes(key) ? list.filter(k => k !== key) : [...list, key] };
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/owner/settings/staff-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      if (!res.ok) throw new Error('Save failed');
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch { /* silent */ }
    finally { setSaving(false); }
  };

  return (
    <OCard style={{ marginTop: 24 }}>
      <div style={{ padding: '4px 4px 8px' }}>
        <div style={{ fontSize: 14, fontWeight: 700, fontFamily: fonts.display, color: brand.text, letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 4 }}>
          Role Access Profiles
        </div>
        <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 20 }}>
          Three roles are supported: <strong style={{ color: brand.text }}>Owner</strong> (full access), <strong style={{ color: brand.text }}>GM</strong> (operational access), and <strong style={{ color: brand.text }}>Instructor</strong> (coaching tools only). Configure which sections each role can access below. Changes take effect on next login.
          <br />
          <strong style={{ color: brand.warning }}>Note:</strong> Billing, Revenue Reports, and owner-only analytics are always restricted to Owner accounts and cannot be enabled for GM or Instructor roles.
        </div>

        {loading ? (
          <GlassInlineLoading />
        ) : (
          <div className="portal-table-scroll gx-table-wrap gx-table-wrap--bare">
            <table className="gx-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr style={{ borderBottom: `2px solid ${brand.border}` }}>
                  <th style={{ textAlign: 'left', padding: '8px 12px', color: brand.textMuted, fontWeight: 700, letterSpacing: 0.6, fontSize: 12, textTransform: 'uppercase' }}>Section</th>
                  <th style={{ textAlign: 'center', padding: '8px 12px', color: brand.goldDeep, fontWeight: 700, letterSpacing: 0.6, fontSize: 12, textTransform: 'uppercase' }}>Instructor</th>
                  <th style={{ textAlign: 'center', padding: '8px 12px', color: brand.success ?? '#4ade80', fontWeight: 700, letterSpacing: 0.6, fontSize: 12, textTransform: 'uppercase' }}>GM</th>
                </tr>
              </thead>
              <tbody>
                {CONFIGURABLE_SECTIONS.map((section, i) => (
                  <tr key={section.key} style={{ borderBottom: i < CONFIGURABLE_SECTIONS.length - 1 ? `1px solid ${brand.border}` : 'none' }}>
                    <td style={{ padding: '10px 12px', color: brand.text, fontWeight: 600 }}>{section.label}</td>
                    {(['instructor', 'staff'] as const).map(preset => (
                      <td key={preset} style={{ textAlign: 'center', padding: '10px 12px' }}>
                        <label style={{ cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <input
                            type="checkbox"
                            checked={config[preset].includes(section.key)}
                            onChange={() => toggle(preset, section.key)}
                            style={{ width: 16, height: 16, cursor: 'pointer', accentColor: brand.goldDeep }}
                          />
                        </label>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12, marginTop: 16 }}>
          {saved && <span style={{ fontSize: 12, color: brand.success }}>Saved!</span>}
          <OButton variant="gold" onClick={() => void handleSave()} disabled={saving || loading}>
            {saving ? 'Saving…' : 'Save Access Config'}
          </OButton>
        </div>
      </div>
    </OCard>
  );
}

const ALERT_DEFINITIONS = [
  { key: 'preBillingReeval',       label: 'Pre-billing re-evaluation alert',  hint: 'Notify GM 10 days before billing when a member has not had a re-eval.' },
  { key: 'anniversary',            label: 'Member anniversary reminder',       hint: 'Show anniversary notification in the Today checklist on the member\'s join anniversary.' },
  { key: 'weeklyDigest',           label: 'Weekly summary digest',             hint: 'Send a weekly email summary of at-risk members, upcoming renewals, and low-balance packs.' },
  { key: 'failedPayment',          label: 'Failed payment alert',              hint: 'Show failed payment count on the Today checklist and in Failed Payments.' },
  { key: 'atRiskWeeklySummary',    label: 'At-risk weekly summary',            hint: 'Include a weekly at-risk member list in the email digest.' },
] as const;

type AlertKey = typeof ALERT_DEFINITIONS[number]['key'];
type NotificationConfig = Record<AlertKey, boolean>;

function defaultNotificationConfig(): NotificationConfig {
  return { preBillingReeval: true, anniversary: true, weeklyDigest: false, failedPayment: true, atRiskWeeklySummary: false };
}

function NotificationSettingsPanel() {
  const [config, setConfig] = useState<NotificationConfig>(defaultNotificationConfig());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    (async () => {
      try {
        const { data } = await (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
          .from('tenant_config').select('notification_config').maybeSingle();
        if (data?.notification_config && typeof data.notification_config === 'object') {
          const raw = data.notification_config as Partial<NotificationConfig>;
          setConfig(prev => ({ ...prev, ...raw }));
        }
      } catch { /* silent */ }
      finally { setLoading(false); }
    })();
  }, []);

  const toggle = (key: AlertKey) => {
    setConfig(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/owner/settings/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      if (!res.ok) throw new Error('Save failed');
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch { /* silent */ }
    finally { setSaving(false); }
  };

  return (
    <OCard style={{ marginTop: 24 }}>
      <div style={{ padding: '4px 4px 8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <Bell size={15} color={brand.goldDeep} />
          <div style={{ fontSize: 14, fontWeight: 700, fontFamily: fonts.display, color: brand.text, letterSpacing: 0.5, textTransform: 'uppercase' }}>
            Alert Settings
          </div>
        </div>
        <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 20 }}>
          Configure which alerts and digests are active for this location. Alert delivery happens via the Today checklist and GM email notifications.
        </div>
        {loading ? <GlassInlineLoading /> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {ALERT_DEFINITIONS.map((alert, i) => (
              <div key={alert.key} style={{
                display: 'flex', alignItems: 'flex-start', gap: 12,
                padding: '12px 0',
                borderBottom: i < ALERT_DEFINITIONS.length - 1 ? `1px solid ${brand.border}` : 'none',
              }}>
                <label style={{ cursor: 'pointer', marginTop: 2, flexShrink: 0 }}>
                  <input
                    type="checkbox"
                    checked={config[alert.key]}
                    onChange={() => toggle(alert.key)}
                    style={{ width: 16, height: 16, cursor: 'pointer', accentColor: brand.goldDeep }}
                  />
                </label>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, color: brand.text }}>{alert.label}</div>
                  <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>{alert.hint}</div>
                </div>
              </div>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12, marginTop: 16 }}>
          {saved && <span style={{ fontSize: 12, color: brand.success }}>Saved!</span>}
          <OButton variant="gold" onClick={() => void handleSave()} disabled={saving || loading}>
            {saving ? 'Saving…' : 'Save Alert Settings'}
          </OButton>
        </div>
      </div>
    </OCard>
  );
}

type LocationFields = {
  name: string; address: string; city: string; state: string; zip: string;
  phone: string; email: string; timezone: string;
};

function LocationSettingsPanel({ locationIds }: { locationIds: string[] | null }) {
  const [loc, setLoc] = useState<LocationFields | null>(null);
  const [locationId, setLocationId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const supabase = createClient();
    (async () => {
      try {
        let query = (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
          .from('locations')
          .select('id, name, address, city, state, zip, phone, email, timezone');
        if (locationIds) query = query.in('id', locationIds);
        const { data } = await query
          .order('name', { ascending: true })
          .limit(1)
          .maybeSingle();
        if (data) {
          const r = data as { id: string; name: string; address: string | null; city: string | null; state: string | null; zip: string | null; phone: string | null; email: string | null; timezone: string | null };
          setLocationId(r.id);
          setLoc({ name: r.name, address: r.address ?? '', city: r.city ?? '', state: r.state ?? '', zip: r.zip ?? '', phone: r.phone ?? '', email: r.email ?? '', timezone: r.timezone ?? '' });
        }
      } catch { /* silent */ }
      finally { setLoading(false); }
    })();
  }, [locationIds]);

  const field = (key: keyof LocationFields) => ({
    value: loc?.[key] ?? '',
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setLoc(prev => prev ? { ...prev, [key]: e.target.value } : prev),
  });

  const handleSave = async () => {
    if (!loc || !locationId) return;
    setSaving(true);
    try {
      const res = await fetch('/api/owner/settings/location', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locationId, ...loc }),
      });
      if (!res.ok) throw new Error('Save failed');
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch { /* silent */ }
    finally { setSaving(false); }
  };

  const iStyle: React.CSSProperties = { display: 'block', width: '100%', padding: '9px 12px', marginTop: 4, border: `1px solid ${brand.border}`, borderRadius: 7, fontSize: 13, color: brand.text, background: brand.surface, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' };

  return (
    <OCard style={{ marginTop: 24 }}>
      <div style={{ padding: '4px 4px 8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <MapPin size={15} color={brand.goldDeep} />
          <div style={{ fontSize: 14, fontWeight: 700, fontFamily: fonts.display, color: brand.text, letterSpacing: 0.5, textTransform: 'uppercase' }}>
            Location Info
          </div>
        </div>
        <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 20 }}>
          Displayed in the app, receipts, and email footers. Address changes take effect immediately.
        </div>
        {loading ? <GlassInlineLoading /> : loc ? (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 }}>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                  Location Name
                  <input style={iStyle} {...field('name')} />
                </label>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                  Street Address
                  <input style={iStyle} {...field('address')} />
                </label>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                  City
                  <input style={iStyle} {...field('city')} />
                </label>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                  State
                  <input style={iStyle} maxLength={2} placeholder="TX" {...field('state')} />
                </label>
                <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                  ZIP
                  <input style={iStyle} {...field('zip')} />
                </label>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                  Phone
                  <input type="tel" style={iStyle} {...field('phone')} />
                </label>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                  Email
                  <input type="email" style={iStyle} {...field('email')} />
                </label>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                  Timezone
                  <input style={iStyle} placeholder="America/Chicago" {...field('timezone')} />
                </label>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 12 }}>
              {saved && <span style={{ fontSize: 12, color: brand.success }}>Saved!</span>}
              <OButton variant="gold" onClick={() => void handleSave()} disabled={saving}>{saving ? 'Saving…' : 'Save Location'}</OButton>
            </div>
          </>
        ) : (
          <div style={{ fontSize: 13, color: brand.textMuted }}>No location found for this account.</div>
        )}
      </div>
    </OCard>
  );
}

type LocationOption = { id: string; name: string };
type StaffInviteRow = {
  id: string; email: string; name: string | null; role: string;
  location_id: string | null; status: string; invited_at: string;
};

function StaffInvitePanel({ locationIds }: { locationIds: string[] | null }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<'staff' | 'instructor'>('staff');
  const [locationId, setLocationId] = useState('');
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [invites, setInvites] = useState<StaffInviteRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);

  const loadData = useCallback(async () => {
    const supabase = createClient();
    const sb = supabase as unknown as import('@supabase/supabase-js').SupabaseClient;
    let locs = sb.from('locations').select('id, name');
    let sent = sb.from('staff_invites').select('id, email, name, role, location_id, status, invited_at');
    if (locationIds) {
      locs = locs.in('id', locationIds);
      sent = sent.in('location_id', locationIds);
    }
    const [locsRes, invitesRes] = await Promise.all([
      locs.order('name', { ascending: true }),
      sent.order('invited_at', { ascending: false }).limit(50),
    ]);
    if (locsRes.data) setLocations(locsRes.data as LocationOption[]);
    if (invitesRes.data) setInvites(invitesRes.data as StaffInviteRow[]);
  }, [locationIds]);

  useEffect(() => { void loadData(); }, [loadData]);

  const [pendingResend, setPendingResend] = useState<StaffInviteRow | null>(null);
  const inviteLockRef = useRef(false);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || busy || inviteLockRef.current) return;
    inviteLockRef.current = true;
    setBusy(true); setMsg(null);
    const idemKey = crypto.randomUUID();
    try {
      const res = await fetch('/api/owner/settings/invite-staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
        body: JSON.stringify({ email: email.trim(), name: name.trim() || undefined, role, locationId: locationId || undefined, idempotencyKey: idemKey }),
      });
      const data = await res.json() as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setMsg({ text: `Invite sent to ${email.trim()}`, kind: 'success' });
        setEmail(''); setName('');
        void loadData();
      } else {
        setMsg({ text: data.error ?? 'Invite failed', kind: 'error' });
      }
    } catch {
      setMsg({ text: 'Network error', kind: 'error' });
    } finally {
      inviteLockRef.current = false;
      setBusy(false);
    }
  };

  const executeResend = async (inv: StaffInviteRow) => {
    if (busy || inviteLockRef.current) return;
    inviteLockRef.current = true;
    setPendingResend(null);
    setBusy(true); setMsg(null);
    const idemKey = crypto.randomUUID();
    const resendRole = inv.role === 'instructor' ? 'instructor' : 'staff';
    try {
      const res = await fetch('/api/owner/settings/invite-staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
        body: JSON.stringify({
          email: inv.email,
          name: inv.name ?? undefined,
          role: resendRole,
          locationId: inv.location_id ?? undefined,
          idempotencyKey: idemKey,
        }),
      });
      const data = await res.json() as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setMsg({ text: `Invite resent to ${inv.email}`, kind: 'success' });
        void loadData();
      } else {
        setMsg({ text: data.error ?? 'Resend failed', kind: 'error' });
      }
    } catch {
      setMsg({ text: 'Network error', kind: 'error' });
    } finally {
      inviteLockRef.current = false;
      setBusy(false);
    }
  };

  const iStyle: React.CSSProperties = { display: 'block', width: '100%', padding: '9px 12px', marginTop: 4, border: `1px solid ${brand.border}`, borderRadius: 7, fontSize: 13, color: brand.text, background: brand.surface, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' };
  const statusColor = (s: string) => s === 'active' ? (brand.success ?? '#4ade80') : s === 'accepted' ? brand.goldDeep : brand.textMuted;

  return (
    <OCard style={{ marginTop: 24 }}>
      <div style={{ padding: '4px 4px 8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
          <UserPlus size={15} color={brand.goldDeep} />
          <div style={{ fontSize: 14, fontWeight: 700, fontFamily: fonts.display, color: brand.text, letterSpacing: 0.5, textTransform: 'uppercase' }}>
            Invite Staff
          </div>
        </div>
        <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 20 }}>
          Send a magic-link invite. The staff member will set their password on first login.
        </div>
        <form onSubmit={(e) => void handleInvite(e)}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                Staff Email *
                <input type="email" required style={iStyle} placeholder="coach@infinitehitting.com" value={email} onChange={e => setEmail(e.target.value)} />
              </label>
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                Name
                <input style={iStyle} placeholder="First Last" value={name} onChange={e => setName(e.target.value)} />
              </label>
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                Role *
                <select style={iStyle} value={role} onChange={e => setRole(e.target.value as 'staff' | 'instructor')}>
                  <option value="staff">GM / Staff</option>
                  <option value="instructor">Instructor</option>
                </select>
              </label>
            </div>
            {locations.length > 0 && (
              <div>
                <label style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
                  Location
                  <select style={iStyle} value={locationId} onChange={e => setLocationId(e.target.value)}>
                    <option value="">— Select location —</option>
                    {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                  </select>
                </label>
              </div>
            )}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <OButton variant="gold" type="submit" icon={UserPlus} disabled={busy}>{busy ? 'Sending…' : 'Send Invite'}</OButton>
          </div>
          {msg && (
            <div style={{ marginTop: 10, fontSize: 12, color: msg.kind === 'success' ? (brand.success ?? '#4ade80') : brand.danger, fontWeight: 600 }}>
              {msg.text}
            </div>
          )}
        </form>

        {invites.length > 0 && (
          <div style={{ marginTop: 24 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 10 }}>Staff & Invites</div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr style={{ borderBottom: `1px solid ${brand.border}` }}>
                    {['Name / Email', 'Role', 'Location', 'Status', 'Invited', ''].map(h => (
                      <th key={h} style={{ textAlign: 'left', padding: '6px 10px', color: brand.textMuted, fontWeight: 700, letterSpacing: 0.5, fontSize: 12, textTransform: 'uppercase' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {invites.map(inv => {
                    const loc = locations.find(l => l.id === inv.location_id);
                    const dateStr = new Date(inv.invited_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
                    return (
                      <tr key={inv.id} style={{ borderBottom: `1px solid ${brand.border}` }}>
                        <td style={{ padding: '8px 10px' }}>
                          <div style={{ fontWeight: 600 }}>{inv.name ?? '—'}</div>
                          <div style={{ color: brand.textMuted, fontSize: 12 }}>{inv.email}</div>
                        </td>
                        <td style={{ padding: '8px 10px', textTransform: 'capitalize' }}>{inv.role === 'gm' ? 'GM / Staff' : inv.role}</td>
                        <td style={{ padding: '8px 10px', color: brand.textMuted }}>{loc?.name ?? (inv.location_id ? inv.location_id.slice(0, 8) + '…' : '—')}</td>
                        <td style={{ padding: '8px 10px' }}>
                          <span style={{ fontWeight: 700, color: statusColor(inv.status), textTransform: 'capitalize' }}>{inv.status}</span>
                        </td>
                        <td style={{ padding: '8px 10px', color: brand.textMuted }}>{dateStr}</td>
                        <td style={{ padding: '8px 10px' }}>
                          {inv.status === 'pending' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setPendingResend(inv)}
                              style={{ fontSize: 12, cursor: 'pointer', border: `1px solid ${brand.border}`, background: brand.surface, color: brand.goldDeep, borderRadius: 5, padding: '3px 8px', fontWeight: 700 }}
                            >
                              Resend
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      <ConfirmDialog
        open={pendingResend !== null}
        onClose={() => setPendingResend(null)}
        onConfirm={() => { if (pendingResend) void executeResend(pendingResend); }}
        title="Resend Staff Invitation?"
        description="A new magic-link invitation email will be sent to this team member."
        details={pendingResend ? [
          { label: 'Email', value: pendingResend.email },
          { label: 'Name', value: pendingResend.name ?? '—' },
          { label: 'Role', value: pendingResend.role === 'gm' ? 'GM / Staff' : pendingResend.role },
          { label: 'Location', value: locations.find(l => l.id === pendingResend.location_id)?.name ?? 'All / Unassigned' },
        ] : undefined}
        confirmLabel="Resend Invite"
        loading={busy}
      />
    </OCard>
  );
}

type CancellationPolicy = {
  booking_cancel_window_hours: number;
  booking_cancel_fee_cents: number;
  membership_cancel_notice_days: number;
};

const DEFAULTS: CancellationPolicy = {
  booking_cancel_window_hours: 24,
  booking_cancel_fee_cents: 0,
  membership_cancel_notice_days: 30,
};

const labelStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  color: brand.textMuted,
  letterSpacing: 0.5,
  textTransform: 'uppercase',
  marginBottom: 5,
  display: 'block',
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '9px 12px',
  border: `1px solid ${brand.border}`,
  borderRadius: 7,
  fontSize: 13,
  color: brand.text,
  background: brand.surface,
  fontFamily: fonts.body,
  outline: 'none',
  boxSizing: 'border-box',
};

function FieldGroup({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div style={{ marginBottom: 20 }}>
      <label style={labelStyle}>{label}</label>
      {children}
      {hint && (
        <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 4 }}>{hint}</div>
      )}
    </div>
  );
}

/** Settings every location shares: readable, but only an owner of all locations can change them. */
function SharedSettings({ locked, children }: { locked: boolean; children: React.ReactNode }) {
  if (!locked) return <>{children}</>;
  return (
    <fieldset disabled style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <p role="note" style={{ fontSize: 13, color: brand.textMuted, margin: '24px 0 0' }}>
        These settings apply to every location. Only an owner with access to all locations can change them.
      </p>
      {children}
    </fieldset>
  );
}

/** `locationIds` is null for an owner of every location. */
export function SettingsContent({ locationIds = null }: { locationIds?: string[] | null }) {
  const [policy, setPolicy] = useState<CancellationPolicy>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ msg: string; kind: 'success' | 'error' } | null>(null);

  useEffect(() => {
    const supabase = createClient();
    (async () => {
      try {
        const { data, error } = await (supabase as unknown as import('@supabase/supabase-js').SupabaseClient)
          .from('tenant_config')
          .select(
            'booking_cancel_window_hours, booking_cancel_fee_cents, membership_cancel_notice_days',
          )
          .maybeSingle();
        if (error) throw error;
        if (data) {
          setPolicy({
            booking_cancel_window_hours: (data as CancellationPolicy).booking_cancel_window_hours ?? 24,
            booking_cancel_fee_cents: (data as CancellationPolicy).booking_cancel_fee_cents ?? 0,
            membership_cancel_notice_days:
              (data as CancellationPolicy).membership_cancel_notice_days ?? 30,
          });
        }
      } catch (err) {
        console.error('[settings] load error:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(null), 3500);
      return () => clearTimeout(t);
    }
  }, [toast]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/settings/policy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(policy),
      });
      const json = await res.json() as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Save failed');
      setToast({ msg: 'Cancellation policy saved.', kind: 'success' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Save failed';
      setToast({ msg, kind: 'error' });
    } finally {
      setSaving(false);
    }
  }, [policy]);

  const numField = (
    key: keyof CancellationPolicy,
    min: number,
    max: number,
  ) => (
    <input
      type="number"
      min={min}
      max={max}
      style={inputStyle}
      value={policy[key]}
      onChange={(e) =>
        setPolicy((p) => ({
          ...p,
          [key]: Math.max(min, Math.min(max, parseInt(e.target.value, 10) || 0)),
        }))
      }
    />
  );

  return (
    <div>
      <PageHeader
        title="Settings"
        subtitle="Cancellation policies, Owner / GM / Instructor role permissions, and location configuration."
      />

      <div style={{ padding: '28px 32px' }}>
        <OCard>
          <div style={{ padding: '4px 4px 8px' }}>
            <div style={{ fontSize: 14, fontWeight: 700, fontFamily: fonts.display, color: brand.text, letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 4 }}>
              Scheduling
            </div>
            <p style={{ fontSize: 12, color: brand.textMuted, marginBottom: 12 }}>
              Cage setup, capacity, and camps stay available here.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
              <a href="/owner/settings/cages" style={{ color: brand.goldDeep }}>Cages</a>
              <a href="/owner/settings/capacity" style={{ color: brand.goldDeep }}>Capacity</a>
              <a href="/owner/schedule/camps" style={{ color: brand.goldDeep }}>Camps & clinics</a>
            </div>
          </div>
        </OCard>
        <SharedSettings locked={locationIds !== null}>
        <OCard style={{ marginTop: 24 }}>
          <div style={{ padding: '4px 4px 8px' }}>
            <div
              style={{
                fontSize: 14,
                fontWeight: 700,
                fontFamily: fonts.display,
                color: brand.text,
                letterSpacing: 0.5,
                textTransform: 'uppercase',
                marginBottom: 4,
              }}
            >
              Cancellation Policy
            </div>
            <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 20 }}>
              These settings apply to all parents booking through Clubhouse by Infinite Hitting.
              Changes take effect immediately — no redeploy required.
            </div>

            {loading ? (
              <GlassInlineLoading />
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 20 }}>
                <FieldGroup
                  label="Session cancellation window (hours)"
                  hint="Cancellations within this window show a policy warning to the parent."
                >
                  {numField('booking_cancel_window_hours', 0, 168)}
                </FieldGroup>

                <FieldGroup
                  label="Late cancellation fee ($)"
                  hint="Informational only — staff collect at the front desk. Enter 0 for no fee."
                >
                  <div style={{ position: 'relative' }}>
                    <span
                      style={{
                        position: 'absolute',
                        left: 11,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        fontSize: 13,
                        color: brand.textMuted,
                        pointerEvents: 'none',
                      }}
                    >
                      $
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={50000}
                      step={100}
                      style={{ ...inputStyle, paddingLeft: 22 }}
                      value={(policy.booking_cancel_fee_cents / 100).toFixed(2)}
                      onChange={(e) => {
                        const dollars = parseFloat(e.target.value) || 0;
                        setPolicy((p) => ({
                          ...p,
                          booking_cancel_fee_cents: Math.round(Math.max(0, dollars) * 100),
                        }));
                      }}
                    />
                  </div>
                </FieldGroup>

                <FieldGroup
                  label="Membership cancellation notice (days)"
                  hint="Minimum notice period before a membership cancellation takes effect."
                >
                  {numField('membership_cancel_notice_days', 0, 90)}
                </FieldGroup>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
              <OButton
                variant="gold"
                onClick={() => void handleSave()}
                disabled={saving || loading}
              >
                {saving ? 'Saving…' : 'Save Policy'}
              </OButton>
            </div>
          </div>
        </OCard>

        <StaffAccessPanel />
        <NotificationSettingsPanel />
        </SharedSettings>
        <LocationSettingsPanel locationIds={locationIds} />
        <StaffInvitePanel locationIds={locationIds} />

        <OCard style={{ marginTop: 24 }}>
          <div style={{ padding: '4px 4px 8px' }}>
            <div style={{ fontSize: 14, fontWeight: 700, fontFamily: fonts.display, color: brand.text, letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 12 }}>
              Ad account
            </div>
            <LocationAdAccountPanel />
          </div>
        </OCard>

        <OCard style={{ marginTop: 24 }}>
          <div style={{ padding: '4px 4px 8px' }}>
            <div style={{ fontSize: 14, fontWeight: 700, fontFamily: fonts.display, color: brand.text, letterSpacing: 0.5, textTransform: 'uppercase', marginBottom: 12 }}>
              Facebook Lead Forms
            </div>
            <OwnerFacebookLeadFormsPanel returnView="owner_settings" />
          </div>
        </OCard>
      </div>

      <FlashToast message={toast?.msg ?? null} tone={toast?.kind === 'success' ? 'success' : toast ? 'danger' : undefined} />
    </div>
  );
}
