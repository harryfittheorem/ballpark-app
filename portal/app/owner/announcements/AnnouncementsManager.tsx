'use client';

import { useCallback, useEffect, useState } from 'react';
import { GlassInlineLoading } from '@/components/glass/GlassLoader';
import { OButton } from '@/components/owner/ui';
import { brand, withAlpha } from '@/lib/ownerBrandTokens';
import {
  deleteAnnouncement,
  fetchAnnouncements,
  getAnnouncementOptions,
  saveAnnouncement,
  toggleAnnouncementPublished,
  type AnnouncementCategory,
  type AnnouncementOptions,
  type AnnouncementRow,
} from './actions';

const CATEGORY_LABELS: Record<AnnouncementCategory, string> = {
  announcement: 'Announcement',
  location_update: 'Location Update',
  news: 'News',
  camp: 'Featured Camp',
};

const CATEGORY_BADGE_COLORS: Record<AnnouncementCategory, { bg: string; fg: string }> = {
  announcement: { bg: brand.warningBg, fg: brand.warning },
  location_update: { bg: brand.infoBg, fg: brand.info },
  news: { bg: withAlpha(brand.gold, '1f'), fg: brand.gold },
  camp: { bg: brand.successBg, fg: brand.success },
};

function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

const fieldStyle: React.CSSProperties = {
  display: 'block',
  width: '100%',
  padding: 9,
  marginTop: 5,
  marginBottom: 14,
  border: `1px solid ${brand.border}`,
  borderRadius: 6,
  background: brand.surfaceAlt,
  color: brand.text,
};

