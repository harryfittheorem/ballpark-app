'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Search,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import type {
  EnrollContactAthlete,
  EnrollContactOption,
} from '@/lib/enrollmentContacts';

export type CustomerEntryMode = 'existing' | 'new';

type Props = {
  mode: CustomerEntryMode;
  onModeChange: (next: CustomerEntryMode) => void;
  locationId: string;
  selectedContact: EnrollContactOption | null;
  selectedKidId: string | null;
  onSelectContact: (contact: EnrollContactOption) => void;
  onClearContact: () => void;
  onSelectAthlete: (athlete: EnrollContactAthlete | null) => void;
  duplicateMatch: EnrollContactOption | null;
  onUseDuplicateMatch: (contact: EnrollContactOption) => void;
  loadingInitialContact?: boolean;
  initialContactError?: string | null;
};

function statusBadgeColors(kind: EnrollContactOption['status_kind']): {
  bg: string;
  color: string;
  border: string;
} {
  switch (kind) {
    case 'autopay':
    case 'package':
    case 'paying':
      return {
        bg: brand.successBg,
        color: brand.success,
        border: brand.success,
      };
    case 'review':
      return {
        bg: withAlpha(brand.danger, '18'),
        color: brand.danger,
        border: brand.danger,
      };
    case 'former':
      return {
        bg: brand.surface,
        color: brand.textMuted,
        border: brand.border,
      };
    case 'lead':
    default:
      return {
        bg: withAlpha(brand.gold, '1f'),
        color: brand.gold,
        border: brand.goldDeep,
      };
  }
}

