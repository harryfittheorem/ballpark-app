'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckSquare, ClipboardList, RefreshCw, Settings, Square } from 'lucide-react';
import { Chip, FlashToast, OButton, OCard, OOverlay, PageHeader } from '@/components/owner/ui';
import { EmptyState } from '@/components/ui/EmptyState';
import type { EffectiveRule, Priority, RuleParamsMap, SourceKey } from '@/lib/checklist/logic';
import { MILESTONES, describeParams } from '@/lib/checklist/logic';
import type { ChecklistView } from '@/lib/checklist/read';

export function ChecklistPage() {
  const [data, setData] = useState<ChecklistView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [toastTone, setToastTone] = useState<'success' | 'danger'>('success');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/owner/checklist', { cache: 'no-store' });
      const body = await response.json() as ChecklistView & { error?: string };
      if (!response.ok) throw new Error(body.error || 'Checklist could not be loaded.');
      setData(body);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checklist could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function regenerate() {
    setBusy(true);
    try {
      const response = await fetch('/api/owner/checklist/regenerate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const body = await response.json() as { error?: string; checklist?: ChecklistView };
      if (!response.ok || !body.checklist) throw new Error(body.error || 'Could not regenerate.');
      setData(body.checklist);
      setToast('Today’s checklist was regenerated. Checked items were kept.');
      setToastTone('success');
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Could not regenerate.');
      setToastTone('danger');
    } finally {
      setBusy(false);
    }
  }

  async function toggleItem(itemId: string, completed: boolean) {
    if (!data) return;
    const previous = data;
    setData(checkLocally(data, itemId, completed));
    const response = await fetch('/api/owner/checklist/items', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ itemId, completed, via: 'ui' }),
    });
    if (!response.ok) {
      setData(previous);
      const body = await response.json().catch(() => ({})) as { error?: string };
      setToast(body.error || 'Could not update that item.');
      setToastTone('danger');
    }
  }

  const progress = data?.progress;
  const pct = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const dateLabel = data ? formatChecklistDate(data.date) : '';

  return (
    <div className="gx-page">
      <PageHeader
        title="Daily checklist"
        subtitle={data ? `${data.locationName} · ${dateLabel}` : 'Today’s GM checklist'}
        actions={
          <>
            {data?.canEdit && <OButton variant="secondary" icon={Settings} onClick={() => setSettings(true)}>Rules</OButton>}
            {data?.canEdit && <OButton variant="primary" icon={RefreshCw} loading={busy} onClick={() => { void regenerate(); }}>Regenerate today</OButton>}
          </>
        }
      />
      <FlashToast message={toast} tone={toastTone} onDismiss={() => setToast(null)} />
      {loading && <OCard><p className="gx-muted">Loading today’s checklist…</p></OCard>}
      {!loading && error && <OCard><p>{error}</p></OCard>}
      {!loading && data && (
        <>
          <OCard padding={0}>
            <div className="gx-checklist-head">
              <span className="gx-glance-icon"><ClipboardList size={15} aria-hidden="true" /></span>
              <div style={{ flex: 1 }}>
                <div className="gx-section-title" style={{ fontSize: 15 }}>
                  {progress ? `${progress.mustDoDone} of ${progress.mustDoTotal} must-do` : 'Today'}
                </div>
                <div className="gx-meta">{progress ? `${progress.done} of ${progress.total} complete` : ''}</div>
              </div>
              <Chip color={pct === 100 && progress?.total ? 'success' : 'gold'}>{pct}%</Chip>
            </div>
            <div className="gx-checklist-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Checklist progress">
              <span style={{ width: `${pct}%` }} className={pct === 100 ? 'is-done' : undefined} />
            </div>
          </OCard>
          {data.pending && (
            <EmptyState title="Not generated yet">Today’s checklist is created at 6:00 AM in this location’s time zone. Regenerate now if you need it earlier. Checked items stay checked.</EmptyState>
          )}
          {!data.pending && data.sections.length === 0 && (
            <EmptyState title="Nothing on today’s checklist">Every enabled rule came back empty. Open Rules to change a window, or regenerate after new bookings and payments land.</EmptyState>
          )}
          {data.sections.map(section => (
            <OCard key={section.section} padding={0}>
              <div className="gx-checklist-head"><div className="gx-section-title" style={{ fontSize: 15 }}>{section.section}</div></div>
              {section.items.map(item => (
                <div key={item.id} className={`gx-check-item ${item.completed ? 'is-done' : ''}`}>
                  <button type="button" aria-pressed={item.completed} aria-label={item.completed ? `Uncheck ${item.title}` : `Check ${item.title}`} onClick={() => { void toggleItem(item.id, !item.completed); }} style={{ background: 'transparent', border: 0, padding: 0, color: 'inherit', cursor: 'pointer' }}>
                    {item.completed ? <CheckSquare size={16} aria-hidden="true" className="gx-positive" /> : <Square size={16} aria-hidden="true" className="gx-muted" />}
                  </button>
                  <span style={{ flex: 1 }}>
                    <strong>{item.title}</strong>
                    {item.detail && <small>{item.detail}</small>}
                    <span style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 4 }}>
                      <Chip color={item.priority === 'must_do' ? 'gold' : 'info'} size="sm">{item.priority === 'must_do' ? 'Must do' : 'Nice to have'}</Chip>
                      {item.links.map(link => <a key={link.href + link.label} href={link.href} className="gx-link">{link.label}</a>)}
                    </span>
                  </span>
                </div>
              ))}
            </OCard>
          ))}
        </>
      )}
      {data?.canEdit && (
        <OOverlay open={settings} variant="drawer" aria-label="Checklist rules" onClick={() => setSettings(false)}>
          <div onClick={event => event.stopPropagation()} style={{ width: 'min(440px, 100vw)', height: '100%', overflow: 'auto', background: 'var(--gx-surface, var(--ui-surface))', padding: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h2 className="gx-section-title" style={{ fontSize: 18 }}>Checklist rules</h2>
              <OButton variant="ghost" onClick={() => setSettings(false)}>Close</OButton>
            </div>
            <p className="gx-muted" style={{ marginBottom: 16 }}>Changes apply to {data.locationName}. Locked rules are enforced by HQ. Regenerate today after you save.</p>
            {data.rules.map(rule => (
              <RuleEditor key={rule.sourceKey} rule={rule} onSaved={next => { setToast(next); setToastTone('success'); void load(); }} onError={message => { setToast(message); setToastTone('danger'); }} />
            ))}
          </div>
        </OOverlay>
      )}
    </div>
  );
}