export function AnnouncementsManager({ campsHref = '/owner/schedule/camps' }: { campsHref?: string }) {
  const [options, setOptions] = useState<AnnouncementOptions | null>(null);
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [items, setItems] = useState<AnnouncementRow[] | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  // Form state
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<AnnouncementCategory>('announcement');
  const [locationId, setLocationId] = useState<string>('');
  const [campEventId, setCampEventId] = useState<string>('');
  const [isPinned, setIsPinned] = useState(false);
  const [isPublished, setIsPublished] = useState(true);
  const [expiresAt, setExpiresAt] = useState('');

  useEffect(() => {
    let active = true;
    getAnnouncementOptions()
      .then((data) => {
        if (active) setOptions(data);
      })
      .catch(() => {
        if (active) setError('Announcement options could not be loaded.');
      });
    return () => {
      active = false;
    };
  }, []);

  const loadList = useCallback(async (filter: string) => {
    try {
      const data = await fetchAnnouncements(filter);
      setItems(data);
    } catch {
      setError('Announcements could not be loaded.');
    }
  }, []);

  useEffect(() => {
    setItems(null);
    void loadList(locationFilter);
  }, [locationFilter, loadList]);

  const openNewForm = () => {
    setEditingId(null);
    setTitle('');
    setBody('');
    setCategory('announcement');
    setLocationId(locationFilter !== 'all' && locationFilter !== 'tenant_wide' ? locationFilter : '');
    setCampEventId('');
    setIsPinned(false);
    setIsPublished(true);
    setExpiresAt('');
    setError('');
    setMessage('');
    setShowForm(true);
  };

  const openEditForm = (row: AnnouncementRow) => {
    setEditingId(row.id);
    setTitle(row.title);
    setBody(row.body);
    setCategory(row.category);
    setLocationId(row.location_id ?? '');
    setCampEventId(row.camp_event_id ?? '');
    setIsPinned(row.is_pinned);
    setIsPublished(row.is_published);
    setExpiresAt(toLocalInput(row.expires_at));
    setError('');
    setMessage('');
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await saveAnnouncement({
        id: editingId,
        locationId: locationId || null,
        category,
        title,
        body,
        campEventId: campEventId || null,
        isPinned,
        isPublished,
        expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setShowForm(false);
      setEditingId(null);
      setMessage(editingId ? 'Announcement updated.' : 'Announcement published.');
      await loadList(locationFilter);
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePublished = async (row: AnnouncementRow) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await toggleAnnouncementPublished(row.id, !row.is_published);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMessage(row.is_published ? 'Announcement unpublished.' : 'Announcement published.');
      await loadList(locationFilter);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (row: AnnouncementRow) => {
    if (!confirm(`Delete "${row.title}"? This removes it from family Home feeds immediately.`)) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const res = await deleteAnnouncement(row.id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setMessage('Announcement deleted.');
      await loadList(locationFilter);
    } finally {
      setBusy(false);
    }
  };

  const locationNameById = new Map((options?.locations ?? []).map((l) => [l.id, l.name]));
  const campNameById = new Map((options?.camps ?? []).map((c) => [c.id, c.name]));

  const filteredCamps = (options?.camps ?? []).filter(
    (c) => !locationId || c.location_id === locationId,
  );

  return (
    <div style={{ padding: 24, maxWidth: 980, color: brand.text }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0 }}>Announcements &amp; News</h1>
          <p style={{ marginTop: 6, color: brand.textMuted }}>
            Publish facility announcements, location updates, news, and featured camp notices directly to the mobile app Home screen.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <a href={campsHref} style={{ color: brand.gold, fontSize: 14 }}>
            Manage Camps &amp; Clinics
          </a>
          {options?.canManage && !showForm && (
            <OButton variant="gold" disabled={busy} onClick={openNewForm}>
              New Announcement
            </OButton>
          )}
        </div>
      </div>

      {error && (
        <p role="alert" style={{ color: brand.dangerText, marginTop: 12 }}>
          {error}
        </p>
      )}
      {message && (
        <p role="status" style={{ color: brand.success, marginTop: 12 }}>
          {message}
        </p>
      )}

      {!options ? (
        error ? (
          <p>Options unavailable.</p>
        ) : (
          <GlassInlineLoading label="Loading locations…" />
        )
      ) : (
        <>
          <div style={{ marginTop: 16, marginBottom: 16 }}>
            <label style={{ fontSize: 14 }}>
              Filter by location
              <select
                disabled={busy}
                value={locationFilter}
                style={{ marginLeft: 12, padding: 8, background: brand.surfaceAlt, color: brand.text, border: `1px solid ${brand.border}`, borderRadius: 6 }}
                onChange={(e) => setLocationFilter(e.target.value)}
              >
                <option value="all">All announcements</option>
                <option value="tenant_wide">All-location notices only</option>
                {options.locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {showForm && (
            <form
              onSubmit={handleSubmit}
              style={{
                border: `1px solid ${brand.border}`,
                borderRadius: 10,
                padding: 20,
                marginBottom: 20,
                background: brand.surface,
                color: brand.text,
              }}
            >
              <h2 style={{ marginTop: 0 }}>{editingId ? 'Edit announcement' : 'New announcement'}</h2>

              <label>
                Category
                <select
                  disabled={busy}
                  style={fieldStyle}
                  value={category}
                  onChange={(e) => setCategory(e.target.value as AnnouncementCategory)}
                >
                  <option value="announcement">Announcement</option>
                  <option value="location_update">Location Update</option>
                  <option value="news">News</option>
                  <option value="camp">Featured Camp</option>
                </select>
              </label>

              <label>
                Target location
                <select
                  disabled={busy}
                  style={fieldStyle}
                  value={locationId}
                  onChange={(e) => {
                    setLocationId(e.target.value);
                    setCampEventId('');
                  }}
                >
                  <option value="">All locations</option>
                  {options.locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Title
                <input
                  required
                  maxLength={160}
                  disabled={busy}
                  style={fieldStyle}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Summer Hitting Camp Registration Open"
                />
              </label>

              <label>
                Message
                <textarea
                  required
                  rows={4}
                  maxLength={2000}
                  disabled={busy}
                  style={{ ...fieldStyle, resize: 'vertical' }}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Share schedule updates, facility hours, news, or camp details..."
                />
              </label>

              <label>
                Link to upcoming camp (optional)
                <select
                  disabled={busy}
                  style={fieldStyle}
                  value={campEventId}
                  onChange={(e) => setCampEventId(e.target.value)}
                >
                  <option value="">None</option>
                  {filteredCamps.map((camp) => (
                    <option key={camp.id} value={camp.id}>
                      {camp.name} ({camp.sales_enabled ? 'Live' : 'Draft'}
                      {camp.price_cents ? ` · $${(camp.price_cents / 100).toFixed(2)}` : ''})
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Expires at (optional)
                <input
                  type="datetime-local"
                  disabled={busy}
                  style={fieldStyle}
                  value={expiresAt}
                  onChange={(e) => setExpiresAt(e.target.value)}
                />
              </label>

              <div style={{ display: 'flex', gap: 20, marginBottom: 16 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={isPinned}
                    onChange={(e) => setIsPinned(e.target.checked)}
                  />
                  Pin to top of feed
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={isPublished}
                    onChange={(e) => setIsPublished(e.target.checked)}
                  />
                  Publish immediately
                </label>
              </div>

              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
                <OButton
                  disabled={busy}
                  variant="secondary"
                  onClick={() => {
                    setShowForm(false);
                    setEditingId(null);
                  }}
                >
                  Cancel
                </OButton>
                <OButton disabled={busy} type="submit" variant="gold">
                  {busy ? 'Saving…' : editingId ? 'Save changes' : 'Publish announcement'}
                </OButton>
              </div>
            </form>
          )}

          {!items ? (
            <GlassInlineLoading label="Loading announcements…" />
          ) : items.length === 0 ? (
            <p style={{ opacity: 0.75 }}>No announcements yet. Create one to show updates on the mobile Home screen.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {items.map((row) => {
                const badge = CATEGORY_BADGE_COLORS[row.category];
                const locLabel = row.location_id
                  ? locationNameById.get(row.location_id) ?? 'Specific location'
                  : 'All locations';
                const linkedCamp = row.camp_event_id ? campNameById.get(row.camp_event_id) : null;
                const expired = row.expires_at ? new Date(row.expires_at).getTime() <= Date.now() : false;

                return (
                  <section
                    key={row.id}
                    style={{
                      border: `1px solid ${brand.border}`,
                      borderRadius: 10,
                      padding: 18,
                      background: brand.surface,
                      color: brand.text,
                      opacity: row.is_published && !expired ? 1 : 0.7,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            fontSize: 12,
                            fontWeight: 700,
                            padding: '3px 9px',
                            borderRadius: 999,
                            background: badge.bg,
                            color: badge.fg,
                          }}
                        >
                          {CATEGORY_LABELS[row.category]}
                        </span>
                        <span style={{ fontSize: 12, color: brand.textMuted }}>{locLabel}</span>
                        {row.is_pinned && (
                          <span style={{ fontSize: 12, fontWeight: 700, color: brand.warning }}>Pinned</span>
                        )}
                        {!row.is_published && (
                          <span style={{ fontSize: 12, fontWeight: 700, color: brand.dangerText }}>Unpublished</span>
                        )}
                        {expired && (
                          <span style={{ fontSize: 12, fontWeight: 700, color: brand.dangerText }}>Expired</span>
                        )}
                      </div>
                      <span style={{ fontSize: 12, color: brand.textMuted }}>
                        {new Date(row.published_at).toLocaleString()}
                      </span>
                    </div>

                    <h2 style={{ margin: '10px 0 6px', fontSize: 18 }}>{row.title}</h2>
                    <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.5, opacity: 0.9 }}>{row.body}</p>

                    {linkedCamp && (
                      <p style={{ marginTop: 10, marginBottom: 0, fontSize: 13, color: brand.success }}>
                        Linked camp: {linkedCamp}
                      </p>
                    )}

                    {row.expires_at && (
                      <p style={{ marginTop: 6, marginBottom: 0, fontSize: 12, color: brand.textMuted }}>
                        Expires: {new Date(row.expires_at).toLocaleString()}
                      </p>
                    )}

                    {options.canManage && (
                      <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
                        <OButton disabled={busy} variant="secondary" onClick={() => openEditForm(row)}>
                          Edit
                        </OButton>
                        <OButton disabled={busy} variant="secondary" onClick={() => void handleTogglePublished(row)}>
                          {row.is_published ? 'Unpublish' : 'Publish'}
                        </OButton>
                        <OButton disabled={busy} variant="secondary" onClick={() => void handleDelete(row)}>
                          Delete
                        </OButton>
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