export function CustomerContactSelector({
  mode,
  onModeChange,
  locationId,
  selectedContact,
  selectedKidId,
  onSelectContact,
  onClearContact,
  onSelectAthlete,
  duplicateMatch,
  onUseDuplicateMatch,
  loadingInitialContact = false,
  initialContactError = null,
}: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<EnrollContactOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const reqSerial = useRef(0);

  useEffect(() => {
    if (mode !== 'existing' || selectedContact) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setSearching(false);
      setSearchError(null);
      setHasSearched(false);
      return;
    }

    const serial = ++reqSerial.current;
    setSearching(true);
    setSearchError(null);

    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: trimmed, limit: '15' });
        if (locationId) params.set('location_id', locationId);
        const res = await fetch(`/api/owner/enroll/contacts?${params.toString()}`, {
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => ({}))) as {
          contacts?: EnrollContactOption[];
          error?: string;
        };
        if (serial !== reqSerial.current) return;
        if (!res.ok) {
          setResults([]);
          setSearchError(data.error ?? 'Could not search Contacts right now.');
        } else {
          setResults(Array.isArray(data.contacts) ? data.contacts : []);
          setHasSearched(true);
        }
      } catch {
        if (serial !== reqSerial.current) return;
        setResults([]);
        setSearchError('Could not search Contacts. Please check your connection.');
      } finally {
        if (serial === reqSerial.current) setSearching(false);
      }
    }, 220);

    return () => clearTimeout(timer);
  }, [query, mode, selectedContact, locationId]);

  return (
    <section
      aria-labelledby="customer-info-heading"
      style={{
        marginBottom: 22,
        padding: '16px 18px',
        borderRadius: 12,
        background: brand.darker,
        border: `1px solid ${brand.border}`,
      }}
    >
      <div
        id="customer-info-heading"
        style={{
          fontSize: 12,
          fontWeight: 700,
          color: brand.textMuted,
          letterSpacing: 0.8,
          textTransform: 'uppercase',
          marginBottom: 10,
        }}
      >
        Customer Information
      </div>

      {/* Mode toggle: Select Existing Contact (primary) vs Add New Contact */}
      <div
        role="tablist"
        aria-label="Customer information mode"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: 10,
          marginBottom: 14,
        }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'existing'}
          onClick={() => onModeChange('existing')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '11px 14px',
            borderRadius: 9,
            cursor: 'pointer',
            textAlign: 'left',
            border: `2px solid ${mode === 'existing' ? brand.gold : brand.border}`,
            background: mode === 'existing' ? withAlpha(brand.gold, '16') : brand.surface,
            color: mode === 'existing' ? brand.gold : brand.text,
            fontFamily: fonts.body,
          }}
        >
          <UserCheck size={17} aria-hidden="true" style={{ flexShrink: 0 }} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 700 }}>Select Existing Contact</div>
            <div style={{ fontSize: 11, color: brand.textMuted }}>
              Reuse a lead or customer from Contacts
            </div>
          </div>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={mode === 'new'}
          onClick={() => onModeChange('new')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '11px 14px',
            borderRadius: 9,
            cursor: 'pointer',
            textAlign: 'left',
            border: `2px solid ${mode === 'new' ? brand.gold : brand.border}`,
            background: mode === 'new' ? withAlpha(brand.gold, '16') : brand.surface,
            color: mode === 'new' ? brand.gold : brand.text,
            fontFamily: fonts.body,
          }}
        >
          <UserPlus size={17} aria-hidden="true" style={{ flexShrink: 0 }} />
          <div>
            <div style={{ fontSize: 13, fontWeight: 700 }}>Add New Contact</div>
            <div style={{ fontSize: 11, color: brand.textMuted }}>
              Enter a new parent or customer manually
            </div>
          </div>
        </button>
      </div>

      {initialContactError && (
        <div
          role="alert"
          style={{
            marginBottom: 12,
            padding: '10px 12px',
            borderRadius: 8,
            background: brand.dangerBg,
            color: brand.danger,
            fontSize: 12,
          }}
        >
          {initialContactError}
        </div>
      )}

      {loadingInitialContact && (
        <div role="status" style={{ fontSize: 13, color: brand.textMuted, padding: '8px 0' }}>
          Loading contact from Contacts…
        </div>
      )}

      {/* Option A: Select Existing Contact */}
      {mode === 'existing' && !loadingInitialContact && (
        <div>
          {selectedContact ? (
            <div
              role="status"
              style={{
                padding: '14px 16px',
                borderRadius: 10,
                background: withAlpha(brand.gold, '12'),
                border: `1px solid ${brand.goldDeep}`,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontFamily: fonts.display, fontSize: 16, fontWeight: 700, color: brand.gold }}>
                      {selectedContact.full_name}
                    </span>
                    {(() => {
                      const badge = statusBadgeColors(selectedContact.status_kind);
                      return (
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: badge.bg,
                            color: badge.color,
                            border: `1px solid ${badge.border}`,
                          }}
                        >
                          {selectedContact.status_label}
                        </span>
                      );
                    })()}
                  </div>
                  <div style={{ fontSize: 12, color: brand.textLight, marginTop: 4 }}>
                    {selectedContact.email || 'No email recorded'}
                    {selectedContact.phone ? ` · ${selectedContact.phone}` : ''}
                  </div>
                  {selectedContact.active_plans.length > 0 && (
                    <div style={{ fontSize: 11.5, color: brand.textMuted, marginTop: 4 }}>
                      Active plans: {selectedContact.active_plans.join(', ')} (preserved)
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onClearContact();
                    setQuery('');
                    setResults([]);
                    setHasSearched(false);
                  }}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '6px 10px',
                    borderRadius: 7,
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                    border: `1px solid ${brand.border}`,
                    background: brand.darker,
                    color: brand.textLight,
                  }}
                >
                  <X size={13} aria-hidden="true" /> Change contact
                </button>
              </div>

              {/* Linked athlete selector */}
              <div style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${brand.border}` }}>
                {selectedContact.athletes.length > 0 ? (
                  <div>
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: brand.textMuted,
                        textTransform: 'uppercase',
                        letterSpacing: 0.5,
                        marginBottom: 8,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <Users size={13} aria-hidden="true" />
                      {selectedContact.athletes.length > 1
                        ? 'Select Linked Athlete'
                        : 'Linked Athlete'}
                    </div>
                    <div
                      role="radiogroup"
                      aria-label="Linked athletes for selected contact"
                      style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}
                    >
                      {selectedContact.athletes.map((ath) => {
                        const isPicked = selectedKidId === ath.id;
                        return (
                          <button
                            key={ath.id}
                            type="button"
                            role="radio"
                            aria-checked={isPicked}
                            onClick={() => onSelectAthlete(ath)}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                              padding: '7px 12px',
                              borderRadius: 999,
                              fontSize: 12.5,
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: `1.5px solid ${isPicked ? brand.gold : brand.border}`,
                              background: isPicked ? brand.gold : brand.darker,
                              color: isPicked ? brand.dark : brand.text,
                            }}
                          >
                            {isPicked && <Check size={13} strokeWidth={3} aria-hidden="true" />}
                            <span>{ath.full_name}</span>
                            {ath.age_group && (
                              <span style={{ opacity: 0.75, fontWeight: 500 }}>({ath.age_group})</span>
                            )}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        role="radio"
                        aria-checked={selectedKidId === null}
                        onClick={() => onSelectAthlete(null)}
                        style={{
                          padding: '7px 12px',
                          borderRadius: 999,
                          fontSize: 12.5,
                          fontWeight: 600,
                          cursor: 'pointer',
                          border: `1.5px dashed ${selectedKidId === null ? brand.gold : brand.border}`,
                          background: selectedKidId === null ? withAlpha(brand.gold, '1a') : 'transparent',
                          color: selectedKidId === null ? brand.gold : brand.textMuted,
                        }}
                      >
                        + Add new athlete
                      </button>
                    </div>
                  </div>
                ) : (
                  <div style={{ fontSize: 12, color: brand.textMuted }}>
                    No linked athlete yet — enter the athlete details below to add one to this contact.
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div>
              <label
                htmlFor="contact-search-input"
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: brand.textMuted,
                  letterSpacing: 0.6,
                  textTransform: 'uppercase',
                  marginBottom: 6,
                  display: 'block',
                }}
              >
                Search Contacts
              </label>
              <div style={{ position: 'relative' }}>
                <Search
                  size={15}
                  color={brand.textMuted}
                  aria-hidden="true"
                  style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
                />
                <input
                  id="contact-search-input"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by name, email, or phone…"
                  autoComplete="off"
                  style={{
                    width: '100%',
                    padding: '11px 14px 11px 36px',
                    border: `1px solid ${brand.border}`,
                    borderRadius: 8,
                    fontSize: 14,
                    color: brand.text,
                    background: brand.surface,
                    fontFamily: fonts.body,
                    outline: 'none',
                    boxSizing: 'border-box',
                  }}
                />
              </div>

              {!query.trim() && (
                <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 8 }}>
                  Start typing a contact name, email address, or phone number to find an existing lead or customer.
                </div>
              )}

              {searching && (
                <div role="status" style={{ fontSize: 12.5, color: brand.textMuted, marginTop: 10 }}>
                  Searching Contacts…
                </div>
              )}

              {searchError && (
                <div role="alert" style={{ fontSize: 12.5, color: brand.danger, marginTop: 10 }}>
                  {searchError}
                </div>
              )}

              {!searching && !searchError && hasSearched && results.length === 0 && (
                <div
                  role="status"
                  style={{
                    marginTop: 10,
                    padding: '12px 14px',
                    borderRadius: 8,
                    background: brand.surface,
                    border: `1px solid ${brand.border}`,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ fontSize: 13, color: brand.textMuted }}>
                    No contacts matched &ldquo;{query.trim()}&rdquo;.
                  </div>
                  <button
                    type="button"
                    onClick={() => onModeChange('new')}
                    style={{
                      padding: '6px 12px',
                      borderRadius: 7,
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                      border: `1px solid ${brand.goldDeep}`,
                      background: withAlpha(brand.gold, '1a'),
                      color: brand.gold,
                    }}
                  >
                    Switch to Add New Contact
                  </button>
                </div>
              )}

              {!searching && results.length > 0 && (
                <div
                  role="listbox"
                  aria-label="Matching contacts"
                  style={{
                    marginTop: 10,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    maxHeight: 280,
                    overflowY: 'auto',
                  }}
                >
                  {results.map((c) => {
                    const badge = statusBadgeColors(c.status_kind);
                    return (
                      <button
                        key={c.contact_id}
                        type="button"
                        role="option"
                        aria-selected={false}
                        onClick={() => onSelectContact(c)}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '11px 14px',
                          borderRadius: 9,
                          cursor: 'pointer',
                          border: `1px solid ${brand.border}`,
                          background: brand.surface,
                          color: brand.text,
                          fontFamily: fonts.body,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 700, fontSize: 14, color: brand.text }}>
                            {c.full_name}
                          </span>
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: 700,
                              padding: '2px 8px',
                              borderRadius: 999,
                              background: badge.bg,
                              color: badge.color,
                              border: `1px solid ${badge.border}`,
                            }}
                          >
                            {c.status_label}
                          </span>
                        </div>
                        <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 3 }}>
                          {c.email || 'No email'}
                          {c.phone ? ` · ${c.phone}` : ''}
                        </div>
                        {c.athletes.length > 0 && (
                          <div style={{ fontSize: 12, color: brand.textLight, marginTop: 4 }}>
                            Linked {c.athletes.length === 1 ? 'Athlete' : 'Athletes'}:{' '}
                            <strong style={{ color: brand.gold }}>
                              {c.athletes.map((a) => a.full_name).join(', ')}
                            </strong>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Option B: Add New Contact — duplicate warning (never silently merge) */}
      {mode === 'new' && duplicateMatch && (
        <div
          role="alert"
          style={{
            padding: '12px 14px',
            borderRadius: 9,
            background: '#2d1a00',
            border: '1px solid #b45309',
            color: '#fbbf24',
            fontSize: 12.5,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
            <div>
              <strong>Possible existing contact found:</strong> {duplicateMatch.full_name} ({duplicateMatch.status_label})
              {duplicateMatch.email ? ` · ${duplicateMatch.email}` : ''}
              <div style={{ opacity: 0.85, marginTop: 2 }}>
                Select the existing contact to avoid creating a duplicate record.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onUseDuplicateMatch(duplicateMatch)}
            style={{
              padding: '7px 12px',
              borderRadius: 7,
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
              border: '1px solid #fbbf24',
              background: '#fbbf24',
              color: '#1c1204',
              flexShrink: 0,
            }}
          >
            Select existing contact
          </button>
        </div>
      )}
    </section>
  );
}