function formatChecklistDate(localDate: string): string {
  const [year, month, day] = localDate.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, day)));
}

function checkLocally(data: ChecklistView, itemId: string, completed: boolean): ChecklistView {
  const sections = data.sections.map(section => ({
    ...section,
    items: section.items.map(item => item.id === itemId ? { ...item, completed, completedAt: completed ? new Date().toISOString() : null } : item),
  }));
  const items = sections.flatMap(section => section.items);
  const must = items.filter(item => item.priority === 'must_do');
  return {
    ...data,
    sections,
    progress: {
      done: items.filter(item => item.completed).length,
      total: items.length,
      mustDoDone: must.filter(item => item.completed).length,
      mustDoTotal: must.length,
    },
  };
}

function RuleEditor({ rule, onSaved, onError }: { rule: EffectiveRule; onSaved: (message: string) => void; onError: (message: string) => void }) {
  const [priority, setPriority] = useState<Priority>(rule.priority);
  const [section, setSection] = useState(rule.section);
  const [params, setParams] = useState(rule.params);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setPriority(rule.priority); setSection(rule.section); setParams(rule.params); }, [rule]);

  async function send(body: Record<string, unknown>) {
    setSaving(true);
    try {
      const response = await fetch('/api/owner/checklist/rules', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, sourceKey: rule.sourceKey, via: 'ui' }),
      });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(payload.error || 'Could not save that rule.');
      onSaved(`${rule.label} saved.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save that rule.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <fieldset disabled={rule.locked || saving} style={{ border: '1px solid var(--gx-line, var(--ui-line))', borderRadius: 12, padding: 12, marginBottom: 12 }}>
      <legend style={{ padding: '0 6px', fontWeight: 650 }}>{rule.label}</legend>
      <p className="gx-muted" style={{ marginBottom: 8 }}>{rule.summary}</p>
      {rule.locked && <p>Locked by HQ. {describeParams(rule.sourceKey, rule.params)}</p>}
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8 }}>
        <input type="checkbox" checked={rule.enabled} disabled={rule.locked} onChange={event => { void send({ enabled: event.target.checked }); }} />
        Enabled
      </label>
      <label style={{ display: 'block', marginBottom: 8 }}>
        Section
        <input value={section} maxLength={40} onChange={event => setSection(event.target.value)} style={{ display: 'block', width: '100%', marginTop: 4 }} />
      </label>
      <label style={{ display: 'block', marginBottom: 8 }}>
        Priority
        <select value={priority} onChange={event => setPriority(event.target.value as Priority)} style={{ display: 'block', width: '100%', marginTop: 4 }}>
          <option value="must_do">Must do</option>
          <option value="nice_to_have">Nice to have</option>
        </select>
      </label>
      <ParamFields source={rule.sourceKey} params={params} onChange={setParams} />
      {!rule.locked && <OButton size="sm" loading={saving} onClick={() => { void send({ priority, section, params, enabled: rule.enabled }); }}>Save</OButton>}
    </fieldset>
  );
}

function ParamFields({ source, params, onChange }: { source: SourceKey; params: EffectiveRule['params']; onChange: (params: EffectiveRule['params']) => void }) {
  if (source === 'appointments_to_confirm') {
    const value = params as RuleParamsMap['appointments_to_confirm'];
    return <NumberField label="Hours ahead" min={1} max={168} value={value.horizon_hours} onChange={horizon_hours => onChange({ horizon_hours })} />;
  }
  if (source === 'declined_payments') {
    const value = params as RuleParamsMap['declined_payments'];
    return <NumberField label="Look back (days)" min={1} max={30} value={value.window_days} onChange={window_days => onChange({ window_days })} />;
  }
  if (source === 'first_day_members') {
    const value = params as RuleParamsMap['first_day_members'];
    return (
      <div style={{ marginBottom: 8 }}>
        <span>Visits to welcome</span>
        {[1, 2].map(visit => (
          <label key={visit} style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <input type="checkbox" checked={value.visit_numbers.includes(visit)} onChange={event => {
              const next = event.target.checked ? [...value.visit_numbers, visit] : value.visit_numbers.filter(item => item !== visit);
              onChange({ visit_numbers: next.length ? next.sort() : value.visit_numbers });
            }} />
            {visit === 1 ? '1st visit' : '2nd visit'}
          </label>
        ))}
      </div>
    );
  }
  if (source === 'reeval_due') {
    const value = params as RuleParamsMap['reeval_due'];
    return (
      <div style={{ marginBottom: 8 }}>
        <NumberField label="Lead days before the milestone" min={0} max={14} value={value.lead_days} onChange={lead_days => onChange({ ...value, lead_days })} />
        {MILESTONES.map(day => (
          <label key={day} style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <input type="checkbox" checked={value.milestones.includes(day)} onChange={event => {
              const next = event.target.checked ? [...value.milestones, day] : value.milestones.filter(item => item !== day);
              onChange({ ...value, milestones: next.length ? next.sort((a, b) => a - b) : value.milestones });
            }} />
            Day {day}
          </label>
        ))}
      </div>
    );
  }
  const value = params as RuleParamsMap['pack_renewals'];
  return (
    <>
      <NumberField label="Sessions remaining at or below" min={0} max={20} value={value.sessions_remaining_lte} onChange={sessions_remaining_lte => onChange({ ...value, sessions_remaining_lte })} />
      <NumberField label="Or expiring within days (0 skips expiry)" min={0} max={60} value={value.expiring_within_days} onChange={expiring_within_days => onChange({ ...value, expiring_within_days })} />
    </>
  );
}

function NumberField({ label, min, max, value, onChange }: { label: string; min: number; max: number; value: number; onChange: (value: number) => void }) {
  return (
    <label style={{ display: 'block', marginBottom: 8 }}>
      {label}
      <input type="number" min={min} max={max} value={value} onChange={event => onChange(Number(event.target.value))} style={{ display: 'block', width: '100%', marginTop: 4 }} />
    </label>
  );
}
