'use client';

import { PauseSummary } from '../PauseSummary';
import { RiskSummary } from '../RiskSummary';
import { currentPause, pauseHistory } from '@/lib/owner/pauseDetails';
import { getRiskDetails } from '@/lib/owner/riskDetails';
import { deriveMemberStatus, formatLastSessionLabel, isCardAlreadyExpired } from '@/lib/memberDirectoryUtils';
import { brand, fonts, withAlpha } from '@/lib/ownerBrandTokens';
import { OButton, PageHeader, SectionHeader, OCard, Chip, MiniLineChart, OTable, OOverlay } from '@/components/owner/ui';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  Calendar, MessageCircle, Edit2, Activity, Clock,
  CheckCircle, XCircle, CreditCard, Star, Zap, TrendingUp,
  AlertCircle, PauseCircle, PlayCircle, Package, Phone, Mail, X,
  CheckSquare, Square, MessageSquare, Award, GitBranch,
} from 'lucide-react';
import { useState, useCallback, useRef, useEffect } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import type { MemberDetail, BookingFormOptions, OwnerMember, MemberMessageRecord, MemberSibling } from '@/lib/supabase/ownerQueries';
import type { DemoMemberDetail } from './demoMemberDetails';
import { NewBookingForm } from '../../schedule/NewBookingForm';
import { playerHref } from '@/lib/playerLinks';
import { formatDisputeBadgeLabel } from '@/lib/billing/adjustments';
import { validateMemberEmailFormat } from '@/lib/emailFormat';
import {
  AGE_GROUP_OPTIONS,
  SPORT_OPTIONS,
  deriveAgeGroupFromBirthday,
  formatAthleteBirthday,
  formatAthleteSport,
  getTodayIsoDate,
  validateAthleteBirthday,
  validateAthleteSport,
} from '@/lib/athleteProfile';
import {
  RENEWAL_DURATION_PRESET_MONTHS,
  calculatePauseSchedule,
  calculateRenewalEndDate,
  extractIsoDate,
  formatIsoDateLong,
  parseDollarInputToCents,
  toLocalIsoDate,
} from '@/lib/owner/membershipLifecycle';

// Stripe downloads only when staff open the card dialog.
const MemberCardForm = dynamic(() => import('./MemberCardForm'), {
  ssr: false,
  loading: () => <div role="status" style={{ fontSize: 13, color: brand.textMuted }}>Loading…</div>,
});

type Props = {
  member: MemberDetail | DemoMemberDetail;
  bookingOptions: BookingFormOptions;
  waiverStatus?: 'signed' | 'unsigned' | 'outdated' | null;
  waiverSignedAt?: string | null;
};

const modalInputStyle: React.CSSProperties = {
  width: '100%', padding: '9px 12px', border: `1px solid ${brand.border}`,
  borderRadius: 7, fontSize: 13, color: brand.text, background: brand.surface,
  fontFamily: fonts.body, outline: 'none', boxSizing: 'border-box',
};

const modalLabelStyle: React.CSSProperties = {
  fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5,
  textTransform: 'uppercase', marginBottom: 5, display: 'block',
};

function ModalShell({ title, onClose, maxWidth = 480, bodyPadding = 24, children }: {
  title: string;
  onClose: () => void;
  maxWidth?: number;
  bodyPadding?: number;
  children: React.ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const controls = () => Array.from(dialog?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]',
    ) ?? []).filter(el => el.getClientRects().length > 0);
    if (dialog && !dialog.contains(document.activeElement)) {
      (controls()[0] ?? dialog)?.focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onCloseRef.current(); }
      if (e.key !== 'Tab') return;
      const items = controls();
      if (!items.length) { e.preventDefault(); return; }
      if (e.shiftKey && document.activeElement === items[0]) { e.preventDefault(); items.at(-1)?.focus(); }
      else if (!e.shiftKey && document.activeElement === items.at(-1)) { e.preventDefault(); items[0].focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus(); };
  }, []);
  return (
    <OOverlay zIndex={200}
      onClick={onClose}
    >
      <div
        ref={dialogRef} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        onClick={e => e.stopPropagation()}
        style={{ width: `min(${maxWidth}px, calc(100vw - 32px))`, maxHeight: '90dvh', overflowY: 'auto', background: brand.surface, borderRadius: 12, border: `1px solid ${brand.border}`, boxShadow: '0 16px 48px rgba(0,0,0,0.2)' }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 24px', borderBottom: `1px solid ${brand.border}` }}>
        <div style={{ fontSize: 16, fontWeight: 700, fontFamily: fonts.display }}>{title}</div>
          <button type="button" aria-label="Close dialog" onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 12 }}>
            <X size={16} color={brand.textMuted} />
          </button>
        </div>
        <div style={{ padding: bodyPadding }}>{children}</div>
      </div>
    </OOverlay>
  );
}

function MessageModal({
  member,
  onClose,
  onMessageSent,
}: {
  member: MemberDetail | DemoMemberDetail;
  onClose: () => void;
  onMessageSent?: (record: MemberMessageRecord) => void;
}) {
  const router = useRouter();
  const [subject, setSubject] = useState(`A message from Infinite Hitting about ${member.name}`);
  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const inFlightRef = useRef(false);
  const idemRef = useRef<{ payload: string; key: string } | null>(null);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current || sending || !messageText.trim()) return;
    const liveMember = !isDemo(member) ? (member as MemberDetail) : null;
    const payload = {
      parentEmail: member.parentEmail,
      parentName: member.parent,
      kidName: member.name,
      ...(liveMember && liveMember.id !== liveMember.kidId ? { membershipId: liveMember.id } : {}),
      ...(liveMember?.familyId ? { familyId: liveMember.familyId } : {}),
      ...(liveMember?.kidId ? { kidId: liveMember.kidId } : {}),
      subject,
      message: messageText,
    };
    const serialized = JSON.stringify(payload);
    if (idemRef.current?.payload !== serialized) {
      idemRef.current = { payload: serialized, key: crypto.randomUUID() };
    }
    inFlightRef.current = true;
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/owner/members/message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemRef.current.key },
        body: JSON.stringify({ ...payload, idempotencyKey: idemRef.current.key }),
      });
      const data = await res.json() as {
        ok?: boolean;
        error?: string;
        messageRecord?: {
          id: string;
          channel: 'email' | 'sms';
          dateIso: string;
          subject?: string;
          body: string;
          sender: string;
          direction: 'in' | 'out';
        };
      };
      if (!res.ok || !data.ok) {
        setError(data.error ?? `Error ${res.status}`);
      } else {
        if (data.messageRecord && onMessageSent) {
          const d = new Date(data.messageRecord.dateIso);
          const date = Number.isNaN(d.getTime())
            ? 'Today'
            : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
          onMessageSent({ ...data.messageRecord, date });
        }
        setSent(true);
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      inFlightRef.current = false;
      setSending(false);
    }
  };

  if (sent) {
    return (
      <ModalShell title="Message Sent" onClose={onClose}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: brand.success, fontWeight: 700, fontSize: 13 }}>
          <CheckCircle size={16} />
          Message sent to {member.parentEmail}
        </div>
        <div style={{ marginTop: 16, textAlign: 'right' }}>
          <OButton variant="secondary" onClick={onClose}>Close</OButton>
        </div>
      </ModalShell>
    );
  }

  return (
    <ModalShell title={`Message ${member.parent}`} onClose={onClose}>
      <form onSubmit={handleSend}>
        <div style={{ marginBottom: 16 }}>
          <div style={modalLabelStyle}>To</div>
          <div style={{ fontSize: 13, color: brand.text }}>{member.parentEmail || '—'}</div>
        </div>
        <div style={{ marginBottom: 16 }}>
          <label htmlFor="member-message-subject" style={modalLabelStyle}>Subject</label>
          <input id="member-message-subject" required style={modalInputStyle} value={subject} onChange={e => setSubject(e.target.value)} />
        </div>
        <div style={{ marginBottom: 16 }}>
          <label htmlFor="member-message-body" style={modalLabelStyle}>Message</label>
          <textarea
            id="member-message-body"
            required
            rows={5}
            style={{ ...modalInputStyle, resize: 'vertical', fontFamily: fonts.body }}
            value={messageText}
            onChange={e => setMessageText(e.target.value)}
            placeholder={`Write a note to ${member.parent}...`}
          />
        </div>
        {error && (
          <div style={{ padding: '8px 10px', background: brand.dangerBg, borderRadius: 6, fontSize: 12, color: brand.danger, marginBottom: 12 }}>
            {error}
          </div>
        )}
        {!member.parentEmail && (
          <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 12 }}>
            No email on file for this family — sending will fail until one is added.
          </div>
        )}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <OButton type="button" variant="secondary" onClick={onClose} disabled={sending}>Cancel</OButton>
          <OButton type="submit" variant="gold" disabled={sending || !member.parentEmail}>{sending ? 'Sending…' : 'Send Message'}</OButton>
        </div>
      </form>
    </ModalShell>
  );
}

function EditMemberModal({
  member,
  onClose,
  onSaved,
  updateEndpoint,
  showProgram = true,
}: {
  member: MemberDetail | DemoMemberDetail;
  onClose: () => void;
  onSaved: (updates: {
    kidFirstName: string;
    kidLastName: string | null;
    parentFirstName: string;
    parentLastName: string | null;
    parentEmail: string;
    parentPhone: string | null;
    program: string;
    birthday: string | null;
    sportType: string | null;
    ageGroup: string | null;
  }) => void;
  updateEndpoint?: string;
  showProgram?: boolean;
}) {
  const nameParts = member.parent.split(' ');
  const kidNameParts = member.name.trim().split(/\s+/);
  const isDemoMember = isDemo(member);
  const liveMember = !isDemoMember ? (member as MemberDetail) : null;
  const initialKidFirstName = liveMember?.kidFirstName ?? kidNameParts[0] ?? '';
  const initialKidLastName = liveMember && liveMember.kidLastName !== undefined
    ? (liveMember.kidLastName ?? '')
    : kidNameParts.slice(1).join(' ');
  const initialBirthday = liveMember ? (liveMember.birthday ?? '') : '';
  const initialSport = liveMember ? (liveMember.sportType ?? '') : '';
  const initialAgeGroup = member.age && member.age !== '—' ? member.age : '';
  const todayIso = getTodayIsoDate();

  const [kidFirstName, setKidFirstName] = useState(initialKidFirstName);
  const [kidLastName, setKidLastName] = useState(initialKidLastName);
  const [firstName, setFirstName] = useState(member.parentFirstName ?? nameParts[0] ?? '');
  const [lastName, setLastName] = useState(member.parentLastName ?? nameParts.slice(1).join(' ') ?? '');
  const [email, setEmail] = useState(member.parentEmail ?? '');
  const [phone, setPhone] = useState(member.parentPhone ?? '');
  const [program, setProgram] = useState(member.program);
  const [birthday, setBirthday] = useState(initialBirthday);
  const [sport, setSport] = useState(initialSport);
  const [ageGroup, setAgeGroup] = useState(initialAgeGroup);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kidFirstNameError, setKidFirstNameError] = useState<string | null>(null);
  const [parentFirstNameError, setParentFirstNameError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [birthdayError, setBirthdayError] = useState<string | null>(null);
  const [sportError, setSportError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError(null);
    setKidFirstNameError(null);
    setParentFirstNameError(null);
    setEmailError(null);
    setBirthdayError(null);
    setSportError(null);

    const trimmedKidFirst = kidFirstName.trim();
    const trimmedKidLast = kidLastName.trim() || null;
    const trimmedParentFirst = firstName.trim();
    const trimmedParentLast = lastName.trim() || null;
    const parsedEmail = validateMemberEmailFormat(email);
    const parsedBirthday = validateAthleteBirthday(birthday);
    const parsedSport = validateAthleteSport(sport);

    let hasValidationError = false;
    if (!trimmedKidFirst) {
      setKidFirstNameError('Athlete first name is required.');
      hasValidationError = true;
    }
    if (!trimmedParentFirst) {
      setParentFirstNameError('Parent first name is required.');
      hasValidationError = true;
    }
    if (!parsedEmail.ok) {
      setEmailError(parsedEmail.error);
      hasValidationError = true;
    }
    if (!parsedBirthday.ok) {
      setBirthdayError(parsedBirthday.error);
      hasValidationError = true;
    }
    if (!parsedSport.ok) {
      setSportError(parsedSport.error);
      hasValidationError = true;
    }
    if (hasValidationError || !parsedEmail.ok || !parsedBirthday.ok || !parsedSport.ok) {
      return;
    }

    const nextAgeGroup = ageGroup.trim() || null;

    setSaving(true);

    if (isDemoMember) {
      onSaved({
        kidFirstName: trimmedKidFirst,
        kidLastName: trimmedKidLast,
        parentFirstName: trimmedParentFirst,
        parentLastName: trimmedParentLast,
        parentEmail: parsedEmail.normalized,
        parentPhone: phone.trim() || null,
        program,
        birthday: parsedBirthday.value,
        sportType: parsedSport.value,
        ageGroup: nextAgeGroup,
      });
      setSaving(false);
      return;
    }

    try {
      const endpoint = updateEndpoint ?? `/api/owner/memberships/${member.id}/update`;
      const res = await fetch(endpoint, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kid_first_name: trimmedKidFirst,
          kid_last_name: trimmedKidLast,
          parent_first_name: trimmedParentFirst,
          parent_last_name: trimmedParentLast,
          parent_email: parsedEmail.email,
          parent_phone: phone.trim() || null,
          ...(showProgram ? { plan_name: program } : {}),
          birthday: parsedBirthday.value,
          sport_type: parsedSport.value,
          age_group: nextAgeGroup,
        }),
      });
      const data = await res.json() as { ok?: boolean; error?: string; field?: string };
      if (!res.ok || !data.ok) {
        const msg = data.error ?? `Error ${res.status}`;
        if (data.field === 'kid_first_name') {
          setKidFirstNameError(msg);
        } else if (data.field === 'parent_first_name') {
          setParentFirstNameError(msg);
        } else if (data.field === 'parent_email' || res.status === 409) {
          setEmailError(msg);
        } else if (data.field === 'birthday') {
          setBirthdayError(msg);
        } else if (data.field === 'sport_type') {
          setSportError(msg);
        } else {
          setError(msg);
        }
      } else {
        onSaved({
          kidFirstName: trimmedKidFirst,
          kidLastName: trimmedKidLast,
          parentFirstName: trimmedParentFirst,
          parentLastName: trimmedParentLast,
          parentEmail: parsedEmail.normalized,
          parentPhone: phone.trim() || null,
          program,
          birthday: parsedBirthday.value,
          sportType: parsedSport.value,
          ageGroup: nextAgeGroup,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell title={`Edit ${member.name}`} onClose={onClose}>
      <form noValidate onSubmit={handleSave}>
        {isDemoMember && (
          <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 12, fontStyle: 'italic' }}>
            This is a demo record — changes will not be saved.
          </div>
        )}
        <div className="member-modal-grid-2">
          <div>
            <label htmlFor="edit-athlete-first-name" style={modalLabelStyle}>Athlete First Name</label>
            <input
              id="edit-athlete-first-name"
              required
              maxLength={100}
              aria-invalid={!!kidFirstNameError}
              style={{ ...modalInputStyle, borderColor: kidFirstNameError ? brand.danger : brand.border }}
              value={kidFirstName}
              onChange={e => { setKidFirstName(e.target.value); if (kidFirstNameError) setKidFirstNameError(null); }}
            />
            {kidFirstNameError && (
              <div role="alert" style={{ fontSize: 12, color: brand.dangerText, marginTop: 6 }}>
                {kidFirstNameError}
              </div>
            )}
          </div>
          <div>
            <label htmlFor="edit-athlete-last-name" style={modalLabelStyle}>Athlete Last Name</label>
            <input
              id="edit-athlete-last-name"
              maxLength={100}
              style={modalInputStyle}
              value={kidLastName}
              onChange={e => setKidLastName(e.target.value)}
            />
          </div>
        </div>
        <div className="member-modal-grid-2">
          <div>
            <label htmlFor="edit-parent-first-name" style={modalLabelStyle}>Parent First Name</label>
            <input
              id="edit-parent-first-name"
              required
              maxLength={100}
              aria-invalid={!!parentFirstNameError}
              style={{ ...modalInputStyle, borderColor: parentFirstNameError ? brand.danger : brand.border }}
              value={firstName}
              onChange={e => { setFirstName(e.target.value); if (parentFirstNameError) setParentFirstNameError(null); }}
            />
            {parentFirstNameError && (
              <div role="alert" style={{ fontSize: 12, color: brand.dangerText, marginTop: 6 }}>
                {parentFirstNameError}
              </div>
            )}
          </div>
          <div>
            <label htmlFor="edit-parent-last-name" style={modalLabelStyle}>Parent Last Name</label>
            <input id="edit-parent-last-name" maxLength={100} style={modalInputStyle} value={lastName} onChange={e => setLastName(e.target.value)} />
          </div>
        </div>
        <div style={{ marginBottom: 16 }}>
          <label htmlFor="edit-parent-email" style={modalLabelStyle}>Parent Email</label>
          <input
            id="edit-parent-email"
            required
            type="email"
            aria-invalid={!!emailError}
            style={{ ...modalInputStyle, borderColor: emailError ? brand.danger : brand.border }}
            value={email}
            onChange={e => { setEmail(e.target.value); if (emailError) setEmailError(null); }}
          />
          {emailError && (
            <div role="alert" style={{ fontSize: 12, color: brand.dangerText, marginTop: 6 }}>
              {emailError}
            </div>
          )}
        </div>
        <div style={{ marginBottom: 16 }}>
          <label htmlFor="edit-parent-phone" style={modalLabelStyle}>Parent Phone</label>
          <input id="edit-parent-phone" style={modalInputStyle} value={phone} onChange={e => setPhone(e.target.value)} placeholder="(312) 555-0100" />
        </div>
        <div className="member-modal-grid-3">
          <div>
            <label htmlFor="edit-athlete-birthday" style={modalLabelStyle}>Athlete Birthday</label>
            <input
              id="edit-athlete-birthday"
              type="date"
              max={todayIso}
              aria-invalid={!!birthdayError}
              style={{ ...modalInputStyle, borderColor: birthdayError ? brand.danger : brand.border }}
              value={birthday}
              onChange={e => {
                const next = e.target.value;
                setBirthday(next);
                const check = validateAthleteBirthday(next);
                if (!check.ok) {
                  setBirthdayError(check.error);
                } else {
                  setBirthdayError(null);
                  const derived = check.value ? deriveAgeGroupFromBirthday(check.value) : null;
                  if (derived) setAgeGroup(derived);
                }
              }}
            />
            {birthdayError && (
              <div role="alert" style={{ fontSize: 12, color: brand.dangerText, marginTop: 6 }}>
                {birthdayError}
              </div>
            )}
          </div>
          <div>
            <label htmlFor="edit-athlete-sport" style={modalLabelStyle}>Sport</label>
            <select
              id="edit-athlete-sport"
              aria-invalid={!!sportError}
              style={{ ...modalInputStyle, appearance: 'auto', borderColor: sportError ? brand.danger : brand.border }}
              value={sport}
              onChange={e => { setSport(e.target.value); if (sportError) setSportError(null); }}
            >
              <option value="">Select…</option>
              {SPORT_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            {sportError && (
              <div role="alert" style={{ fontSize: 12, color: brand.dangerText, marginTop: 6 }}>
                {sportError}
              </div>
            )}
          </div>
          <div>
            <label htmlFor="edit-athlete-age-group" style={modalLabelStyle}>Age Group</label>
            <select
              id="edit-athlete-age-group"
              style={{ ...modalInputStyle, appearance: 'auto' }}
              value={ageGroup}
              onChange={e => setAgeGroup(e.target.value)}
            >
              <option value="">Select…</option>
              {AGE_GROUP_OPTIONS.map(a => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>
        </div>
        {showProgram && (
          <div style={{ marginBottom: 24 }}>
            <label htmlFor="edit-member-program" style={modalLabelStyle}>Program</label>
            <input id="edit-member-program" required style={modalInputStyle} value={program} onChange={e => setProgram(e.target.value)} />
          </div>
        )}
        {error && (
          <div style={{ padding: '8px 10px', background: brand.dangerBg, borderRadius: 6, fontSize: 12, color: brand.danger, marginBottom: 12 }}>
            {error}
          </div>
        )}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <OButton type="button" variant="secondary" onClick={onClose} disabled={saving}>Cancel</OButton>
          <OButton type="submit" variant="gold" disabled={saving}>{saving ? 'Saving…' : 'Save Changes'}</OButton>
        </div>
      </form>
    </ModalShell>
  );
}

function BookSessionModal({ member, onClose }: {
  member: MemberDetail | DemoMemberDetail;
  onClose: () => void;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState<{ date: Date; count: number } | null>(null);
  const kidId = (member as MemberDetail).kidId;

  if (saved) {
    return (
      <ModalShell title="Session Booked" onClose={onClose}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: brand.success, fontWeight: 700, fontSize: 13 }}>
          <CheckCircle size={16} />
          {saved.count} booking{saved.count === 1 ? '' : 's'} saved for {member.name}, starting {saved.date.toLocaleString()}.
        </div>
        <div style={{ marginTop: 16, textAlign: 'right' }}>
          <OButton variant="secondary" onClick={onClose}>Close</OButton>
        </div>
      </ModalShell>
    );
  }

  const isPausedMember = !isDemo(member) && (member as MemberDetail).status === 'paused';

  return (
    <ModalShell
      title={`Book Session for ${member.name}`}
      onClose={onClose}
      maxWidth={720}
      bodyPadding={isDemo(member) || !kidId || isPausedMember ? 24 : 0}
    >
      {isDemo(member) || !kidId ? (
        <div style={{ fontSize: 13, color: brand.textMuted }}>
          This is a demo record and cannot have real bookings created for it.
          <div style={{ marginTop: 16, textAlign: 'right' }}>
            <OButton variant="secondary" onClick={onClose}>Close</OButton>
          </div>
        </div>
      ) : isPausedMember ? (
        <div role="alert" style={{ fontSize: 13, color: brand.textLight, lineHeight: 1.5 }}>
          <strong style={{ color: brand.warning }}>Membership is paused.</strong> Session bookings are restricted while this membership is paused. Resume the membership first to book a session.
          <div style={{ marginTop: 16, textAlign: 'right' }}>
            <OButton variant="secondary" onClick={onClose}>Close</OButton>
          </div>
        </div>
      ) : (
        <NewBookingForm initialAthleteId={kidId} showNotes onClose={onClose}
          onSaved={(date, count = 1) => { setSaved({ date, count }); router.refresh(); }} />
      )}
    </ModalShell>
  );
}

function isDemo(m: MemberDetail | DemoMemberDetail): m is DemoMemberDetail {
  return 'homeworkScore' in m && 'emailHistory' in m;
}

function monthsAgo(joinedDate: string): number {
  const parts = joinedDate.split(' ');
  if (parts.length < 2) return 0;
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const mon = months.indexOf(parts[0]);
  const yr = parseInt(parts[1], 10);
  if (mon < 0 || isNaN(yr)) return 0;
  const now = new Date();
  return Math.max(1, (now.getFullYear() - yr) * 12 + (now.getMonth() - mon));
}

function formatNextBilling(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

function KPIBlock({ label, value, sub, highlight }: { label: string; value: string | number; sub?: string; highlight?: boolean }) {
  return (
    <div style={{
      background: brand.surface,
      border: `1px solid ${brand.border}`,
      borderRadius: 10,
      padding: '14px 16px',
      display: 'flex',
      flexDirection: 'column',
      gap: 4,
    }}>
      <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase' }}>{label}</div>
      <div style={{
        fontSize: 26,
        fontWeight: 800,
        fontFamily: fonts.display,
        color: highlight ? brand.success : brand.text,
        lineHeight: 1.1,
      }}>
        {value}
      </div>
      {sub && <div style={{ fontSize: 12, color: brand.textMuted }}>{sub}</div>}
    </div>
  );
}

function Sparkline({ points }: { points: number[] }) {
  if (!points || points.length < 2) return null;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  const w = 320;
  const h = 60;
  const pad = 8;
  const xs = points.map((_, i) => pad + (i / (points.length - 1)) * (w - pad * 2));
  const ys = points.map(v => h - pad - ((v - min) / range) * (h - pad * 2));
  const d = xs.map((x, i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${ys[i].toFixed(1)}`).join(' ');
  const fillD = `${d} L ${xs[xs.length-1].toFixed(1)} ${h} L ${xs[0].toFixed(1)} ${h} Z`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', height: 60, display: 'block' }} preserveAspectRatio="none">
      <defs>
        <linearGradient id="spark-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={brand.success} stopOpacity="0.18" />
          <stop offset="100%" stopColor={brand.success} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={fillD} fill="url(#spark-fill)" />
      <path d={d} fill="none" stroke={brand.success} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function InfoRow({ label, value, large }: { label: string; value: string; large?: boolean }) {
  return (
    <div>
      <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: large ? 15 : 13, fontWeight: large ? 700 : 500, color: brand.text }}>{value}</div>
    </div>
  );
}

function formatDateShort(isoDate: string | null): string {
  if (!isoDate) return '—';
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const d = new Date(isoDate + 'T00:00:00');
  if (isNaN(d.getTime())) return '—';
  return `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

function formatMembershipEndSummary(expiresAt: string | null | undefined): {
  label: string;
  isExpired: boolean;
  isoDate: string | null;
} {
  const isoDate = extractIsoDate(expiresAt);
  if (!isoDate) {
    return { label: 'No end date', isExpired: false, isoDate: null };
  }
  const parsedMs = expiresAt ? Date.parse(expiresAt) : NaN;
  const isExpired = !Number.isNaN(parsedMs) ? parsedMs <= Date.now() : isoDate < toLocalIsoDate();
  const formatted = formatDateShort(isoDate);
  return {
    label: isExpired ? `Expired · ${formatted}` : formatted,
    isExpired,
    isoDate,
  };
}

function PauseSection({ member, scheduled = false }: { member: MemberDetail; scheduled?: boolean }) {
  const [resuming, setResuming] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [resumeDone] = useState(false);
  const [resumeErr, setResumeErr] = useState<string | null>(null);

  const { pauseStart, pauseEnd } = member;

  const handleResumeEarly = useCallback(async () => {
    setResuming(true);
    setResumeErr(null);
    try {
      const res = await fetch('/api/memberships/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ membership_id: member.id }),
      });
      const data = await res.json() as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setResumeErr(typeof data.error === 'string' ? data.error : `Error ${res.status}`);
        setConfirmOpen(false);
      } else {
        setConfirmOpen(false);
        window.location.reload();
      }
    } catch (err) {
      setResumeErr(err instanceof Error ? err.message : 'Unknown error');
      setConfirmOpen(false);
    } finally {
      setResuming(false);
    }
  }, [member.id]);

  if (resumeDone) {
    return (
      <div>
        <SectionHeader title="Membership Pause" />
        <OCard style={{ padding: 14, borderLeft: `4px solid ${brand.success}` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <PlayCircle size={16} color={brand.success} />
            <span style={{ fontSize: 13, fontWeight: 700, color: brand.success }}>
              Membership resumed successfully
            </span>
          </div>
          <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 6 }}>
            Billing will resume on the next billing date.
          </div>
        </OCard>
      </div>
    );
  }

  return (
    <div>
      <SectionHeader title="Membership Pause" />
      <OCard style={{ padding: 14, borderLeft: `4px solid ${brand.warning}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <PauseCircle size={16} color={brand.warning} />
          <Chip color="warning">{scheduled ? 'Pause scheduled' : 'Paused'}</Chip>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: brand.textMuted }}>{scheduled ? 'Pause starts' : 'Paused on'}</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: brand.text }}>
              {formatDateShort(pauseStart)}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: brand.textMuted }}>Auto-resumes</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: brand.text }}>
              {pauseEnd ? formatDateShort(pauseEnd) : 'Not scheduled'}
            </span>
          </div>
          {member.sessionsRemaining != null && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: brand.textMuted }}>Session balance</span>
              <span style={{ fontSize: 12, fontWeight: 700, color: brand.text }}>
                {member.sessionsRemaining} session{member.sessionsRemaining !== 1 ? 's' : ''} remaining
              </span>
            </div>
          )}
          <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 4, fontStyle: 'italic' }}>
            {scheduled
              ? 'The membership stays active, with normal access and billing, until the pause starts.'
              : pauseEnd
                ? 'No billing charges until the resume date.'
                : 'No billing charges while paused. It stays paused until someone resumes it.'}
          </div>
        </div>

        {resumeErr && (
          <div style={{
            padding: '8px 10px', background: brand.dangerBg, borderRadius: 6,
            fontSize: 12, color: brand.danger, marginBottom: 8,
          }}>
            {resumeErr}
          </div>
        )}

        <button
          type="button"
          onClick={() => setConfirmOpen(true)}
          disabled={resuming}
          style={{
            width: '100%', padding: '8px 0', borderRadius: 6,
            border: `1px solid ${brand.gold}`, background: brand.gold,
            color: brand.dark, fontSize: 12, fontWeight: 700,
            cursor: resuming ? 'not-allowed' : 'pointer',
            opacity: resuming ? 0.6 : 1, letterSpacing: 0.5,
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
          }}
        >
          <PlayCircle size={14} />
          {scheduled ? (resuming ? 'Cancelling…' : 'Cancel Scheduled Pause') : (resuming ? 'Resuming…' : pauseEnd ? 'Resume Early' : 'Resume Membership')}
        </button>
      </OCard>
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => { if (!resuming) setConfirmOpen(false); }}
        onConfirm={handleResumeEarly}
        title={scheduled ? 'Cancel scheduled pause?' : 'Resume membership immediately?'}
        description={
          scheduled
            ? 'The membership stays active and billing continues as normal.'
            : 'Billing will restart on the next billing date.'
        }
        confirmLabel={scheduled ? 'Cancel Scheduled Pause' : pauseEnd ? 'Resume Early' : 'Resume Membership'}
        loading={resuming}
      />
    </div>
  );
}

function SessionsOverrideSection({ member }: { member: MemberDetail }) {
  const [editing, setEditing] = useState(false);
  const [inputValue, setInputValue] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [currentRemaining, setCurrentRemaining] = useState<number | null>(member.sessionsRemaining);

  useEffect(() => {
    setCurrentRemaining(member.sessionsRemaining);
  }, [member.sessionsRemaining]);

  const sessionsTotal = member.sessionsTotal ?? 0;

  const handleEdit = useCallback(() => {
    setInputValue(String(currentRemaining ?? 0));
    setSaveError(null);
    setEditing(true);
  }, [currentRemaining]);

  const handleSave = useCallback(async () => {
    const parsed = parseInt(inputValue, 10);
    if (isNaN(parsed) || parsed < 0) {
      setSaveError('Enter a valid non-negative number.');
      return;
    }
    if (parsed > sessionsTotal) {
      setSaveError(`Cannot exceed total (${sessionsTotal}).`);
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch('/api/memberships/sessions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ membership_id: member.id, sessions_remaining: parsed }),
      });
      const data = await res.json() as { ok?: boolean; sessions_remaining?: number; error?: string };
      if (!res.ok || !data.ok) {
        setSaveError(data.error ?? `Error ${res.status}`);
      } else {
        setCurrentRemaining(data.sessions_remaining ?? parsed);
        setEditing(false);
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setSaving(false);
    }
  }, [inputValue, member.id, sessionsTotal]);

  // All hooks must be called before any conditional return
  if (member.planType !== 'otc' || member.sessionsTotal === null) return null;

  return (
    <div>
      <SectionHeader title="Session Pack" />
      <OCard style={{ padding: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <Package size={14} color={brand.gold} />
          <span style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1 }}>
            {member.program}
          </span>
        </div>

        {/* Credit bar */}
        <div style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
            <span style={{ fontSize: 24, fontWeight: 800, fontFamily: fonts.display, color: (currentRemaining ?? 0) === 0 ? brand.danger : brand.text }}>
              {currentRemaining ?? 0}
            </span>
            <span style={{ fontSize: 12, color: brand.textMuted }}>of {sessionsTotal} remaining</span>
          </div>
          <div style={{ height: 6, background: brand.surfaceAlt, borderRadius: 4, overflow: 'hidden' }}>
            <div style={{
              height: '100%',
              width: `${sessionsTotal > 0 ? Math.round(((currentRemaining ?? 0) / sessionsTotal) * 100) : 0}%`,
              background: (currentRemaining ?? 0) === 0 ? brand.danger : brand.success,
              borderRadius: 4,
              transition: 'width 0.3s ease',
            }} />
          </div>
        </div>

        {/* Editing UI */}
        {editing ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input
                type="number"
                aria-label="Sessions remaining"
                min={0}
                max={sessionsTotal}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                style={{
                  flex: 1,
                  padding: '6px 10px',
                  borderRadius: 6,
                  border: `1px solid ${brand.border}`,
                  background: brand.surfaceAlt,
                  color: brand.text,
                  fontSize: 14,
                  fontWeight: 700,
                  outline: 'none',
                }}
              />
              <OButton
                variant="gold"
                size="sm"
                onClick={handleSave}
                disabled={saving}
                style={{ flexShrink: 0 }}
              >
                {saving ? 'Saving…' : 'Save'}
              </OButton>
              <OButton
                variant="secondary"
                size="sm"
                onClick={() => setEditing(false)}
                disabled={saving}
                style={{ flexShrink: 0 }}
              >
                Cancel
              </OButton>
            </div>
            {saveError && (
              <div style={{ fontSize: 12, color: brand.danger }}>{saveError}</div>
            )}
            <div style={{ fontSize: 12, color: brand.textMuted }}>
              Staff override — enter 0–{sessionsTotal}. This updates the credit balance immediately.
            </div>
          </div>
        ) : (
          <button
            onClick={handleEdit}
            style={{
              width: '100%',
              padding: '7px 0',
              borderRadius: 6,
              border: `1px solid ${brand.border}`,
              background: 'transparent',
              color: brand.textMuted,
              fontSize: 12,
              fontWeight: 700,
              cursor: 'pointer',
              letterSpacing: 0.5,
            }}
          >
            Override sessions remaining
          </button>
        )}
      </OCard>
    </div>
  );
}

function EftWeeklyCreditsSection({ member }: { member: MemberDetail }) {
  if (
    member.planType !== 'eft' ||
    member.weeklyTotal === null ||
    member.weeklySessionsUsed === null
  ) return null;

  const used    = member.weeklySessionsUsed;
  const total   = member.weeklyTotal;
  const remaining = Math.max(0, total - used);
  const pct     = total > 0 ? Math.round((remaining / total) * 100) : 0;
  const monday  = member.weeklyPeriodStart;

  return (
    <div>
      <SectionHeader title="Weekly Credits" />
      <OCard style={{ padding: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <Package size={14} color={brand.gold} />
          <span style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1 }}>
            {member.program}
          </span>
        </div>

        <div style={{ marginBottom: 8 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
            <span style={{
              fontSize: 24,
              fontWeight: 800,
              fontFamily: fonts.display,
              color: remaining === 0 ? brand.danger : brand.text,
            }}>
              {remaining}
            </span>
            <span style={{ fontSize: 12, color: brand.textMuted }}>
              of {total} remaining this week
            </span>
          </div>
          <div style={{ height: 6, background: brand.surfaceAlt, borderRadius: 4, overflow: 'hidden' }}>
            <div style={{
              height: '100%',
              width: `${pct}%`,
              background: remaining === 0 ? brand.danger : brand.success,
              borderRadius: 4,
              transition: 'width 0.3s ease',
            }} />
          </div>
        </div>

        {monday && (
          <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 8 }}>
            Week starting {monday} · Resets every Monday.
          </div>
        )}
      </OCard>
    </div>
  );
}

function ChangeBillingDateSection({ member }: { member: MemberDetail }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selectedDay, setSelectedDay] = useState<number>(member.billingAnchorDay ?? 1);
  const [changeType, setChangeType] = useState<'permanent' | 'one_time'>('permanent');
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [result, setResult] = useState<{ effectiveDate: string; changeType: string; newDay: number } | null>(null);
  const selectRef = useRef<HTMLSelectElement>(null);

  const handleOpen = useCallback(() => {
    setSelectedDay(member.billingAnchorDay ?? 1);
    setChangeType('permanent');
    setSaveErr(null);
    setResult(null);
    setOpen(true);
  }, [member.billingAnchorDay]);

  const handleSubmit = useCallback(async () => {
    setSaving(true);
    setSaveErr(null);
    try {
      const res = await fetch(`/api/owner/memberships/${member.id}/billing-date`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ new_anchor_day: selectedDay, change_type: changeType }),
      });
      const data = await res.json() as {
        ok?: boolean;
        effective_date?: string;
        change_type?: string;
        new_anchor_day?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setSaveErr(data.error ?? `Error ${res.status}`);
      } else {
        setResult({
          effectiveDate: data.effective_date ?? '',
          changeType: data.change_type ?? changeType,
          newDay: data.new_anchor_day ?? selectedDay,
        });
        setOpen(false);
        router.refresh();
      }
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setSaving(false);
    }
  }, [member.id, selectedDay, changeType, router]);

  if (member.planType !== 'eft' || !member.stripeSubscriptionId) return null;

  const currentDay = member.billingAnchorDay;
  const currentDayLabel = currentDay ? `${currentDay}${['th','st','nd','rd'][((currentDay % 100 - 20) % 10)] ?? ['th','st','nd','rd'][currentDay % 100] ?? 'th'} of each month` : '—';

  if (result) {
    const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    const d = new Date(result.effectiveDate + 'T00:00:00');
    const dateStr = isNaN(d.getTime()) ? result.effectiveDate : `${months[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
    const newDayOrdinal = `${result.newDay}${['th','st','nd','rd'][((result.newDay % 100 - 20) % 10)] ?? ['th','st','nd','rd'][result.newDay % 100] ?? 'th'}`;
    const origDay = member.billingAnchorDay ?? result.newDay;
    const origDayOrdinal = `${origDay}${['th','st','nd','rd'][((origDay % 100 - 20) % 10)] ?? ['th','st','nd','rd'][origDay % 100] ?? 'th'}`;
    return (
      <div>
        <SectionHeader title="Billing Date" />
        <OCard style={{ padding: 14, borderLeft: `4px solid ${brand.success}` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Calendar size={16} color={brand.success} />
            <span style={{ fontSize: 13, fontWeight: 700, color: brand.success }}>
              Billing date updated
            </span>
          </div>
          <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 6, lineHeight: 1.6 }}>
            {result.changeType === 'permanent'
              ? `Billing date changed to the ${newDayOrdinal} of each month, effective ${dateStr}.`
              : `Next payment moved to ${dateStr}. Future payments will continue on the ${origDayOrdinal} as normal.`}
          </div>
          <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 4 }}>
            A confirmation email has been sent to the parent.
          </div>
          <button
            onClick={() => { setResult(null); handleOpen(); }}
            style={{
              width: '100%', padding: '7px 0', borderRadius: 6, marginTop: 10,
              border: `1px solid ${brand.border}`, background: 'transparent',
              color: brand.textMuted, fontSize: 12, fontWeight: 700,
              cursor: 'pointer', letterSpacing: 0.5,
            }}
          >
            Change billing date again
          </button>
        </OCard>
      </div>
    );
  }

  return (
    <div>
      <SectionHeader title="Billing Date" />
      <OCard style={{ padding: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <Calendar size={14} color={brand.gold} />
          <span style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: 1 }}>
            Current anchor
          </span>
          <span style={{ fontSize: 12, fontWeight: 700, color: brand.text, marginLeft: 4 }}>
            {currentDayLabel}
          </span>
        </div>

        {!open ? (
          <button
            onClick={handleOpen}
            style={{
              width: '100%', padding: '7px 0', borderRadius: 6,
              border: `1px solid ${brand.border}`, background: 'transparent',
              color: brand.textMuted, fontSize: 12, fontWeight: 700,
              cursor: 'pointer', letterSpacing: 0.5,
            }}
          >
            Change billing date
          </button>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div>
              <label htmlFor="billing-anchor-day-select" style={{ display: 'block', fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase' as const, marginBottom: 4 }}>
                New billing day (1–28)
              </label>
              <select
                id="billing-anchor-day-select"
                ref={selectRef}
                value={selectedDay}
                onChange={e => setSelectedDay(Number(e.target.value))}
                style={{
                  width: '100%', padding: '7px 10px', borderRadius: 6,
                  border: `1px solid ${brand.border}`, background: brand.surfaceAlt,
                  color: brand.text, fontSize: 13, fontWeight: 700, outline: 'none',
                }}
              >
                {Array.from({ length: 28 }, (_, i) => i + 1).map(d => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>

            <div>
              <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase' as const, marginBottom: 4 }}>
                Applies to
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {(['permanent', 'one_time'] as const).map(opt => (
                  <label
                    key={opt}
                    style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer' }}
                  >
                    <input
                      type="radio"
                      name="change_type"
                      value={opt}
                      checked={changeType === opt}
                      onChange={() => setChangeType(opt)}
                      style={{ marginTop: 2, accentColor: brand.gold }}
                    />
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 700, color: brand.text }}>
                        {opt === 'permanent' ? 'All future payments' : 'Next payment only'}
                      </div>
                      <div style={{ fontSize: 12, color: brand.textMuted }}>
                        {opt === 'permanent'
                          ? 'Permanently shifts the billing anchor to the new day.'
                          : 'Moves just the next charge; billing returns to the current day after that.'}
                      </div>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            {saveErr && (
              <div style={{
                padding: '8px 10px', background: brand.dangerBg, borderRadius: 6,
                fontSize: 12, color: brand.danger,
              }}>
                {saveErr}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8 }}>
              <OButton
                variant="gold"
                size="sm"
                onClick={handleSubmit}
                disabled={saving}
                style={{ flex: 1 }}
              >
                {saving ? 'Saving…' : 'Confirm change'}
              </OButton>
              <OButton
                variant="secondary"
                size="sm"
                onClick={() => { setOpen(false); setSaveErr(null); }}
                disabled={saving}
                style={{ flex: 1 }}
              >
                Cancel
              </OButton>
            </div>
            <div style={{ fontSize: 12, color: brand.textMuted }}>
              A confirmation email will be sent to the parent.
            </div>
          </div>
        )}
      </OCard>
    </div>
  );
}

function SubscriptionSection({
  member,
  onPriceChanged,
  onRenewed,
}: {
  member: MemberDetail;
  onPriceChanged?: (newMrr: number) => void;
  onRenewed?: (updates: {
    expiresAt: string;
    sessionsRemaining?: number | null;
    sessionsTotal?: number | null;
  }) => void;
}) {
  const router = useRouter();
  const [cancelling, setCancelling] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelDate, setCancelDate] = useState('');
  const [cancelDone, setCancelDone] = useState<string | null>(null);
  const [cancelledNow, setCancelledNow] = useState(false);
  const [cancelErr, setCancelErr] = useState<string | null>(null);

  const [reinstating, setReinstating] = useState(false);
  const [reinstateErr, setReinstateErr] = useState<string | null>(null);
  const [reinstateDone, setReinstateDone] = useState<string | null>(null);

  const [retryingPayment, setRetryingPayment] = useState(false);
  const [retryErr, setRetryErr] = useState<string | null>(null);
  const [retryDone, setRetryDone] = useState<string | null>(null);
  const [activating, setActivating] = useState(false);
  const [activateDone, setActivateDone] = useState<{ subId: string; nextBilling: string | null } | null>(null);
  const [activateErr, setActivateErr] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<'reinstate' | 'retry' | 'activate' | null>(null);

  // ── Change billing price modal state ───────────────────────────────────────
  const [priceModalOpen, setPriceModalOpen] = useState(false);
  const [priceInput, setPriceInput] = useState('');
  const [priceNote, setPriceNote] = useState('');
  const [priceSaving, setPriceSaving] = useState(false);
  const [priceErr, setPriceErr] = useState<string | null>(null);
  const [priceSuccess, setPriceSuccess] = useState<string | null>(null);

  // ── Internal membership renewal modal state ────────────────────────────────
  const [renewModalOpen, setRenewModalOpen] = useState(false);
  const [renewMode, setRenewMode] = useState<'preset' | 'custom'>('preset');
  const [renewMonths, setRenewMonths] = useState<number>(1);
  const [renewCustomDate, setRenewCustomDate] = useState('');
  const [renewAddSessions, setRenewAddSessions] = useState('');
  const [renewPaymentAmount, setRenewPaymentAmount] = useState('');
  const [renewPaymentMethod, setRenewPaymentMethod] = useState<'cash' | 'card' | 'eft'>('cash');
  const [renewNote, setRenewNote] = useState('');
  const [renewSaving, setRenewSaving] = useState(false);
  const [renewErr, setRenewErr] = useState<string | null>(null);
  const [renewSuccess, setRenewSuccess] = useState<string | null>(null);

  // ── Promo code state ───────────────────────────────────────────────────────
  const [promoInput, setPromoInput] = useState('');
  const [promoValidating, setPromoValidating] = useState(false);
  const [promoValid, setPromoValid] = useState<{
    discountType: 'percent' | 'fixed';
    discountValue: number;
    code: string;
  } | null>(null);
  const [promoErr, setPromoErr] = useState<string | null>(null);

  const todayIso = toLocalIsoDate();
  const periodEndIso = extractIsoDate(member.nextBillingAt);
  const hasFuturePeriodEnd = Boolean(periodEndIso && periodEndIso >= todayIso);

  const openPriceModal = useCallback(() => {
    setPriceInput(member.mrr > 0 ? member.mrr.toFixed(2) : '');
    setPriceNote('');
    setPriceErr(null);
    setPriceModalOpen(true);
  }, [member.mrr]);

  const openRenewModal = useCallback(() => {
    setRenewMode('preset');
    setRenewMonths(1);
    setRenewCustomDate('');
    setRenewAddSessions('');
    setRenewPaymentAmount('');
    setRenewPaymentMethod('cash');
    setRenewNote('');
    setRenewErr(null);
    setRenewModalOpen(true);
  }, []);

  const renewPreview = calculateRenewalEndDate({
    currentExpiresAt: member.expiresAt ?? null,
    todayIso,
    durationMonths: renewMode === 'preset' ? renewMonths : undefined,
    customEndDate: renewMode === 'custom' ? renewCustomDate : undefined,
  });

  const parsedRenewSessions = renewAddSessions.trim() === ''
    ? 0
    : /^\d+$/.test(renewAddSessions.trim())
      ? Number(renewAddSessions.trim())
      : NaN;

  const parsedRenewPaymentCents = renewPaymentAmount.trim() === ''
    ? null
    : parseDollarInputToCents(renewPaymentAmount);

  const renewHasPendingCancel = Boolean(
    member.cancelAt || member.cancelRequestedAt || member.cancelEffectiveAt || cancelDone,
  );

  const handleConfirmRenew = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (renewSaving) return;

    if (!renewPreview.ok) {
      setRenewErr(renewPreview.error);
      return;
    }
    if (member.planType === 'otc' && renewAddSessions.trim() !== '') {
      if (!Number.isInteger(parsedRenewSessions) || parsedRenewSessions < 0 || parsedRenewSessions > 500) {
        setRenewErr('Added sessions must be a whole number between 0 and 500.');
        return;
      }
    }
    if (renewPaymentAmount.trim() !== '' && parsedRenewPaymentCents === null) {
      setRenewErr('Enter a valid positive dollar amount for the internal payment (e.g. 150.00).');
      return;
    }

    setRenewSaving(true);
    setRenewErr(null);
    try {
      const payload: Record<string, unknown> = {
        ...(renewMode === 'preset'
          ? { duration_months: renewMonths }
          : { new_end_date: renewCustomDate }),
        ...(member.planType === 'otc' && parsedRenewSessions > 0 ? { add_sessions: parsedRenewSessions } : {}),
        ...(parsedRenewPaymentCents !== null
          ? { payment_amount_cents: parsedRenewPaymentCents, payment_method: renewPaymentMethod }
          : {}),
        ...(renewNote.trim() ? { note: renewNote.trim() } : {}),
      };

      const res = await fetch(`/api/owner/memberships/${member.id}/renew`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        expires_at?: string;
        new_end_date?: string;
        sessions_remaining?: number | null;
        sessions_total?: number | null;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setRenewErr(data.error ?? `Error ${res.status}`);
      } else {
        setCancelDone(null);
        if (data.expires_at) {
          onRenewed?.({
            expiresAt: data.expires_at,
            sessionsRemaining: data.sessions_remaining,
            sessionsTotal: data.sessions_total,
          });
        }
        const endLabel = data.new_end_date
          ? formatIsoDateLong(data.new_end_date)
          : formatIsoDateLong(renewPreview.value.newEndDate);
        setRenewSuccess(`Membership renewed through ${endLabel}.`);
        setRenewModalOpen(false);
        router.refresh();
      }
    } catch (err) {
      setRenewErr(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setRenewSaving(false);
    }
  }, [
    renewSaving,
    renewPreview,
    member.id,
    member.planType,
    renewAddSessions,
    parsedRenewSessions,
    renewPaymentAmount,
    parsedRenewPaymentCents,
    renewMode,
    renewMonths,
    renewCustomDate,
    renewPaymentMethod,
    renewNote,
    onRenewed,
    router,
  ]);

  const currentAmountCents = Math.round(member.mrr * 100);
  const parsedNewPriceCents = parseDollarInputToCents(priceInput);
  const isPriceChanged = parsedNewPriceCents !== null && parsedNewPriceCents !== currentAmountCents;

  const handleConfirmPriceChange = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedNewPriceCents || parsedNewPriceCents === currentAmountCents) return;

    setPriceSaving(true);
    setPriceErr(null);
    try {
      const res = await fetch(`/api/owner/memberships/${member.id}/price`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount_cents: parsedNewPriceCents,
          note: priceNote.trim() || undefined,
        }),
      });
      const data = await res.json() as {
        ok?: boolean;
        amount_cents?: number;
        stripe_updated?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setPriceErr(data.error ?? `Error ${res.status}`);
      } else {
        const updatedMrr = (data.amount_cents ?? parsedNewPriceCents) / 100;
        onPriceChanged?.(updatedMrr);
        setPriceSuccess(
          data.stripe_updated
            ? `Recurring price updated to $${updatedMrr.toFixed(2)}/mo for the next billing cycle.`
            : `Stored recurring price updated to $${updatedMrr.toFixed(2)}/mo.`,
        );
        setPriceModalOpen(false);
        router.refresh();
      }
    } catch (err) {
      setPriceErr(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setPriceSaving(false);
    }
  }, [parsedNewPriceCents, currentAmountCents, member.id, priceNote, onPriceChanged, router]);

  const handleValidatePromo = useCallback(async () => {
    const code = promoInput.trim().toUpperCase();
    if (!code) return;
    setPromoValidating(true);
    setPromoErr(null);
    setPromoValid(null);
    try {
      const res = await fetch('/api/admin/promo-codes/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, plan_name: member.program }),
      });
      const data = await res.json() as {
        ok?: boolean;
        error_code?: string;
        discount_type?: 'percent' | 'fixed';
        discount_value?: number;
        code?: string;
        error?: string;
      };
      if (!res.ok) {
        setPromoErr(data.error ?? 'Validation failed');
      } else if (!data.ok) {
        const msgs: Record<string, string> = {
          INVALID: 'This code is invalid.',
          EXPIRED: 'This code has expired.',
          EXHAUSTED: 'This code has reached its maximum number of uses.',
          PLAN_MISMATCH: 'This code does not apply to this plan.',
        };
        setPromoErr(msgs[data.error_code ?? 'INVALID'] ?? 'This code is invalid.');
      } else {
        setPromoValid({
          discountType: data.discount_type!,
          discountValue: data.discount_value!,
          code: data.code!,
        });
      }
    } catch {
      setPromoErr('Could not validate code. Try again.');
    } finally {
      setPromoValidating(false);
    }
  }, [promoInput, member.program]);

  const handleReinstate = useCallback(async () => {
    setReinstating(true);
    setReinstateErr(null);
    setReinstateDone(null);
    try {
      const res = await fetch(`/api/owner/memberships/${member.id}/reinstate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setReinstateErr(data.error ?? `Error ${res.status}`);
        setConfirmAction(null);
      } else {
        setReinstateDone('Membership reinstated and active.');
        setConfirmAction(null);
        window.location.reload();
      }
    } catch (err) {
      setReinstateErr(err instanceof Error ? err.message : 'Unknown error');
      setConfirmAction(null);
    } finally {
      setReinstating(false);
    }
  }, [member.id]);

  const handleRetryPayment = useCallback(async () => {
    setRetryingPayment(true);
    setRetryErr(null);
    setRetryDone(null);
    try {
      const res = await fetch(`/api/owner/memberships/${member.id}/retry-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        message?: string;
        membership_status?: string;
      };
      if (!res.ok || !data.ok) {
        setRetryErr(data.message ?? data.error ?? `Error ${res.status}`);
        setConfirmAction(null);
      } else {
        setRetryDone(data.message ?? 'Payment retry succeeded.');
        setConfirmAction(null);
        window.location.reload();
      }
    } catch (err) {
      setRetryErr(err instanceof Error ? err.message : 'Unknown error');
      setConfirmAction(null);
    } finally {
      setRetryingPayment(false);
    }
  }, [member.id]);

  const openCancelModal = useCallback(() => {
    setCancelDate(member.planType === 'otc' ? todayIso : '');
    setCancelErr(null);
    setCancelModalOpen(true);
  }, [member.planType, todayIso]);

  const handleConfirmCancel = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelDate) return;

    setCancelling(true);
    setCancelErr(null);
    try {
      const isImmediate = member.planType === 'otc' || cancelDate === todayIso;
      const res = await fetch('/api/stripe/subscription/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          membership_id: member.id,
          cancel_date: cancelDate,
          immediate: isImmediate,
        }),
      });
      const data = await res.json() as {
        ok?: boolean;
        cancel_at?: string;
        cancel_effective_at?: string;
        cancelled_immediately?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setCancelErr(data.error ?? `Error ${res.status}`);
      } else {
        const effective = data.cancel_effective_at ?? data.cancel_at;
        const label = data.cancelled_immediately || isImmediate
          ? 'Cancelled immediately'
          : effective
            ? `Cancels ${formatNextBilling(effective)}`
            : `Cancels ${formatIsoDateLong(cancelDate)}`;
        setCancelDone(label);
        if (data.cancelled_immediately || isImmediate) {
          setCancelledNow(true);
        }
        setCancelModalOpen(false);
        router.refresh();
      }
    } catch (err) {
      setCancelErr(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setCancelling(false);
    }
  }, [member.id, member.planType, cancelDate, todayIso, router]);

  const isLinkingActiveEft = member.status === 'active' && member.planType === 'eft' && !member.stripeSubscriptionId;

  const handleActivate = useCallback(async () => {
    if (activating) return;
    setActivating(true);
    setActivateErr(null);
    try {
      const reqBody: Record<string, unknown> = {
        membership_id: member.id,
        ...(isLinkingActiveEft ? { link_only: true } : {}),
      };
      if (promoValid) reqBody.promo_code = promoValid.code;
      const idemKey = `${isLinkingActiveEft ? 'link' : 'activate'}:${member.id}:${promoValid?.code ?? 'none'}`;

      const res = await fetch('/api/memberships/activate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idemKey,
        },
        body: JSON.stringify({ ...reqBody, idempotencyKey: idemKey }),
      });
      const data = await res.json() as {
        ok?: boolean;
        subscription_id?: string;
        next_billing_at?: string;
        stripe_skipped?: boolean;
        stripe_error?: string;
        reason?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setActivateErr(typeof data.error === 'string' ? data.error : `Error ${res.status}`);
        setConfirmAction(null);
      } else if (data.stripe_skipped) {
        // Membership activated but Stripe subscription not yet linked:
        // family hasn't saved a payment card yet (or plan is not EFT).
        setActivateDone({ subId: '', nextBilling: null });
        setConfirmAction(null);
        router.refresh();
      } else {
        setActivateDone({
          subId: data.subscription_id ?? '',
          nextBilling: data.next_billing_at ?? null,
        });
        setConfirmAction(null);
        router.refresh();
      }
    } catch (err) {
      setActivateErr(err instanceof Error ? err.message : 'Unknown error');
      setConfirmAction(null);
    } finally {
      setActivating(false);
    }
  }, [activating, isLinkingActiveEft, member.id, promoValid, router]);

  const { subscriptionStatus, nextBillingAt, stripeSubscriptionId, cancelAt: persistedCancelAt,
          cancelRequestedAt, cancelEffectiveAt } = member;

  // If DB already has a cancel_at (persisted when cancel was first triggered),
  // pre-populate cancelDone so the "Cancels on <date>" label survives page reloads.
  // We only set it once on mount — if the admin cancels again in this session,
  // the handleCancel callback will overwrite it via setCancelDone.
  const persistedCancelLabel = persistedCancelAt
    ? `Cancels ${formatNextBilling(persistedCancelAt)}`
    : null;

  // Use in-session cancelDone if set, otherwise fall back to persisted DB value.
  const effectiveCancelDone = cancelDone ?? persistedCancelLabel;

  const canChangePrice = member.planType === 'eft' && subscriptionStatus !== 'cancelled';
  const endSummary = formatMembershipEndSummary(member.expiresAt);
  const canRenew = (
    member.status === 'active'
    || member.status === 'at-risk'
    || member.status === 'paused'
  ) && !cancelledNow && subscriptionStatus !== 'cancelled';

  const renewModal = renewModalOpen ? (
    <ModalShell title="Renew Membership" onClose={() => { if (!renewSaving) setRenewModalOpen(false); }} maxWidth={500}>
      <form onSubmit={handleConfirmRenew}>
        <div style={{
          padding: '9px 12px',
          borderRadius: 8,
          background: brand.surfaceAlt,
          border: `1px solid ${brand.border}`,
          marginBottom: 14,
          fontSize: 12,
          color: brand.textMuted,
          lineHeight: 1.5,
        }}>
          Internal facility renewal for <strong style={{ color: brand.text }}>{member.name}</strong> ({member.program}). Extends coverage directly in this portal without charging or calling Stripe.
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.5 }}>
            Current End Date
          </span>
          <span style={{ fontSize: 13, fontWeight: 700, color: endSummary.isExpired ? brand.danger : brand.text }}>
            {endSummary.isoDate ? `${endSummary.isExpired ? 'Expired · ' : ''}${formatIsoDateLong(endSummary.isoDate)}` : 'No end date set'}
          </span>
        </div>

        <div style={{ marginBottom: 14 }}>
          <div style={modalLabelStyle}>Renewal Term</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {RENEWAL_DURATION_PRESET_MONTHS.map(months => {
              const selected = renewMode === 'preset' && renewMonths === months;
              return (
                <button
                  key={months}
                  type="button"
                  onClick={() => { setRenewMode('preset'); setRenewMonths(months); setRenewErr(null); }}
                  style={{
                    padding: '6px 12px',
                    borderRadius: 6,
                    border: `1px solid ${selected ? brand.gold : brand.border}`,
                    background: selected ? withAlpha(brand.gold, '16') : brand.surfaceAlt,
                    color: brand.text,
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  +{months} {months === 1 ? 'Month' : 'Months'}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => { setRenewMode('custom'); setRenewErr(null); }}
              style={{
                padding: '6px 12px',
                borderRadius: 6,
                border: `1px solid ${renewMode === 'custom' ? brand.gold : brand.border}`,
                background: renewMode === 'custom' ? withAlpha(brand.gold, '16') : brand.surfaceAlt,
                color: brand.text,
                fontSize: 12,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Custom Date
            </button>
          </div>
        </div>

        {renewMode === 'custom' && (
          <div style={{ marginBottom: 14 }}>
            <label htmlFor="renew-custom-end-date" style={modalLabelStyle}>New End Date</label>
            <input
              id="renew-custom-end-date"
              type="date"
              required
              min={endSummary.isoDate && endSummary.isoDate > todayIso ? endSummary.isoDate : todayIso}
              value={renewCustomDate}
              onChange={e => { setRenewCustomDate(e.target.value); setRenewErr(null); }}
              style={modalInputStyle}
            />
          </div>
        )}

        {renewPreview.ok ? (
          <div style={{
            padding: '10px 12px',
            borderRadius: 8,
            background: withAlpha(brand.success, '0d'),
            border: `1px solid ${withAlpha(brand.success, '40')}`,
            marginBottom: 14,
            fontSize: 12,
            color: brand.text,
            lineHeight: 1.5,
          }}>
            <div style={{ fontWeight: 700, color: brand.success, marginBottom: 3 }}>
              {renewPreview.value.previousEndDate
                ? `${formatIsoDateLong(renewPreview.value.previousEndDate)} → ${formatIsoDateLong(renewPreview.value.newEndDate)}`
                : `No end date → ${formatIsoDateLong(renewPreview.value.newEndDate)}`}
            </div>
            <div style={{ color: brand.textMuted }}>
              {renewPreview.value.extendedFrom === 'current_end_date'
                ? `Extends from the current end date (+${renewPreview.value.addedDays} days) so all remaining days are preserved.`
                : `Extends from today (+${renewPreview.value.addedDays} days).`}
              {renewHasPendingCancel ? ' Pending cancellation will be cleared.' : ''}
            </div>
          </div>
        ) : renewMode === 'custom' && renewCustomDate ? (
          <div style={{
            padding: '8px 10px',
            borderRadius: 6,
            background: brand.dangerBg,
            marginBottom: 14,
            fontSize: 12,
            color: brand.danger,
          }}>
            {renewPreview.error}
          </div>
        ) : null}

        {member.planType === 'otc' && (
          <div style={{ marginBottom: 14 }}>
            <label htmlFor="renew-add-sessions" style={modalLabelStyle}>
              Add Session Credits (Optional)
            </label>
            <input
              id="renew-add-sessions"
              type="number"
              min="0"
              max="500"
              step="1"
              placeholder="e.g. 4"
              value={renewAddSessions}
              onChange={e => { setRenewAddSessions(e.target.value); setRenewErr(null); }}
              style={modalInputStyle}
            />
            <div style={{ fontSize: 11, color: brand.textMuted, marginTop: 4 }}>
              Current balance: {member.sessionsRemaining ?? 0} of {member.sessionsTotal ?? 0} sessions
              {Number.isInteger(parsedRenewSessions) && parsedRenewSessions > 0
                ? ` → ${(member.sessionsRemaining ?? 0) + parsedRenewSessions} of ${(member.sessionsTotal ?? 0) + parsedRenewSessions} sessions`
                : ''}
            </div>
          </div>
        )}

        <div className="member-modal-grid-2" style={{ marginBottom: 14 }}>
          <div>
            <label htmlFor="renew-payment-amount" style={modalLabelStyle}>
              Internal Payment (Optional, USD)
            </label>
            <input
              id="renew-payment-amount"
              type="number"
              step="0.01"
              min="0.01"
              max="100000"
              placeholder="e.g. 150.00"
              value={renewPaymentAmount}
              onChange={e => { setRenewPaymentAmount(e.target.value); setRenewErr(null); }}
              style={modalInputStyle}
            />
          </div>
          <div>
            <label htmlFor="renew-payment-method" style={modalLabelStyle}>
              Payment Method
            </label>
            <select
              id="renew-payment-method"
              value={renewPaymentMethod}
              onChange={e => setRenewPaymentMethod(e.target.value as 'cash' | 'card' | 'eft')}
              disabled={!renewPaymentAmount.trim()}
              style={{ ...modalInputStyle, appearance: 'auto', opacity: renewPaymentAmount.trim() ? 1 : 0.6 }}
            >
              <option value="cash">Cash</option>
              <option value="card">Card (External / Terminal)</option>
              <option value="eft">EFT / Bank</option>
            </select>
          </div>
        </div>

        <div style={{ marginBottom: 14 }}>
          <label htmlFor="renew-note" style={modalLabelStyle}>Staff Note (Optional)</label>
          <input
            id="renew-note"
            type="text"
            maxLength={300}
            placeholder="e.g. Early 3-month renewal paid at front desk"
            value={renewNote}
            onChange={e => setRenewNote(e.target.value)}
            style={modalInputStyle}
          />
        </div>

        {renewErr && (
          <div role="alert" style={{
            padding: '8px 10px',
            background: brand.dangerBg,
            borderRadius: 6,
            fontSize: 12,
            color: brand.danger,
            marginBottom: 12,
          }}>
            {renewErr}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <OButton type="button" variant="secondary" size="sm" onClick={() => setRenewModalOpen(false)} disabled={renewSaving}>
            Cancel
          </OButton>
          <OButton
            type="submit"
            variant="gold"
            size="sm"
            disabled={renewSaving || !renewPreview.ok}
          >
            {renewSaving ? 'Renewing…' : 'Confirm Renewal'}
          </OButton>
        </div>
      </form>
    </ModalShell>
  ) : null;

  const changePriceModal = priceModalOpen ? (
    <ModalShell title="Change Recurring Billing Price" onClose={() => { if (!priceSaving) setPriceModalOpen(false); }}>
      <form onSubmit={handleConfirmPriceChange}>
        <div style={{ marginBottom: 14 }}>
          <div style={modalLabelStyle}>Current Monthly Price</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: brand.text }}>
            ${member.mrr.toFixed(2)}/mo
          </div>
        </div>
        <div style={{ marginBottom: 14 }}>
          <label htmlFor="change-price-input" style={modalLabelStyle}>New Monthly Price (USD)</label>
          <input
            id="change-price-input"
            type="number"
            step="0.01"
            min="0.01"
            max="100000"
            required
            placeholder="e.g. 175.00"
            value={priceInput}
            onChange={e => { setPriceInput(e.target.value); setPriceErr(null); }}
            style={modalInputStyle}
          />
        </div>
        <div style={{ marginBottom: 14 }}>
          <label htmlFor="change-price-note" style={modalLabelStyle}>Reason / Note (Optional)</label>
          <input
            id="change-price-note"
            type="text"
            maxLength={300}
            placeholder="e.g. Sibling discount or rate adjustment"
            value={priceNote}
            onChange={e => setPriceNote(e.target.value)}
            style={modalInputStyle}
          />
        </div>
        {isPriceChanged && parsedNewPriceCents !== null && (
          <div style={{
            padding: '10px 12px',
            borderRadius: 8,
            background: brand.surfaceAlt,
            border: `1px solid ${brand.border}`,
            marginBottom: 14,
            fontSize: 12,
            color: brand.text,
            lineHeight: 1.5,
          }}>
            <div style={{ fontWeight: 700, marginBottom: 2 }}>
              ${member.mrr.toFixed(2)}/mo → ${(parsedNewPriceCents / 100).toFixed(2)}/mo
            </div>
            <div style={{ fontSize: 12, color: brand.textMuted }}>
              {stripeSubscriptionId
                ? 'Updates the active Stripe subscription for the next billing cycle with no proration, and records an audit entry.'
                : 'Updates the stored membership price and records an audit entry (no Stripe subscription linked yet).'}
            </div>
          </div>
        )}
        {priceErr && (
          <div style={{
            padding: '8px 10px',
            background: brand.dangerBg,
            borderRadius: 6,
            fontSize: 12,
            color: brand.danger,
            marginBottom: 12,
          }}>
            {priceErr}
          </div>
        )}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <OButton type="button" variant="secondary" size="sm" onClick={() => setPriceModalOpen(false)} disabled={priceSaving}>
            Cancel
          </OButton>
          <OButton type="submit" variant="gold" size="sm" disabled={priceSaving || !isPriceChanged}>
            {priceSaving ? 'Updating…' : 'Confirm Price Change'}
          </OButton>
        </div>
      </form>
    </ModalShell>
  ) : null;

  const cancelModal = cancelModalOpen ? (
    <ModalShell title="Cancel Membership" onClose={() => { if (!cancelling) setCancelModalOpen(false); }}>
      <form onSubmit={handleConfirmCancel}>
        {member.planType === 'otc' ? (
          <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 14, lineHeight: 1.5 }}>
            One-time session packs cancel immediately. Confirming will mark <strong style={{ color: brand.text }}>{member.name}</strong>&apos;s membership as cancelled right away. You can reactivate it later if credits remain.
          </div>
        ) : (
          <>
            <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 14, lineHeight: 1.5 }}>
              Select the effective cancellation date for <strong style={{ color: brand.text }}>{member.name}</strong>.
            </div>
            <div style={{ marginBottom: 12 }}>
              <label htmlFor="cancel-membership-date" style={modalLabelStyle}>Cancellation Date (Required)</label>
              <input
                id="cancel-membership-date"
                type="date"
                required
                min={todayIso}
                value={cancelDate}
                onChange={e => { setCancelDate(e.target.value); setCancelErr(null); }}
                style={modalInputStyle}
              />
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
              {hasFuturePeriodEnd && periodEndIso && (
                <button
                  type="button"
                  onClick={() => { setCancelDate(periodEndIso); setCancelErr(null); }}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 6,
                    border: `1px solid ${cancelDate === periodEndIso ? brand.gold : brand.border}`,
                    background: cancelDate === periodEndIso ? withAlpha(brand.gold, '14%') : brand.surfaceAlt,
                    color: brand.text,
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  End of billing period ({formatIsoDateLong(periodEndIso)})
                </button>
              )}
              <button
                type="button"
                onClick={() => { setCancelDate(todayIso); setCancelErr(null); }}
                style={{
                  padding: '5px 10px',
                  borderRadius: 6,
                  border: `1px solid ${cancelDate === todayIso ? brand.danger : brand.border}`,
                  background: cancelDate === todayIso ? brand.dangerBg : brand.surfaceAlt,
                  color: cancelDate === todayIso ? brand.danger : brand.text,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Today (immediate)
              </button>
            </div>
          </>
        )}
        {cancelDate && (
          <div style={{
            padding: '10px 12px',
            borderRadius: 8,
            background: cancelDate === todayIso ? brand.dangerBg : brand.surfaceAlt,
            border: `1px solid ${cancelDate === todayIso ? brand.danger : brand.border}`,
            marginBottom: 14,
            fontSize: 12,
            color: cancelDate === todayIso ? brand.danger : brand.text,
            lineHeight: 1.5,
          }}>
            {cancelDate === todayIso
              ? 'Choosing today will cancel the Stripe subscription immediately and mark the membership as cancelled right away.'
              : `The Stripe subscription will be scheduled to cancel on ${formatIsoDateLong(cancelDate)}. The member will keep access until then.`}
          </div>
        )}
        {cancelErr && (
          <div style={{
            padding: '8px 10px',
            background: brand.dangerBg,
            borderRadius: 6,
            fontSize: 12,
            color: brand.danger,
            marginBottom: 12,
          }}>
            {cancelErr}
          </div>
        )}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <OButton type="button" variant="secondary" size="sm" onClick={() => setCancelModalOpen(false)} disabled={cancelling}>
            Keep Membership
          </OButton>
          <button
            type="submit"
            disabled={cancelling || !cancelDate}
            style={{
              padding: '7px 14px',
              borderRadius: 7,
              border: `1px solid ${brand.danger}`,
              background: brand.danger,
              color: '#fff',
              fontSize: 12,
              fontWeight: 700,
              cursor: cancelling || !cancelDate ? 'not-allowed' : 'pointer',
              opacity: cancelling || !cancelDate ? 0.5 : 1,
            }}
          >
            {cancelling ? 'Cancelling…' : cancelDate === todayIso ? 'Cancel Immediately' : 'Confirm Cancellation'}
          </button>
        </div>
      </form>
    </ModalShell>
  ) : null;

  const effectiveSubscriptionStatus: MemberDetail['subscriptionStatus'] =
    cancelledNow || member.status === 'cancelled'
      ? 'cancelled'
      : subscriptionStatus;

  // ── No subscription yet — offer to activate (EFT) and/or cancel ──────────
  if (effectiveSubscriptionStatus === 'none' && !activateDone) {
    const discountLabel = promoValid
      ? promoValid.discountType === 'percent'
        ? `${promoValid.discountValue}% off first month`
        : `$${(promoValid.discountValue / 100).toFixed(2)} off first month`
      : null;

    const showActivateBilling = member.planType === 'eft' || member.status !== 'active';

    return (
      <div>
        <SectionHeader title="Subscription" />
        <OCard style={{ padding: 14 }}>
          {showActivateBilling ? (
            <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 12 }}>
              {isLinkingActiveEft
                ? 'This membership is active, but no recurring Stripe subscription is linked yet. Start and link recurring billing on Stripe — provided the family has saved a payment card in Clubhouse by Infinite Hitting (Me → Payment Method).'
                : 'No Stripe subscription linked yet. Activating will mark the membership active and automatically start recurring billing on Stripe — provided the family has saved a payment card in Clubhouse by Infinite Hitting (Me → Payment Method).'}
            </div>
          ) : (
            <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 12 }}>
              One-time session pack (no recurring Stripe subscription).
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <span style={{ fontSize: 12, color: brand.textMuted }}>Membership ends</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: endSummary.isExpired ? brand.danger : brand.text }}>
              {endSummary.label}
            </span>
          </div>

          {renewSuccess && (
            <div style={{
              padding: '8px 10px',
              background: brand.successBg,
              borderRadius: 6,
              fontSize: 12,
              color: brand.success,
              fontWeight: 600,
              marginBottom: 10,
            }}>
              {renewSuccess}
            </div>
          )}

          {canChangePrice && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <span style={{ fontSize: 12, color: brand.textMuted }}>
                Monthly amount: <strong style={{ color: brand.text }}>${member.mrr.toFixed(2)}/mo</strong>
              </span>
              <button
                type="button"
                onClick={openPriceModal}
                style={{
                  padding: '4px 10px',
                  borderRadius: 6,
                  border: `1px solid ${brand.border}`,
                  background: 'transparent',
                  color: brand.text,
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Change Price
              </button>
            </div>
          )}

          {priceSuccess && (
            <div style={{
              padding: '8px 10px',
              background: brand.successBg,
              borderRadius: 6,
              fontSize: 12,
              color: brand.success,
              fontWeight: 600,
              marginBottom: 10,
            }}>
              {priceSuccess}
            </div>
          )}

          {effectiveCancelDone && (
            <div style={{
              padding: '8px 10px',
              background: brand.surfaceAlt,
              borderRadius: 6,
              fontSize: 12,
              color: brand.success,
              fontWeight: 600,
              marginBottom: 10,
            }}>
              {effectiveCancelDone}
            </div>
          )}

          {cancelErr && (
            <div style={{
              padding: '8px 10px',
              background: brand.dangerBg,
              borderRadius: 6,
              fontSize: 12,
              color: brand.danger,
              marginBottom: 10,
            }}>
              {cancelErr}
            </div>
          )}

          {showActivateBilling && (
            <>
              {/* ── Promo code input ───────────────────────────────────────── */}
              <div style={{ marginBottom: 12 }}>
                <label htmlFor="member-promo-code" style={{
                  display: 'block',
                  fontSize: 12, color: brand.textMuted, fontWeight: 700,
                  letterSpacing: 1, textTransform: 'uppercase', marginBottom: 6,
                }}>
                  Promo Code <span style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0 }}>(optional)</span>
                </label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    id="member-promo-code"
                    type="text"
                    value={promoInput}
                    onChange={(e) => {
                      setPromoInput(e.target.value.toUpperCase());
                      setPromoValid(null);
                      setPromoErr(null);
                    }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleValidatePromo(); } }}
                    placeholder="e.g. SUMMER25"
                    maxLength={50}
                    style={{
                      flex: 1, padding: '6px 10px', borderRadius: 8,
                      border: `1px solid ${promoValid ? brand.success : promoErr ? brand.danger : brand.border}`,
                      background: brand.surface, color: brand.text,
                      fontSize: 13, fontFamily: 'monospace', outline: 'none',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => { void handleValidatePromo(); }}
                    disabled={promoValidating || !promoInput.trim()}
                    style={{
                      padding: '6px 12px', borderRadius: 8,
                      border: `1px solid ${brand.border}`,
                      background: brand.surface, color: brand.text,
                      fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap',
                      opacity: promoValidating || !promoInput.trim() ? 0.5 : 1,
                    }}
                  >
                    {promoValidating ? 'Checking…' : 'Apply'}
                  </button>
                </div>
                {promoValid && (
                  <div style={{
                    marginTop: 6, padding: '6px 10px', borderRadius: 8,
                    background: `${withAlpha(brand.success, '18')}`, border: `1px solid ${withAlpha(brand.success, '40')}`,
                    fontSize: 12, color: brand.success,
                  }}>
                    ✓ <strong>{promoValid.code}</strong> applied — {discountLabel}
                  </div>
                )}
                {promoErr && (
                  <div style={{ marginTop: 6, fontSize: 12, color: brand.danger }}>{promoErr}</div>
                )}
              </div>

              {activateErr && (
                <div style={{ fontSize: 12, color: brand.danger, marginBottom: 8 }}>{activateErr}</div>
              )}
              <OButton
                variant="gold"
                size="sm"
                icon={CreditCard}
                onClick={() => setConfirmAction('activate')}
                disabled={activating}
                style={{ width: '100%', justifyContent: 'center', marginBottom: 8 }}
              >
                {activating
                  ? (isLinkingActiveEft ? 'Linking Billing…' : 'Activating…')
                  : promoValid
                    ? (isLinkingActiveEft ? `Start Billing with ${promoValid.code}` : `Activate with ${promoValid.code}`)
                    : (isLinkingActiveEft ? 'Start & Link Recurring Billing' : 'Activate & Start Billing')}
              </OButton>
            </>
          )}

          {canRenew && (
            <OButton
              variant="secondary"
              size="sm"
              icon={Calendar}
              onClick={openRenewModal}
              style={{ width: '100%', justifyContent: 'center', marginBottom: !effectiveCancelDone ? 8 : 0 }}
            >
              Renew Membership
            </OButton>
          )}

          {!effectiveCancelDone && (
            <button
              type="button"
              onClick={openCancelModal}
              disabled={cancelling}
              style={{
                width: '100%',
                padding: '8px 0',
                borderRadius: 6,
                border: `1px solid ${brand.danger}`,
                background: 'transparent',
                color: brand.danger,
                fontSize: 12,
                fontWeight: 700,
                cursor: cancelling ? 'not-allowed' : 'pointer',
                opacity: cancelling ? 0.6 : 1,
                letterSpacing: 0.5,
              }}
            >
              {cancelling ? 'Cancelling…' : 'Cancel Membership'}
            </button>
          )}
        </OCard>
        {changePriceModal}
        {renewModal}
        {cancelModal}
        <ConfirmDialog
          open={confirmAction === 'activate'}
          onClose={() => { if (!activating) setConfirmAction(null); }}
          onConfirm={handleActivate}
          title={isLinkingActiveEft ? 'Start & link recurring Stripe billing?' : 'Activate membership & start billing?'}
          description={
            isLinkingActiveEft
              ? `Create and link a recurring Stripe subscription for this active membership${promoValid ? ` with promo code ${promoValid.code}` : ''}? The family's saved payment card will be billed automatically.`
              : `Activate this membership${promoValid ? ` with promo code ${promoValid.code}` : ''} and start automated Stripe billing? If the family has a saved payment card, Stripe will be set up automatically.`
          }
          confirmLabel={
            promoValid
              ? (isLinkingActiveEft ? `Start Billing with ${promoValid.code}` : `Activate with ${promoValid.code}`)
              : (isLinkingActiveEft ? 'Start & Link Recurring Billing' : 'Activate & Start Billing')
          }
          loading={activating}
        />
      </div>
    );
  }

  // ── Just activated ────────────────────────────────────────────────────────
  if (activateDone) {
    return (
      <div>
        <SectionHeader title="Subscription" />
        <OCard style={{ padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <Chip color="success">Active</Chip>
          </div>
          <div style={{ fontSize: 12, color: brand.textMuted }}>
            Subscription activated. Next billing: {formatNextBilling(activateDone.nextBilling)}.
          </div>
          <div style={{
            marginTop: 8, fontSize: 12, color: brand.textMuted,
            fontFamily: fonts.mono, wordBreak: 'break-all',
          }}>
            {activateDone.subId}
          </div>
        </OCard>
      </div>
    );
  }

  const statusColor = effectiveSubscriptionStatus === 'active' ? 'success'
    : effectiveSubscriptionStatus === 'payment_overdue' ? 'danger'
    : effectiveSubscriptionStatus === 'cancelled' ? 'warning'
    : 'default' as const;

  const statusLabel = effectiveSubscriptionStatus === 'payment_overdue' ? 'Payment Overdue'
    : effectiveSubscriptionStatus.charAt(0).toUpperCase() + effectiveSubscriptionStatus.slice(1);

  const canCancel = (
    effectiveSubscriptionStatus === 'active'
    || effectiveSubscriptionStatus === 'payment_overdue'
    || effectiveSubscriptionStatus === 'paused'
  ) && !effectiveCancelDone;

  const parsedNextBilling = nextBillingAt
    ? new Date(nextBillingAt.includes('T') ? nextBillingAt : nextBillingAt + 'T00:00:00Z')
    : null;
  const isFutureFirstCharge = !effectiveCancelDone
    && member.planType === 'eft'
    && parsedNextBilling != null
    && !isNaN(parsedNextBilling.getTime())
    && parsedNextBilling.getTime() > Date.now()
    && member.recentPayments.filter(p => p.status === 'paid').length === 0;

  return (
    <div>
      <SectionHeader title="Subscription" />
      <OCard style={{ padding: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
          <Chip color={statusColor as 'success' | 'warning' | 'danger' | 'default'}>{statusLabel}</Chip>
          {isFutureFirstCharge && (
            <Chip color="warning">First Charge Scheduled</Chip>
          )}
          {subscriptionStatus === 'payment_overdue' && (
            <AlertCircle size={14} color={brand.danger} />
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: brand.textMuted }}>Monthly amount</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: brand.text }}>
                {member.mrr > 0 ? `$${member.mrr.toFixed(2)}/mo` : '—'}
              </span>
              {canChangePrice && (
                <button
                  type="button"
                  onClick={openPriceModal}
                  style={{
                    padding: '3px 8px',
                    borderRadius: 5,
                    border: `1px solid ${brand.border}`,
                    background: 'transparent',
                    color: brand.goldDeep,
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Change Price
                </button>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: brand.textMuted }}>
              {isFutureFirstCharge ? 'First charge' : 'Next billing'}
            </span>
            <span style={{ fontSize: 12, fontWeight: 700, color: isFutureFirstCharge ? brand.gold : brand.text }}>
              {effectiveCancelDone ? '—' : formatNextBilling(nextBillingAt)}
            </span>
          </div>
          {isFutureFirstCharge && (
            <div style={{
              fontSize: 12, color: brand.goldDeep, background: 'rgba(241,229,173,0.08)',
              border: `1px solid ${brand.goldDeep}`,
              borderRadius: 6, padding: '6px 8px', lineHeight: 1.5,
            }}>
              Membership is active now — first full monthly invoice bills automatically on {formatNextBilling(nextBillingAt)}.
            </div>
          )}
          {!effectiveCancelDone && !isFutureFirstCharge && parsedNextBilling && !isNaN(parsedNextBilling.getTime()) && member.billingAnchorDay
            && parsedNextBilling.getUTCDate() !== member.billingAnchorDay && (
            <div style={{
              fontSize: 12, color: brand.textMuted, background: brand.surfaceAlt,
              borderRadius: 6, padding: '6px 8px', lineHeight: 1.5,
            }}>
              One-time override: this next charge only. Future payments resume on the{' '}
              {member.billingAnchorDay}
              {['th','st','nd','rd'][((member.billingAnchorDay % 100 - 20) % 10)] ?? ['th','st','nd','rd'][member.billingAnchorDay % 100] ?? 'th'} as usual.
            </div>
          )}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: brand.textMuted }}>Membership ends</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: endSummary.isExpired ? brand.danger : brand.text }}>
              {endSummary.label}
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: brand.textMuted }}>Stripe sub</span>
            <span style={{
              fontSize: 12,
              fontWeight: 600,
              color: brand.textMuted,
              fontFamily: 'monospace',
              maxWidth: 120,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}>
              {stripeSubscriptionId ?? '—'}
            </span>
          </div>
        </div>

        {cancelRequestedAt && subscriptionStatus !== 'cancelled' && (
          <div style={{
            padding: '10px 12px',
            background: 'rgba(255,193,7,0.08)',
            borderRadius: 6,
            border: '1px solid rgba(255,193,7,0.25)',
            marginBottom: 8,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
              <AlertCircle size={13} color="#FFC107" />
              <span style={{ fontSize: 12, fontWeight: 700, color: '#FFC107' }}>Cancellation Pending</span>
            </div>
            <div style={{ fontSize: 12, color: brand.textMuted, lineHeight: 1.5 }}>
              Requested {formatNextBilling(cancelRequestedAt ?? null)}
              {cancelEffectiveAt && (
                <span> · Access ends <strong style={{ color: brand.text }}>{formatNextBilling(cancelEffectiveAt ?? null)}</strong></span>
              )}
            </div>
          </div>
        )}

        {effectiveCancelDone && (
          <div style={{
            padding: '8px 10px',
            background: brand.surfaceAlt,
            borderRadius: 6,
            fontSize: 12,
            color: brand.success,
            fontWeight: 600,
            marginBottom: 8,
          }}>
            {effectiveCancelDone}
          </div>
        )}

        {cancelErr && (
          <div style={{
            padding: '8px 10px',
            background: brand.dangerBg,
            borderRadius: 6,
            fontSize: 12,
            color: brand.danger,
            marginBottom: 8,
          }}>
            {cancelErr}
          </div>
        )}

        {priceSuccess && (
          <div style={{
            padding: '8px 10px',
            background: brand.successBg,
            borderRadius: 6,
            fontSize: 12,
            color: brand.success,
            fontWeight: 600,
            marginBottom: 8,
          }}>
            {priceSuccess}
          </div>
        )}

        {renewSuccess && (
          <div style={{
            padding: '8px 10px',
            background: brand.successBg,
            borderRadius: 6,
            fontSize: 12,
            color: brand.success,
            fontWeight: 600,
            marginBottom: 8,
          }}>
            {renewSuccess}
          </div>
        )}

        {retryDone && (
          <div style={{
            padding: '8px 10px',
            background: brand.successBg,
            borderRadius: 6,
            fontSize: 12,
            color: brand.success,
            fontWeight: 600,
            marginBottom: 8,
          }}>
            {retryDone}
          </div>
        )}

        {retryErr && (
          <div style={{
            padding: '8px 10px',
            background: brand.dangerBg,
            borderRadius: 6,
            fontSize: 12,
            color: brand.danger,
            marginBottom: 8,
          }}>
            {retryErr}
          </div>
        )}

        {reinstateDone && (
          <div style={{
            padding: '8px 10px',
            background: brand.successBg,
            borderRadius: 6,
            fontSize: 12,
            color: brand.success,
            fontWeight: 600,
            marginBottom: 8,
          }}>
            {reinstateDone}
          </div>
        )}

        {reinstateErr && (
          <div style={{
            padding: '8px 10px',
            background: brand.dangerBg,
            borderRadius: 6,
            fontSize: 12,
            color: brand.danger,
            marginBottom: 8,
          }}>
            {reinstateErr}
          </div>
        )}

        {subscriptionStatus === 'payment_overdue' && (
          <button
            type="button"
            onClick={() => setConfirmAction('retry')}
            disabled={retryingPayment}
            style={{
              width: '100%',
              padding: '8px 0',
              borderRadius: 6,
              border: `1px solid ${brand.gold}`,
              background: brand.gold,
              color: brand.dark,
              fontSize: 12,
              fontWeight: 700,
              cursor: retryingPayment ? 'not-allowed' : 'pointer',
              opacity: retryingPayment ? 0.6 : 1,
              letterSpacing: 0.5,
              marginBottom: canCancel ? 8 : 0,
            }}
          >
            {retryingPayment ? 'Retrying Payment…' : 'Retry Payment'}
          </button>
        )}

        {effectiveSubscriptionStatus === 'cancelled' && (
          <button
            type="button"
            onClick={() => setConfirmAction('reinstate')}
            disabled={reinstating}
            style={{
              width: '100%',
              padding: '8px 0',
              borderRadius: 6,
              border: `1px solid ${brand.gold}`,
              background: brand.gold,
              color: brand.dark,
              fontSize: 12,
              fontWeight: 700,
              cursor: reinstating ? 'not-allowed' : 'pointer',
              opacity: reinstating ? 0.6 : 1,
              letterSpacing: 0.5,
            }}
          >
            {reinstating ? 'Reinstating…' : 'Reinstate Membership'}
          </button>
        )}

        {canRenew && (
          <OButton
            variant="secondary"
            size="sm"
            icon={Calendar}
            onClick={openRenewModal}
            style={{ width: '100%', justifyContent: 'center', marginBottom: canCancel ? 8 : 0 }}
          >
            Renew Membership
          </OButton>
        )}

        {canCancel && (
          <button
            type="button"
            onClick={openCancelModal}
            disabled={cancelling}
            style={{
              width: '100%',
              padding: '8px 0',
              borderRadius: 6,
              border: `1px solid ${brand.danger}`,
              background: 'transparent',
              color: brand.danger,
              fontSize: 12,
              fontWeight: 700,
              cursor: cancelling ? 'not-allowed' : 'pointer',
              opacity: cancelling ? 0.6 : 1,
              letterSpacing: 0.5,
            }}
          >
            {cancelling ? 'Cancelling…' : 'Cancel Membership'}
          </button>
        )}
      </OCard>
      {changePriceModal}
      {renewModal}
      {cancelModal}
      <ConfirmDialog
        open={confirmAction === 'retry'}
        onClose={() => { if (!retryingPayment) setConfirmAction(null); }}
        onConfirm={handleRetryPayment}
        title="Retry overdue invoice payment?"
        description={`Retry the overdue invoice payment for ${member.name} now?`}
        confirmLabel="Retry Payment"
        loading={retryingPayment}
      />
      <ConfirmDialog
        open={confirmAction === 'reinstate'}
        onClose={() => { if (!reinstating) setConfirmAction(null); }}
        onConfirm={handleReinstate}
        title="Reactivate cancelled membership?"
        description={`Reactivate this cancelled membership for ${member.name}? Booking eligibility will be restored immediately${member.planType === 'eft' ? ' and recurring billing will resume if Stripe is connected' : ''}.`}
        confirmLabel="Reactivate Membership"
        loading={reinstating}
      />
    </div>
  );
}

function ReviewReferralSection({ member }: { member: MemberDetail }) {
  const [reviewAsked, setReviewAsked]     = useState(member.reviewAsked);
  const [reviewLeft, setReviewLeft]       = useState(member.reviewLeft);
  const [referralAsked, setReferralAsked] = useState(member.referralAsked);
  const [referralGiven, setReferralGiven] = useState(member.referralGiven);
  const [savingKey, setSavingKey]         = useState<string | null>(null);
  const [errorMsg, setErrorMsg]           = useState<string | null>(null);

  async function toggle(type: 'review' | 'referral', field: 'asked' | 'left' | 'given', value: boolean) {
    const key = `${type}:${field}`;
    if (savingKey !== null) return;
    const setFn = type === 'review'
      ? (field === 'asked' ? setReviewAsked : setReviewLeft)
      : (field === 'asked' ? setReferralAsked : setReferralGiven);
    const previousValue = !value;
    setSavingKey(key);
    setErrorMsg(null);
    setFn(value);
    try {
      const res = await fetch('/api/owner/engagement-tracking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kidId: member.kidId, type, field, value }),
      });
      const data = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setFn(previousValue);
        setErrorMsg(data.error ?? `Unable to update tracking (${res.status}).`);
      }
    } catch (err) {
      setFn(previousValue);
      setErrorMsg(err instanceof Error ? err.message : 'Network error updating tracking.');
    } finally {
      setSavingKey(null);
    }
  }

  const rows: Array<{ label: string; note: string; checked: boolean; type: 'review' | 'referral'; field: 'asked' | 'left' | 'given' }> = [
    { label: 'Google review asked',   note: 'Requested a review after a session',         checked: reviewAsked,   type: 'review',   field: 'asked'  },
    { label: 'Google review left',    note: 'Member left a Google review',                 checked: reviewLeft,    type: 'review',   field: 'left'   },
    { label: 'Referral asked',        note: 'Asked member to refer friends/family',        checked: referralAsked, type: 'referral', field: 'asked'  },
    { label: 'Referral given',        note: 'Member referred someone who signed up',       checked: referralGiven, type: 'referral', field: 'given'  },
  ];

  return (
    <div style={{ marginTop: 20 }}>
      <SectionHeader title="Reviews & Referrals" />
      <OCard style={{ padding: 0 }}>
        {errorMsg && (
          <div role="alert" style={{ padding: '8px 14px', background: brand.dangerBg, color: brand.danger, fontSize: 12, borderBottom: `1px solid ${brand.border}` }}>
            {errorMsg}
          </div>
        )}
        {rows.map((row, i) => {
          const isSaving = savingKey !== null;
          return (
            <button
              key={row.field + row.type}
              type="button"
              role="checkbox"
              aria-checked={row.checked}
              disabled={isSaving}
              onClick={() => void toggle(row.type, row.field, !row.checked)}
              style={{
                width: '100%', display: 'flex', alignItems: 'flex-start', gap: 10,
                padding: '11px 16px', background: row.checked ? `${withAlpha(brand.success, '09')}` : 'transparent',
                cursor: isSaving ? 'not-allowed' : 'pointer', opacity: isSaving ? 0.6 : 1,
                textAlign: 'left', border: 'none',
                borderBottom: i < rows.length - 1 ? `1px solid ${brand.border}` : 'none',
              }}
            >
              {row.checked
                ? <CheckSquare size={15} color={brand.success} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
                : <Square size={15} color={brand.textMuted} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />
              }
              <div>
                <div style={{ fontSize: 12, fontWeight: 700, color: row.checked ? brand.textMuted : brand.text, textDecoration: row.checked ? 'line-through' : 'none' }}>
                  {row.label}
                </div>
                <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 1 }}>{row.note}</div>
              </div>
            </button>
          );
        })}
      </OCard>
    </div>
  );
}

function PauseMembershipButton({ membershipId, onPaused }: { membershipId: string; onPaused: () => void }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [startDate, setStartDate] = useState(() => toLocalIsoDate());
  const [pauseMonthsInput, setPauseMonthsInput] = useState('1');
  const [reason, setReason] = useState('');
  const [explanation, setExplanation] = useState('');
  const pauseReason = reason === 'other'
    ? (explanation.trim() ? `Other: ${explanation.trim()}` : '')
    : reason;

  const parsedMonths = /^\d+$/.test(pauseMonthsInput.trim()) ? Number(pauseMonthsInput.trim()) : NaN;
  const pauseCalc = calculatePauseSchedule(startDate, parsedMonths);
  const isScheduled = !!pauseCalc && pauseCalc.pauseStartDate > toLocalIsoDate();

  async function submit() {
    if (saving || !pauseCalc || !pauseReason) return;
    setSaving(true);
    setSaveErr(null);
    try {
      const res = await fetch('/api/owner/memberships/pause', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          membershipId,
          pauseStartDate: pauseCalc.pauseStartDate,
          pauseMonths: pauseCalc.pauseMonths,
          expectedResumeDate: pauseCalc.expectedResumeDate,
          reason: pauseReason,
        }),
      });
      const data = await res.json() as { ok?: boolean; error?: string };
      if (data.ok) { setOpen(false); onPaused(); }
      else setSaveErr(data.error ?? 'Failed to pause membership');
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : 'Failed to pause membership');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <OButton variant="secondary" size="sm" onClick={() => {
        setReason('');
        setExplanation('');
        setSaveErr(null);
        setOpen(true);
      }}>Pause Membership</OButton>
      <OOverlay open={!!open} zIndex={600}
          onClick={e => { if (e.target === e.currentTarget) setOpen(false); }}
        >{open ? (<>
          <div style={{ background: brand.surface, border: `1px solid ${brand.border}`, borderRadius: 14, padding: 24, width: '100%', maxWidth: 420 }}>
            <div style={{ fontSize: 15, fontWeight: 800, fontFamily: fonts.display, marginBottom: 16, color: brand.text }}>Pause Membership</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 18 }}>
              <div>
                <label htmlFor="pause-start-date" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, marginBottom: 4 }}>PAUSE START DATE</label>
                <input id="pause-start-date" type="date" value={startDate} onChange={e => setStartDate(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, color: brand.text, fontSize: 13 }} />
              </div>
              <div>
                <label htmlFor="pause-months" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, marginBottom: 4 }}>NUMBER OF MONTHS TO PAUSE</label>
                <input
                  id="pause-months"
                  type="number"
                  min="1"
                  max="12"
                  step="1"
                  value={pauseMonthsInput}
                  onChange={e => setPauseMonthsInput(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, color: brand.text, fontSize: 13 }}
                />
              </div>
              {pauseCalc ? (
                <div style={{
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: brand.surfaceAlt,
                  border: `1px solid ${brand.border}`,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span style={{ color: brand.textMuted }}>Pause duration</span>
                    <strong style={{ color: brand.text }}>
                      {pauseCalc.pauseMonths} {pauseCalc.pauseMonths === 1 ? 'month' : 'months'} ({pauseCalc.durationDays} days)
                    </strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span style={{ color: brand.textMuted }}>Resumption date</span>
                    <strong style={{ color: brand.goldDeep }}>{formatIsoDateLong(pauseCalc.expectedResumeDate)}</strong>
                  </div>
                  {isScheduled && (
                    <div style={{ fontSize: 12, color: brand.textMuted }}>
                      Scheduled: the membership stays active until {formatIsoDateLong(pauseCalc.pauseStartDate)}, then pauses automatically.
                    </div>
                  )}
                </div>
              ) : (
                <div style={{ fontSize: 12, color: brand.danger }}>
                  Enter a valid start date and between 1 and 12 months.
                </div>
              )}
              <div>
                <label htmlFor="pause-reason" style={modalLabelStyle}>Reason (required)</label>
                <select id="pause-reason" required value={reason} onChange={e => {
                  setReason(e.target.value);
                  setExplanation('');
                }}
                  style={{ width: '100%', padding: '8px 10px', background: brand.surfaceAlt, border: `1px solid ${brand.border}`, borderRadius: 8, color: brand.text, fontSize: 13 }}>
                  <option value="" disabled>Select a reason…</option>
                  <option value="travel">Travel / Out of town</option>
                  <option value="injury">Injury / Medical</option>
                  <option value="school">School / Exams</option>
                  <option value="financial">Financial hardship</option>
                  <option value="other">Other</option>
                </select>
              </div>
              {reason === 'other' && (
                <div>
                  <label htmlFor="pause-explanation" style={modalLabelStyle}>Explanation (required)</label>
                  <input id="pause-explanation" type="text" required value={explanation}
                    onChange={e => setExplanation(e.target.value)}
                    aria-describedby={!pauseReason ? 'pause-explanation-help' : undefined}
                    style={{ ...modalInputStyle, background: brand.surfaceAlt }} />
                  {!pauseReason && (
                    <div id="pause-explanation-help" style={{ fontSize: 12, color: brand.textMuted, marginTop: 6 }}>
                      Explain why the membership is being paused.
                    </div>
                  )}
                </div>
              )}
            </div>
            {saveErr && <div style={{ fontSize: 12, color: brand.danger, marginBottom: 8 }}>{saveErr}</div>}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <OButton variant="ghost" size="sm" onClick={() => setOpen(false)}>Cancel</OButton>
              <OButton variant="secondary" size="sm" disabled={saving || !pauseCalc || !pauseReason} onClick={() => void submit()}>
                {saving ? 'Saving…' : isScheduled ? 'Schedule Pause' : 'Pause Membership'}
              </OButton>
            </div>
          </div>
        </>) : null}</OOverlay>
    </>
  );
}

function ReEvalSection({
  member,
  onMeasurementAdded,
}: {
  member: MemberDetail;
  onMeasurementAdded?: (measurement: MemberDetail['measurements'][number]) => void;
}) {
  const router = useRouter();
  const measurements = member.measurements ?? [];
  const measurementCount = member.measurementCount ?? measurements.length;
  const { daysSinceLastMeasurement } = member;

  const [modalOpen, setModalOpen] = useState(false);
  const [recordedOn, setRecordedOn] = useState(() => toLocalIsoDate());
  const [averageEv, setAverageEv] = useState('');
  const [peakEv, setPeakEv] = useState('');
  const [unit, setUnit] = useState<'mph' | 'km/h'>('mph');
  const [source] = useState<'manual'>('manual');
  const [maxDistanceFt, setMaxDistanceFt] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bestPeakEv = measurements.reduce<number | null>((best, m) => {
    if (m.peakEv == null) return best;
    const mph = m.unit === 'km/h' ? Math.round((m.peakEv / 1.60934) * 10) / 10 : m.peakEv;
    return best == null || mph > best ? mph : best;
  }, null);
  const bestDistanceFt = measurements.reduce<number | null>((best, m) => {
    if (m.avgDistanceFt == null) return best;
    return best == null || m.avgDistanceFt > best ? m.avgDistanceFt : best;
  }, null);
  // chronological for sparkline
  const evTrend = [...measurements].reverse().map(m => m.averageEv ?? 0).filter(v => v > 0);

  const openModal = () => {
    setRecordedOn(toLocalIsoDate());
    setAverageEv('');
    setPeakEv('');
    setUnit('mph');
    setMaxDistanceFt('');
    setNotes('');
    setError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/owner/players/${encodeURIComponent(member.kidId)}/reeval`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recorded_on: recordedOn,
          average_ev: Number(averageEv),
          peak_ev: Number(peakEv),
          unit,
          source,
          max_distance_ft: maxDistanceFt.trim() ? Number(maxDistanceFt) : null,
          notes: notes.trim() || null,
        }),
      });
      const data = await res.json() as {
        ok?: boolean;
        measurement?: MemberDetail['measurements'][number];
        error?: string;
      };
      if (!res.ok || !data.ok || !data.measurement) {
        setError(data.error ?? `Error ${res.status}`);
      } else {
        onMeasurementAdded?.(data.measurement);
        setModalOpen(false);
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save re-evaluation.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ marginTop: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <SectionHeader
          title="Re-Evaluations"
          subtitle={measurementCount > 0 ? `${measurementCount} session${measurementCount !== 1 ? 's' : ''}` : undefined}
        />
        <OButton variant="secondary" size="sm" onClick={openModal}>
          Log Re-Eval
        </OButton>
      </div>

      {modalOpen && (
        <ModalShell title={`Log Re-Evaluation for ${member.name}`} onClose={() => { if (!saving) setModalOpen(false); }}>
          <form onSubmit={handleSave}>
            <div style={{ marginBottom: 14 }}>
              <label htmlFor="reeval-date" style={modalLabelStyle}>Date</label>
              <input
                id="reeval-date"
                type="date"
                required
                max={toLocalIsoDate()}
                value={recordedOn}
                onChange={e => setRecordedOn(e.target.value)}
                style={modalInputStyle}
              />
            </div>
            <div className="member-modal-grid-2">
              <div>
                <label htmlFor="reeval-avg-ev" style={modalLabelStyle}>Avg Exit Velo ({unit})</label>
                <input
                  id="reeval-avg-ev"
                  type="number"
                  step="0.1"
                  min="1"
                  max={unit === 'km/h' ? '320' : '200'}
                  required
                  placeholder={unit === 'km/h' ? 'e.g. 110.2' : 'e.g. 68.5'}
                  value={averageEv}
                  onChange={e => setAverageEv(e.target.value)}
                  style={modalInputStyle}
                />
              </div>
              <div>
                <label htmlFor="reeval-peak-ev" style={modalLabelStyle}>Peak Exit Velo ({unit})</label>
                <input
                  id="reeval-peak-ev"
                  type="number"
                  step="0.1"
                  min="1"
                  max={unit === 'km/h' ? '320' : '200'}
                  required
                  placeholder={unit === 'km/h' ? 'e.g. 122.6' : 'e.g. 76.2'}
                  value={peakEv}
                  onChange={e => setPeakEv(e.target.value)}
                  style={modalInputStyle}
                />
              </div>
            </div>
            <div className="member-modal-grid-2">
              <div>
                <label htmlFor="reeval-unit" style={modalLabelStyle}>Unit</label>
                <select
                  id="reeval-unit"
                  value={unit}
                  onChange={e => setUnit(e.target.value === 'km/h' ? 'km/h' : 'mph')}
                  style={{ ...modalInputStyle, appearance: 'auto' }}
                >
                  <option value="mph">mph</option>
                  <option value="km/h">km/h</option>
                </select>
              </div>
              <div>
                <label htmlFor="reeval-source" style={modalLabelStyle}>Source</label>
                <input
                  id="reeval-source"
                  type="text"
                  readOnly
                  value="Manual"
                  style={{ ...modalInputStyle, background: brand.surfaceAlt, color: brand.textMuted }}
                />
              </div>
            </div>
            <div style={{ marginBottom: 14 }}>
              <label htmlFor="reeval-distance" style={modalLabelStyle}>Best Distance (ft, optional)</label>
              <input
                id="reeval-distance"
                type="number"
                step="1"
                min="0"
                max="1000"
                placeholder="e.g. 245"
                value={maxDistanceFt}
                onChange={e => setMaxDistanceFt(e.target.value)}
                style={modalInputStyle}
              />
            </div>
            <div style={{ marginBottom: 16 }}>
              <label htmlFor="reeval-notes" style={modalLabelStyle}>Notes (optional)</label>
              <textarea
                id="reeval-notes"
                rows={3}
                maxLength={500}
                placeholder="Session observations or focus areas..."
                value={notes}
                onChange={e => setNotes(e.target.value)}
                style={{ ...modalInputStyle, resize: 'vertical', fontFamily: fonts.body }}
              />
            </div>
            {error && (
              <div role="alert" style={{ padding: '8px 10px', background: brand.dangerBg, borderRadius: 6, fontSize: 12, color: brand.danger, marginBottom: 12 }}>
                {error}
              </div>
            )}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <OButton type="button" variant="secondary" size="sm" onClick={() => setModalOpen(false)} disabled={saving}>Cancel</OButton>
              <OButton type="submit" variant="gold" size="sm" disabled={saving}>{saving ? 'Saving…' : 'Save Re-Eval'}</OButton>
            </div>
          </form>
        </ModalShell>
      )}

      {measurementCount === 0 ? (
        <OCard style={{ textAlign: 'center', padding: 24 }}>
          <div style={{ fontSize: 13, color: brand.textMuted }}>No re-evaluations recorded yet.</div>
        </OCard>
      ) : (
        <>
          {/* KPI strip */}
          <div className="member-detail-reeval-grid">
            {[
              { label: 'Total Sessions', value: String(measurementCount) },
              { label: 'Days Since Last', value: daysSinceLastMeasurement != null ? String(daysSinceLastMeasurement) : '—' },
              { label: 'Best Peak EV', value: bestPeakEv != null ? `${bestPeakEv} mph` : '—' },
              { label: 'Best Distance', value: bestDistanceFt != null ? `${bestDistanceFt} ft` : '—' },
            ].map(({ label, value }) => (
              <OCard key={label} style={{ padding: '10px 14px', textAlign: 'center' }}>
                <div style={{ fontSize: 12, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 700, marginBottom: 4 }}>{label}</div>
                <div style={{ fontSize: 18, fontWeight: 700, fontFamily: fonts.display, color: brand.gold }}>{value}</div>
              </OCard>
            ))}
          </div>

          {/* Sparkline */}
          {evTrend.length >= 2 && (
            <OCard style={{ padding: '12px 16px', marginBottom: 14 }}>
              <div style={{ fontSize: 12, color: brand.textMuted, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 700, marginBottom: 8 }}>Avg EV Trend (mph)</div>
              <MiniLineChart data={evTrend} color={brand.goldDeep} height={52} />
            </OCard>
          )}

          {/* History table */}
          <OTable
            columns={[
              { key: 'date', label: 'Date' },
              { key: 'avgEv', label: 'Avg EV' },
              { key: 'peakEv', label: 'Peak EV' },
              { key: 'distanceFt', label: 'Distance' },
              { key: 'source', label: 'Source' },
            ]}
            rows={measurements.map(m => {
              const safeDate = m.recordedOn.includes('T') ? m.recordedOn : `${m.recordedOn}T12:00:00Z`;
              return {
                id: m.id,
                date: new Date(safeDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
                avgEv: m.averageEv != null ? `${m.averageEv} ${m.unit}` : '—',
                peakEv: m.peakEv != null ? `${m.peakEv} ${m.unit}` : '—',
                distanceFt: m.avgDistanceFt != null ? `${m.avgDistanceFt} ft` : '—',
                source: m.source === 'hittrax' ? 'HitTrax' : 'Manual',
              };
            })}
          />
        </>
      )}
    </div>
  );
}

function ExitInterviewSection({ member }: { member: MemberDetail }) {
  const [exitReq, setExitReq] = useState(member.exitInterviewRequested);
  const [waiver, setWaiver] = useState(member.waiverAuthorized);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function toggle(field: 'exit_interview_requested' | 'waiver_authorized', value: boolean) {
    if (saving) return;
    const setFn = field === 'exit_interview_requested' ? setExitReq : setWaiver;
    const previousValue = !value;
    setSaving(true);
    setErrorMsg(null);
    setFn(value);
    try {
      const res = await fetch('/api/owner/members/exit-interview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ membershipId: member.id, field, value }),
      });
      const data = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setFn(previousValue);
        setErrorMsg(data.error ?? `Unable to save change (${res.status}).`);
      }
    } catch (err) {
      setFn(previousValue);
      setErrorMsg(err instanceof Error ? err.message : 'Network error saving change.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <SectionHeader title="Exit Interview & Waiver" />
      <OCard style={{ padding: 14 }}>
        <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 12, lineHeight: 1.6 }}>
          Per policy, members must give {30}-day notice. After an in-person exit interview, staff may authorize a fee waiver.
        </div>
        {errorMsg && (
          <div role="alert" style={{ padding: '8px 10px', background: brand.dangerBg, borderRadius: 6, fontSize: 12, color: brand.danger, marginBottom: 10 }}>
            {errorMsg}
          </div>
        )}
        {[
          { label: 'Exit interview requested', checked: exitReq, field: 'exit_interview_requested' as const },
          { label: 'Waiver authorized by staff', checked: waiver, field: 'waiver_authorized' as const },
        ].map(row => {
          const inputId = `exit-interview-${row.field}`;
          return (
            <div key={row.field} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <label htmlFor={inputId} style={{ fontSize: 12, color: brand.text, cursor: saving ? 'not-allowed' : 'pointer' }}>{row.label}</label>
              <label htmlFor={inputId} style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.6 : 1 }}>
                <input
                  id={inputId}
                  type="checkbox"
                  checked={row.checked}
                  disabled={saving}
                  onChange={e => void toggle(row.field, e.target.checked)}
                  style={{ width: 15, height: 15, accentColor: brand.goldDeep, cursor: 'pointer' }}
                />
                <span style={{ fontSize: 12, color: row.checked ? brand.success : brand.textMuted, fontWeight: 700 }}>
                  {row.checked ? 'Yes' : 'No'}
                </span>
              </label>
            </div>
          );
        })}
      </OCard>
    </div>
  );
}

const COMPETITION_LEVELS = ['Rec', 'Travel', 'Both'] as const;
type CompetitionLevel = typeof COMPETITION_LEVELS[number];

function AthleteProfileSection({
  kidId,
  initialCompetitionLevel,
  ageGroup,
  birthday,
  sportType,
}: {
  kidId: string;
  initialCompetitionLevel: string | null;
  ageGroup: string;
  birthday: string | null;
  sportType: string | null;
}) {
  const [level, setLevel] = useState<CompetitionLevel | null>(initialCompetitionLevel as CompetitionLevel | null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleChange(value: string) {
    if (saving) return;
    const previous = level;
    const next = value ? (value as CompetitionLevel) : null;
    setLevel(next);
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/owner/members/competition-level', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kidId, level: next }),
      });
      const data = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setLevel(previous);
        setErrorMsg(data.error ?? `Unable to update competition level (${res.status}).`);
      }
    } catch (err) {
      setLevel(previous);
      setErrorMsg(err instanceof Error ? err.message : 'Network error updating competition level.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <SectionHeader title="Athlete Profile" />
      <OCard style={{ padding: 14 }}>
        {errorMsg && (
          <div role="alert" style={{ padding: '8px 10px', background: brand.dangerBg, borderRadius: 6, fontSize: 12, color: brand.danger, marginBottom: 10 }}>
            {errorMsg}
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: brand.textMuted }}>Age group</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: brand.text }}>{ageGroup}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: brand.textMuted }}>Birthday</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: brand.text }}>{formatAthleteBirthday(birthday)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: brand.textMuted }}>Sport</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: brand.text }}>{formatAthleteSport(sportType)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <label htmlFor="athlete-competition-level" style={{ fontSize: 12, color: brand.textMuted }}>Rec / Travel</label>
            <select
              id="athlete-competition-level"
              value={level ?? ''}
              onChange={e => void handleChange(e.target.value)}
              disabled={saving}
              style={{
                padding: '4px 8px', borderRadius: 5, fontSize: 12, fontWeight: 700,
                border: `1px solid ${brand.border}`, background: brand.surface,
                color: level ? brand.text : brand.textMuted, cursor: 'pointer',
                opacity: saving ? 0.6 : 1,
              }}
            >
              <option value="">— Not set</option>
              {COMPETITION_LEVELS.map(l => <option key={l} value={l}>{l}</option>)}
            </select>
          </div>
        </div>
      </OCard>
    </div>
  );
}

const DEFAULT_TIMELINE_LIMIT = 6;

export function MemberDetailContent({ member: initialMember, waiverStatus, waiverSignedAt }: Props) {
  const [m, setM] = useState(initialMember);
  const [activeModal, setActiveModal] = useState<'message' | 'edit' | 'book' | null>(null);
  const [msgTab, setMsgTab] = useState<'Email' | 'SMS'>('Email');
  const [timelineFilter, setTimelineFilter] = useState<'all' | 'booking' | 'payment' | 'membership' | 'crm'>('all');
  const [timelineLimit, setTimelineLimit] = useState(DEFAULT_TIMELINE_LIMIT);
  const [cardDialogOpen, setCardDialogOpen] = useState(false);
  const [cardSaved, setCardSaved] = useState(false);
  const cardSaving = useRef(false);
  const closeCardDialog = () => { if (!cardSaving.current) setCardDialogOpen(false); };

  useEffect(() => {
    setM(initialMember);
    setTimelineLimit(DEFAULT_TIMELINE_LIMIT);
  }, [initialMember]);

  const demo = isDemo(m) ? m : null;
  const adminEvents = isDemo(m) ? [] : (m.adminEvents ?? []);
  const pause = isDemo(m) ? null : currentPause(m, adminEvents, m.pauseHistoryUnavailable);
  const pauseEvents = new Map(adminEvents
    .filter(event => event.eventType === 'pause')
    .map(event => [event.id, { ...pauseHistory(event), by: event.createdBy }]));
  const mo = demo ? demo.memberForMonths : monthsAgo(m.joinedDate);

  const router = useRouter();
  const rawMemberStatus = m.status as string;
  const statusChipColor = rawMemberStatus === 'active' ? 'success'
    : (rawMemberStatus === 'paused' || rawMemberStatus === 'pending_enrollment') ? 'warning'
    : rawMemberStatus === 'payment_overdue' ? 'danger'
    : 'danger';

  const [resendingEnrollLink, setResendingEnrollLink] = useState(false);
  const [enrollLinkNotice, setEnrollLinkNotice] = useState<string | null>(null);
  const handleResendEnrollLink = async () => {
    if (resendingEnrollLink) return;
    setResendingEnrollLink(true);
    setEnrollLinkNotice(null);
    const idemKey = crypto.randomUUID();
    try {
      const res = await fetch('/api/owner/enroll/resend-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idemKey },
        body: JSON.stringify({ membership_id: m.id, idempotencyKey: idemKey }),
      });
      const data = await res.json() as { ok?: boolean; emailSent?: boolean; parentEmail?: string; error?: string };
      if (!res.ok || !data.ok) {
        setEnrollLinkNotice(data.error ?? `Failed to resend link (${res.status})`);
      } else {
        setEnrollLinkNotice(
          data.emailSent
            ? `Enrollment link resent to ${data.parentEmail ?? m.parentEmail}.`
            : 'Email delivery is not configured — use Complete Enrollment to finish payment.',
        );
      }
    } catch (err) {
      setEnrollLinkNotice(err instanceof Error ? err.message : 'Network error');
    } finally {
      setResendingEnrollLink(false);
    }
  };

  return (
    <div>
      <PageHeader
        breadcrumb={`Members → ${m.name}`}
        title={m.name}
        subtitle={`${m.age} · ${m.program} · Member for ${mo} months · ${m.bookingCount} total sessions · LTV $${m.lifetime.toLocaleString()}`}
        actions={
          <>
            {rawMemberStatus === 'pending_enrollment' && (
              <OButton variant="gold" onClick={() => router.push(`/owner/enroll?resume=${encodeURIComponent(m.id)}`)}>
                Complete Enrollment
              </OButton>
            )}
            <OButton variant="secondary" icon={MessageCircle} onClick={() => setActiveModal('message')}>Message</OButton>
            <OButton variant="secondary" icon={Edit2} onClick={() => setActiveModal('edit')}>Edit</OButton>
            <span title={rawMemberStatus === 'paused' ? 'Membership is paused — resume before booking sessions.' : undefined}>
              <OButton
                variant="gold"
                icon={Calendar}
                disabled={rawMemberStatus === 'paused'}
                onClick={() => setActiveModal('book')}
              >
                Book Session
              </OButton>
            </span>
          </>
        }
      />

      {rawMemberStatus === 'pending_enrollment' && (
        <div style={{
          margin: '16px 24px 0',
          padding: '14px 18px',
          borderRadius: 10,
          background: withAlpha(brand.warning, '14'),
          border: `1px solid ${withAlpha(brand.warning, '55')}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}>
          <div style={{ fontSize: 13, color: brand.text }}>
            <strong style={{ color: brand.warning }}>Pending Enrollment:</strong> Agreement is signed, but payment has not been completed. Excluded from MRR and At Risk counts until payment finishes.
            {enrollLinkNotice && (
              <div style={{ marginTop: 4, fontSize: 12, color: brand.textMuted }}>{enrollLinkNotice}</div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <OButton
              variant="gold"
              onClick={() => router.push(`/owner/enroll?resume=${encodeURIComponent(m.id)}`)}
            >
              Complete Enrollment
            </OButton>
            <OButton
              variant="secondary"
              disabled={resendingEnrollLink || !m.parentEmail}
              onClick={() => void handleResendEnrollLink()}
            >
              {resendingEnrollLink ? 'Sending…' : 'Resend Link'}
            </OButton>
          </div>
        </div>
      )}

      {activeModal === 'message' && (
        <MessageModal
          member={m}
          onClose={() => setActiveModal(null)}
          onMessageSent={record => {
            if (!isDemo(m)) {
              setM(prev => {
                if (isDemo(prev)) return prev;
                return {
                  ...prev,
                  messageHistory: [record, ...(prev.messageHistory ?? [])],
                };
              });
            }
          }}
        />
      )}
      {activeModal === 'edit' && (
        <EditMemberModal
          member={m}
          onClose={() => setActiveModal(null)}
          onSaved={updates => {
            setM(prev => ({
              ...prev,
              name: [updates.kidFirstName, updates.kidLastName].filter(Boolean).join(' '),
              parent: [updates.parentFirstName, updates.parentLastName].filter(Boolean).join(' '),
              parentFirstName: updates.parentFirstName,
              parentLastName: updates.parentLastName,
              parentEmail: updates.parentEmail,
              parentPhone: updates.parentPhone ?? '',
              program: updates.program,
              age: updates.ageGroup ?? '—',
              ...(!isDemo(prev)
                ? {
                    kidFirstName: updates.kidFirstName,
                    kidLastName: updates.kidLastName,
                    birthday: updates.birthday,
                    sportType: updates.sportType,
                  }
                : {}),
            }));
            setActiveModal(null);
            if (!isDemo(m)) router.refresh();
          }}
        />
      )}
      {activeModal === 'book' && (
        <BookSessionModal member={m} onClose={() => setActiveModal(null)} />
      )}
      {cardDialogOpen && !isDemo(m) && (
        <ModalShell title={m.cardLast4 ? 'Update card' : 'Add card'} onClose={closeCardDialog}>
          <MemberCardForm
            membershipId={m.id}
            hasCard={Boolean(m.cardLast4)}
            onBusy={(busy) => { cardSaving.current = busy; }}
            onClose={closeCardDialog}
            onSaved={() => { setCardDialogOpen(false); setCardSaved(true); router.refresh(); }}
          />
        </ModalShell>
      )}

      <div className="member-detail-layout">
        {/* ── Left column ── */}
        <div>
          {/* KPI row */}
          {(() => {
            const liveDetail = !demo ? (m as MemberDetail) : null;
            const bestVelo = demo
              ? demo.bestVeloMph
              : (liveDetail?.bestVeloMph ?? (liveDetail?.measurements ?? []).reduce<number | null>((best, row) => {
                  const candidate = row.peakEv ?? row.averageEv;
                  if (candidate == null) return best;
                  return best == null || candidate > best ? candidate : best;
                }, null));
            const hwCompleted = liveDetail?.homeworkCompleted ?? 0;
            const hwTotal = liveDetail?.homeworkTotal ?? 0;
            const hwValue = demo
              ? `${demo.homeworkScore}/10`
              : hwTotal > 0
                ? `${hwCompleted}/${hwTotal}`
                : '—';
            const hwSub = demo
              ? 'completion'
              : hwTotal > 0
                ? `${Math.round((hwCompleted / hwTotal) * 100)}% completed`
                : 'no assignments';

            return (
              <div className="member-detail-kpi-grid">
                <a
                  href="#lesson-history"
                  aria-label={`View session history: ${m.bookingCount} completed sessions`}
                  style={{ color: 'inherit', textDecoration: 'none', borderRadius: 10 }}
                >
                  <KPIBlock label="Sessions Done" value={m.bookingCount} sub="completed · view history" />
                </a>
                <KPIBlock label="Member For" value={mo} sub="months" />
                <KPIBlock label="Engagement" value={m.engagementScore} sub="out of 100" highlight={m.engagementScore >= 70} />
                <KPIBlock label="Best Velo" value={bestVelo != null ? `${bestVelo} mph` : '—'} sub="exit velocity" highlight={bestVelo != null} />
                <KPIBlock label="Homework" value={hwValue} sub={hwSub} highlight={!demo && hwTotal > 0 && hwCompleted === hwTotal} />
              </div>
            );
          })()}

          {/* HitTrax Performance */}
          {demo && (
            <div style={{ marginBottom: 20 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <SectionHeader title="HitTrax Performance" />
                <span style={{ fontSize: 12, color: brand.goldDeep, fontWeight: 600, cursor: 'pointer' }}>VIEW ALL SWINGS</span>
              </div>
              <OCard style={{ padding: 20 }}>
                <div style={{ display: 'flex', gap: 32, marginBottom: 16 }}>
                  <div>
                    <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase' }}>Avg Exit Velo</div>
                    <div style={{ fontSize: 28, fontWeight: 800, fontFamily: fonts.display, color: brand.text, marginTop: 2 }}>
                      {demo.hittraxAvgExitVelo} <span style={{ fontSize: 13, color: brand.textMuted }}>mph</span>
                    </div>
                    <div style={{ fontSize: 12, color: brand.success, marginTop: 2 }}>▲ +4 mph this quarter</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase' }}>Best</div>
                    <div style={{ fontSize: 28, fontWeight: 800, fontFamily: fonts.display, color: brand.success, marginTop: 2 }}>
                      {demo.hittraxBestVelo} <span style={{ fontSize: 13, color: brand.textMuted }}>mph</span>
                    </div>
                  </div>
                </div>
                <Sparkline points={demo.sparklinePoints} />
              </OCard>
            </div>
          )}

          {/* EV Performance — live profiles (W22) */}
          {!demo && (m as MemberDetail).measurements && (m as MemberDetail).measurements.length > 0 && (
            <div style={{ marginBottom: 20 }}>
              <SectionHeader title="EV Performance" />
              <OCard style={{ padding: 20 }}>
                <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, marginBottom: 4 }}>AVG EXIT VELO</div>
                    <div style={{ fontSize: 24, fontWeight: 800, fontFamily: fonts.display, color: brand.gold }}>
                      {(m as MemberDetail).measurements[0].averageEv != null ? `${(m as MemberDetail).measurements[0].averageEv} mph` : '—'}
                    </div>
                    <div style={{ fontSize: 12, color: brand.textMuted }}>Most recent session</div>
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, marginBottom: 4 }}>BEST PEAK EV</div>
                    <div style={{ fontSize: 24, fontWeight: 800, fontFamily: fonts.display, color: brand.goldDeep }}>
                      {(() => {
                        const best = (m as MemberDetail).measurements.reduce<number | null>((b, x) => x.peakEv != null && (b == null || x.peakEv > b) ? x.peakEv : b, null);
                        return best != null ? `${best} mph` : '—';
                      })()}
                    </div>
                    <div style={{ fontSize: 12, color: brand.textMuted }}>All-time best</div>
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, marginBottom: 4 }}>SESSIONS</div>
                    <div style={{ fontSize: 24, fontWeight: 800, fontFamily: fonts.display, color: brand.text }}>{(m as MemberDetail).measurementCount}</div>
                    <div style={{ fontSize: 12, color: brand.textMuted }}>Re-evals recorded</div>
                  </div>
                </div>
              </OCard>
            </div>
          )}

          {/* Activity Timeline */}
          <div id="activity-timeline" />
          <SectionHeader
            title="Activity Timeline"
            subtitle="Recent cross-channel highlights across sessions, payments, membership changes, and CRM."
            action={
              <div className="activity-timeline-ledger-links">
                <a href="#lesson-history" className="activity-timeline-ledger-link">
                  Full session history →
                </a>
                <a href="#payment-history" className="activity-timeline-ledger-link">
                  Full payment history →
                </a>
              </div>
            }
          />
          {(() => {
            const filterOptions: Array<{ key: 'all' | 'booking' | 'payment' | 'membership' | 'crm'; label: string }> = [
              { key: 'all', label: 'All' },
              { key: 'booking', label: 'Sessions' },
              { key: 'payment', label: 'Payments' },
              { key: 'membership', label: 'Membership' },
              { key: 'crm', label: 'CRM' },
            ];
            const filteredTimeline = timelineFilter === 'all'
              ? m.timeline
              : m.timeline.filter(evt => evt.kind === timelineFilter);
            const visibleTimeline = filteredTimeline.slice(0, timelineLimit);
            const remainingCount = Math.max(0, filteredTimeline.length - visibleTimeline.length);

            const categoryMeta = (evt: (typeof m.timeline)[number]) => {
              const cat = evt.category ?? evt.kind;
              switch (cat) {
                case 'payment':
                  return { label: 'Payment', bg: brand.surfaceAlt, color: brand.textMuted };
                case 'membership':
                  return { label: 'Membership', bg: withAlpha(brand.gold, '14%'), color: brand.gold };
                case 'communication':
                  return { label: 'Message', bg: brand.surfaceAlt, color: brand.textMuted };
                case 'call':
                  return { label: 'Call', bg: brand.surfaceAlt, color: brand.textMuted };
                case 'appointment':
                  return { label: 'Appointment', bg: brand.surfaceAlt, color: brand.textMuted };
                case 'stage':
                  return { label: 'Pipeline', bg: brand.surfaceAlt, color: brand.textMuted };
                case 'workflow':
                  return { label: 'Workflow', bg: brand.surfaceAlt, color: brand.textMuted };
                default:
                  return { label: 'Session', bg: brand.surfaceAlt, color: brand.textMuted };
              }
            };

            const bookingStatusBadge = (status: string) => {
              switch (status) {
                case 'completed':
                  return { label: 'Completed', bg: brand.successBg, color: brand.success };
                case 'confirmed':
                case 'pending':
                  return { label: 'Scheduled', bg: withAlpha(brand.gold, '14%'), color: brand.gold };
                case 'no_show':
                  return { label: 'No-show', bg: brand.dangerBg, color: brand.danger };
                case 'cancelled':
                  return { label: 'Cancelled', bg: brand.dangerBg, color: brand.danger };
                default:
                  return null;
              }
            };

            return (
              <OCard>
                <div
                  role="tablist"
                  aria-label="Filter member activity"
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 6,
                    padding: '10px 14px',
                    borderBottom: `1px solid ${brand.border}`,
                  }}
                >
                  {filterOptions.map(opt => {
                    const count = opt.key === 'all'
                      ? m.timeline.length
                      : m.timeline.filter(e => e.kind === opt.key).length;
                    const active = timelineFilter === opt.key;
                    return (
                      <button
                        key={opt.key}
                        id={`timeline-tab-${opt.key}`}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        aria-controls="activity-timeline-panel"
                        onClick={() => {
                          setTimelineFilter(opt.key);
                          setTimelineLimit(DEFAULT_TIMELINE_LIMIT);
                        }}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 999,
                          border: `1px solid ${active ? brand.gold : brand.border}`,
                          background: active ? withAlpha(brand.gold, '16%') : 'transparent',
                          color: active ? brand.text : brand.textMuted,
                          fontSize: 12,
                          fontWeight: active ? 700 : 600,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                        }}
                      >
                        <span>{opt.label}</span>
                        <span style={{ opacity: 0.75, fontSize: 12 }}>{count}</span>
                      </button>
                    );
                  })}
                </div>

                <div
                  id="activity-timeline-panel"
                  role="tabpanel"
                  aria-labelledby={`timeline-tab-${timelineFilter}`}
                >
                {visibleTimeline.length === 0 ? (
                  <div style={{ padding: 20, textAlign: 'center', color: brand.textMuted, fontSize: 12 }}>
                    {timelineFilter === 'all'
                      ? 'No activity on record yet.'
                      : `No ${filterOptions.find(o => o.key === timelineFilter)?.label.toLowerCase() ?? 'matching'} activity on record.`}
                  </div>
                ) : (
                  <>
                    {visibleTimeline.map((evt, i) => {
                      const history = evt.id.startsWith('mem:admin:') ? pauseEvents.get(evt.id.slice('mem:admin:'.length)) : undefined;
                      const isLast = i === visibleTimeline.length - 1 && remainingCount === 0;
                      const cat = evt.category ?? evt.kind;
                      const isGood = ['completed', 'paid', 'dispute_won', 'enrolled', 'resumed', 'active'].includes(evt.status);
                      const isBad = ['cancelled', 'failed', 'disputed', 'no_show', 'missed'].includes(evt.status);
                      const isWarn = ['paused', 'cancel_requested', 'refunded', 'dispute_review', 'held'].includes(evt.status);

                      const Icon =
                        cat === 'payment' ? (isGood ? CheckCircle : isBad ? XCircle : CreditCard)
                        : cat === 'membership' ? (evt.status === 'paused' ? PauseCircle : evt.status === 'resumed' ? PlayCircle : isBad ? XCircle : Award)
                        : cat === 'call' ? Phone
                        : cat === 'communication' ? MessageSquare
                        : cat === 'appointment' ? Calendar
                        : cat === 'stage' ? TrendingUp
                        : cat === 'workflow' ? GitBranch
                        : (isGood ? CheckCircle : isBad ? XCircle : Clock);

                      const iconColor = isGood ? brand.success : isBad ? brand.danger : isWarn ? brand.warning : brand.textMuted;
                      const iconBg = isGood
                        ? brand.successBg
                        : isBad
                          ? brand.dangerBg
                          : isWarn
                            ? withAlpha(brand.warning, '14%')
                            : brand.surfaceAlt;
                      const badge = categoryMeta(evt);
                      const statusPill = evt.kind === 'booking' ? bookingStatusBadge(evt.status) : null;

                      return (
                        <div
                          key={evt.id}
                          style={{
                            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                            padding: '12px 16px',
                            borderBottom: !isLast ? `1px solid ${brand.border}` : undefined,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                            <div style={{
                              width: 30, height: 30, borderRadius: 15,
                              background: iconBg,
                              display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                            }}>
                              <Icon size={14} color={iconColor} />
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 600, color: brand.text, fontSize: 13 }}>{history?.title ?? evt.title}</span>
                                <span
                                  style={{
                                    fontSize: 12,
                                    fontWeight: 600,
                                    padding: '1px 7px',
                                    borderRadius: 999,
                                    background: badge.bg,
                                    color: badge.color,
                                    border: `1px solid ${brand.border}`,
                                  }}
                                >
                                  {badge.label}
                                </span>
                                {statusPill && (
                                  <span
                                    style={{
                                      fontSize: 12,
                                      fontWeight: 700,
                                      padding: '1px 7px',
                                      borderRadius: 999,
                                      background: statusPill.bg,
                                      color: statusPill.color,
                                    }}
                                  >
                                    {statusPill.label}
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2, overflowWrap: 'anywhere' }}>{history ? `${history.detail} · By ${history.by}` : evt.subtitle}</div>
                            </div>
                          </div>
                          <div style={{ fontSize: 12, color: brand.textMuted, flexShrink: 0, marginLeft: 12 }}>
                            {evt.dateLabel}
                          </div>
                        </div>
                      );
                    })}
                    {(remainingCount > 0 || timelineFilter === 'booking' || timelineFilter === 'payment') && (
                      <div style={{
                        padding: '10px 16px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 12,
                        flexWrap: 'wrap',
                        borderTop: `1px solid ${brand.border}`,
                      }}>
                        {remainingCount > 0 && (
                          <button
                            type="button"
                            onClick={() => setTimelineLimit(limit => limit + 10)}
                            style={{
                              padding: '6px 14px',
                              borderRadius: 7,
                              border: `1px solid ${brand.border}`,
                              background: brand.surfaceAlt,
                              color: brand.text,
                              fontSize: 12,
                              fontWeight: 600,
                              cursor: 'pointer',
                            }}
                          >
                            Show more ({remainingCount} remaining)
                          </button>
                        )}
                        {timelineFilter === 'booking' && (
                          <a href="#lesson-history" className="activity-timeline-ledger-link">
                            Open full Session history →
                          </a>
                        )}
                        {timelineFilter === 'payment' && (
                          <a href="#payment-history" className="activity-timeline-ledger-link">
                            Open full Payment history →
                          </a>
                        )}
                      </div>
                    )}
                  </>
                )}
                </div>
              </OCard>
            );
          })()}

          {/* Reviews & Referrals */}
          {!demo && <ReviewReferralSection member={m as MemberDetail} />}

          {/* Re-Evaluations */}
          {!demo && (
            <ReEvalSection
              member={m as MemberDetail}
              onMeasurementAdded={measurement => {
                setM(prev => {
                  if (isDemo(prev)) return prev;
                  const nextMeasurements = [measurement, ...(prev.measurements ?? [])].sort(
                    (a, b) => new Date(b.recordedOn).getTime() - new Date(a.recordedOn).getTime(),
                  );
                  const latestTs = nextMeasurements[0]?.recordedOn;
                  const daysSince = latestTs
                    ? Math.max(0, Math.floor((Date.now() - new Date(latestTs).getTime()) / 86_400_000))
                    : 0;
                  const nextBestVelo = nextMeasurements.reduce<number | null>((best, row) => {
                    const candidate = row.peakEv ?? row.averageEv;
                    if (candidate == null) return best;
                    return best == null || candidate > best ? candidate : best;
                  }, prev.bestVeloMph ?? null);
                  return {
                    ...prev,
                    measurements: nextMeasurements,
                    measurementCount: nextMeasurements.length,
                    daysSinceLastMeasurement: daysSince,
                    bestVeloMph: nextBestVelo,
                  };
                });
              }}
            />
          )}

          {/* Status History */}
          {!isDemo(m) && m.pauseHistoryUnavailable && (
            <div role="status" style={{ marginTop: 12, color: brand.warning }}>Some pause history is unavailable. Refresh to retry.</div>
          )}
          {!demo && adminEvents.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <SectionHeader title="Status History" subtitle="Admin actions and status changes" />
              <OCard style={{ padding: 0 }}>
                {adminEvents.map((evt, i) => {
                  const history = pauseEvents.get(evt.id);
                  return (
                    <div key={evt.id} style={{
                      padding: '11px 16px',
                      borderBottom: i < adminEvents.length - 1 ? `1px solid ${brand.border}` : 'none',
                      display: 'flex', alignItems: 'flex-start', gap: 10,
                    }}>
                      <div style={{ width: 7, height: 7, borderRadius: 4, background: brand.goldDeep, flexShrink: 0, marginTop: 5 }} />
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 12, fontWeight: 700, color: brand.text }}>
                          {history?.title ?? evt.eventType.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}
                        </div>
                        {(history || evt.note) && <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2, overflowWrap: 'anywhere' }}>{history?.detail ?? evt.note}</div>}
                        <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 3 }}>
                          {new Date(evt.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} · {evt.createdBy}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </OCard>
            </div>
          )}
        </div>

        {/* ── Right sidebar ── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Contact */}
          <div>
            <SectionHeader title="Contact" />
            <OCard style={{ padding: 16 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <InfoRow label="Parent" value={m.parent} large />
                <div>
                  <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 2 }}>Email</div>
                  {m.parentEmail ? (
                    <a
                      href={`mailto:${m.parentEmail}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13, color: brand.gold, textDecoration: 'none', fontWeight: 500 }}
                    >
                      <Mail size={12} />
                      {m.parentEmail}
                    </a>
                  ) : (
                    <div style={{ fontSize: 13, color: brand.textMuted }}>—</div>
                  )}
                </div>
                <div>
                  <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 2 }}>Phone</div>
                  {m.parentPhone ? (
                    <a
                      href={`tel:${m.parentPhone}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13, color: brand.gold, textDecoration: 'none', fontWeight: 500 }}
                    >
                      <Phone size={12} />
                      {m.parentPhone}
                    </a>
                  ) : (
                    <div style={{ fontSize: 13, color: brand.textMuted }}>—</div>
                  )}
                </div>
                <div>
                  <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 2 }}>SMS</div>
                  {m.parentPhone ? (
                    <a
                      href={`sms:${m.parentPhone}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13, color: brand.gold, textDecoration: 'none', fontWeight: 500 }}
                    >
                      <MessageSquare size={12} />
                      Text {m.parent.split(' ')[0]}
                    </a>
                  ) : (
                    <div style={{ fontSize: 13, color: brand.textMuted }}>No phone on file</div>
                  )}
                </div>
                {!demo && ((m as MemberDetail).siblings?.length ?? 0) > 0 && (
                  <div style={{ paddingTop: 10, borderTop: `1px solid ${brand.border}` }}>
                    <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 6 }}>
                      Siblings
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {((m as MemberDetail).siblings ?? []).map(sib => {
                        const href = playerHref({ kidId: sib.kidId });
                        if (!href) return null;
                        return (
                          <Link
                            key={sib.kidId}
                            href={href}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              fontSize: 13,
                              color: brand.gold,
                              textDecoration: 'none',
                              fontWeight: 600,
                            }}
                          >
                            <span>{sib.name}</span>
                            {sib.ageGroup && (
                              <span style={{ fontSize: 12, color: brand.textMuted, fontWeight: 500 }}>{sib.ageGroup}</span>
                            )}
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </OCard>
          </div>

          {/* Message History */}
          <div>
            <SectionHeader title="Message History" />
            <OCard style={{ padding: 0, overflow: 'hidden' }}>
              <div role="tablist" aria-label="Message history channel" style={{ display: 'flex', borderBottom: `1px solid ${brand.border}` }}>
                {(['Email', 'SMS'] as const).map(t => (
                  <button
                    key={t}
                    id={`message-history-tab-${t.toLowerCase()}`}
                    type="button"
                    role="tab"
                    aria-selected={msgTab === t}
                    aria-controls="message-history-panel"
                    onClick={() => setMsgTab(t)}
                    style={{
                      padding: '10px 20px', fontSize: 12, fontWeight: 700, cursor: 'pointer',
                      background: msgTab === t ? `${withAlpha(brand.goldDeep, '18')}` : 'transparent',
                      color: msgTab === t ? brand.goldDeep : brand.textMuted,
                      border: 'none', borderBottom: msgTab === t ? `2px solid ${brand.goldDeep}` : '2px solid transparent',
                    }}
                  >{t}</button>
                ))}
              </div>
              <div
                id="message-history-panel"
                role="tabpanel"
                aria-labelledby={`message-history-tab-${msgTab.toLowerCase()}`}
                style={{ padding: 16 }}
              >
                {!isDemo(m) ? (() => {
                  const channel = msgTab === 'Email' ? 'email' : 'sms';
                  const items = ((m as MemberDetail).messageHistory ?? []).filter(msg => msg.channel === channel);
                  if (items.length === 0) {
                    return (
                      <div style={{ textAlign: 'center', padding: '24px 0', color: brand.textMuted, fontSize: 12 }}>
                        No {msgTab.toLowerCase()} history on record yet.
                        {m.parentPhone && msgTab === 'SMS' && (
                          <div style={{ marginTop: 10 }}>
                            <a href={`sms:${m.parentPhone}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', background: brand.goldDeep, color: brand.darker, borderRadius: 8, fontSize: 12, fontWeight: 700, textDecoration: 'none' }}>
                              <MessageSquare size={13} />
                              Open in Messages
                            </a>
                          </div>
                        )}
                      </div>
                    );
                  }
                  if (msgTab === 'Email') {
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {items.map(item => (
                          <div key={item.id} style={{ padding: '10px 12px', background: brand.surfaceAlt, borderRadius: 8, fontSize: 12 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
                              <span style={{ fontWeight: 600, color: brand.text }}>{item.subject || 'Email'}</span>
                              <span style={{ color: brand.textMuted, whiteSpace: 'nowrap' }}>{item.date}</span>
                            </div>
                            {item.body && (
                              <div style={{ color: brand.text, marginBottom: 4, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                                {item.body.length > 220 ? `${item.body.slice(0, 219)}…` : item.body}
                              </div>
                            )}
                            <span style={{ color: brand.textMuted }}>
                              {item.direction === 'in' ? 'From' : 'Sent by'}: {item.sender}
                            </span>
                          </div>
                        ))}
                      </div>
                    );
                  }
                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {items.map(item => (
                        <div key={item.id} style={{
                          padding: '10px 12px', borderRadius: 8, fontSize: 12, maxWidth: '85%',
                          alignSelf: item.direction === 'out' ? 'flex-end' : 'flex-start',
                          background: item.direction === 'out' ? `${withAlpha(brand.goldDeep, '18')}` : brand.surfaceAlt,
                          border: `1px solid ${item.direction === 'out' ? brand.goldDeep : brand.border}`,
                        }}>
                          <div style={{ color: brand.text, overflowWrap: 'anywhere' }}>{item.body}</div>
                          <div style={{ color: brand.textMuted, fontSize: 12, marginTop: 4 }}>{item.date} · {item.sender}</div>
                        </div>
                      ))}
                      {m.parentPhone && (
                        <div style={{ marginTop: 4 }}>
                          <a href={`sms:${m.parentPhone}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', background: brand.goldDeep, color: brand.darker, borderRadius: 8, fontSize: 12, fontWeight: 700, textDecoration: 'none' }}>
                            <MessageSquare size={13} />
                            Open in Messages
                          </a>
                        </div>
                      )}
                    </div>
                  );
                })() : msgTab === 'Email' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {[
                      { date: 'Nov 25, 2026', subject: 'Session reminder: tomorrow at 10am', from: 'System' },
                      { date: 'Nov 10, 2026', subject: 'Re-evaluation reminder — 30 days since last eval', from: 'System' },
                      { date: 'Oct 28, 2026', subject: 'Your coach shared a new training video', from: 'Coach' },
                    ].map((e, i) => (
                      <div key={i} style={{ padding: '10px 12px', background: brand.surfaceAlt, borderRadius: 8, fontSize: 12 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 2 }}>
                          <span style={{ fontWeight: 600, color: brand.text }}>{e.subject}</span>
                          <span style={{ color: brand.textMuted, whiteSpace: 'nowrap' }}>{e.date}</span>
                        </div>
                        <span style={{ color: brand.textMuted }}>Sent by: {e.from}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {[
                      { date: 'Nov 24, 2026', text: 'Hi! Just a reminder about the session tomorrow at 10am.', dir: 'out' as const },
                      { date: 'Nov 24, 2026', text: 'Thanks! We will be there.', dir: 'in' as const },
                      { date: 'Nov 10, 2026', text: 'Hey — wanted to check in. Haven\'t seen them in a few sessions.', dir: 'out' as const },
                    ].map((s, i) => (
                      <div key={i} style={{
                        padding: '10px 12px', borderRadius: 8, fontSize: 12, maxWidth: '80%',
                        alignSelf: s.dir === 'out' ? 'flex-end' : 'flex-start',
                        background: s.dir === 'out' ? `${withAlpha(brand.goldDeep, '18')}` : brand.surfaceAlt,
                        border: `1px solid ${s.dir === 'out' ? brand.goldDeep : brand.border}`,
                      }}>
                        <div style={{ color: brand.text }}>{s.text}</div>
                        <div style={{ color: brand.textMuted, fontSize: 12, marginTop: 4 }}>{s.date}</div>
                      </div>
                    ))}
                    <div style={{ marginTop: 8 }}>
                      {m.parentPhone ? (
                        <a href={`sms:${m.parentPhone}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', background: brand.goldDeep, color: brand.darker, borderRadius: 8, fontSize: 12, fontWeight: 700, textDecoration: 'none' }}>
                          <MessageSquare size={13} />
                          Open in Messages
                        </a>
                      ) : (
                        <span style={{ fontSize: 12, color: brand.textMuted }}>No phone number on file</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </OCard>
          </div>

          {/* Membership Agreement */}
          <div>
            <SectionHeader title="Membership Agreement" />
            <OCard style={{ padding: 14 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {waiverStatus === 'signed' ? (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <CheckCircle size={13} color={brand.success} />
                      <span style={{ fontSize: 12, fontWeight: 700, color: brand.success }}>Signed</span>
                    </div>
                    {waiverSignedAt && (
                      <div style={{ fontSize: 12, color: brand.textMuted }}>
                        {new Date(waiverSignedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}
                      </div>
                    )}
                    {!isDemo(m) && (
                      <a
                        href={`/api/admin/waivers/${m.familyId}/pdf`}
                        download
                        style={{ fontSize: 12, color: brand.gold, textDecoration: 'underline', fontWeight: 600 }}
                      >
                        Download PDF
                      </a>
                    )}
                  </>
                ) : waiverStatus === 'outdated' ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <AlertCircle size={13} color={brand.warning} />
                    <span style={{ fontSize: 12, fontWeight: 700, color: brand.warning }}>Outdated — re-sign needed</span>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <XCircle size={13} color={brand.danger} />
                    <span style={{ fontSize: 12, fontWeight: 700, color: brand.danger }}>Not signed</span>
                  </div>
                )}
              </div>
            </OCard>
          </div>

          {/* Status chips */}
          <div>
            <SectionHeader title="Status" />
            <OCard style={{ padding: 14 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                <Chip color={statusChipColor as 'success' | 'warning' | 'danger'}>
                  {rawMemberStatus === 'payment_overdue'
                    ? 'Payment Overdue'
                    : rawMemberStatus === 'pending_enrollment'
                    ? 'Pending Enrollment'
                    : rawMemberStatus}
                </Chip>
                {pause?.scheduled && <Chip color="warning">Pause scheduled</Chip>}
                <Chip color={m.churnRisk === 'low' ? 'success' : m.churnRisk === 'medium' ? 'warning' : 'danger'}>
                  Risk: {m.churnRisk}
                </Chip>
              </div>
              {pause && (
                <div style={{ paddingBottom: 10, marginBottom: 10, borderBottom: `1px solid ${brand.border}` }}>
                  <PauseSummary pause={pause} />
                </div>
              )}
              {(() => {
                const isDerivedAtRisk = deriveMemberStatus({
                  status: rawMemberStatus as OwnerMember['status'],
                  atRisk: 'atRisk' in m ? m.atRisk : undefined,
                }) === 'at_risk';
                const riskDetails = getRiskDetails(
                  {
                    status: rawMemberStatus,
                    churnRisk: m.churnRisk,
                    engagementScore: m.engagementScore,
                    riskReason: m.riskReason,
                    riskReasons: 'riskReasons' in m ? m.riskReasons : undefined,
                  },
                  { isAtRisk: isDerivedAtRisk || rawMemberStatus === 'at-risk' },
                );
                if (!riskDetails) return null;
                return (
                  <div style={{ paddingBottom: 10, marginBottom: 10, borderBottom: `1px solid ${brand.border}` }}>
                    <RiskSummary risk={riskDetails} />
                  </div>
                );
              })()}
              <div style={{ fontSize: 12, color: brand.textMuted, lineHeight: 1.7 }}>
                Engagement: <strong style={{ color: brand.text }}>{m.engagementScore}/100</strong>
                <br />Last session: <strong style={{ color: brand.text }}>{formatLastSessionLabel(m.lastSession)}</strong>
              </div>
            </OCard>
          </div>

          {/* Unified Athlete Profile (Age group, Birthday, Sport, Rec/Travel) */}
          {!demo && (m as MemberDetail).kidId && (() => {
            const detail = m as MemberDetail;
            return (
              <AthleteProfileSection
                kidId={detail.kidId}
                initialCompetitionLevel={(detail as unknown as { competitionLevel?: string | null }).competitionLevel ?? null}
                ageGroup={detail.age}
                birthday={detail.birthday}
                sportType={detail.sportType}
              />
            );
          })()}

          {/* Billing */}
          <div>
            <SectionHeader title="Billing" />
            <OCard style={{ padding: 16 }}>
              <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1 }}>CURRENT PLAN</div>
              <div style={{ fontSize: 15, fontWeight: 700, marginTop: 4, fontFamily: fonts.display }}>{m.program.toUpperCase()}</div>
              {m.planType === 'eft' ? (
                <div style={{ fontSize: 24, fontWeight: 800, fontFamily: fonts.display, color: brand.text, marginTop: 6 }}>
                  ${m.mrr}<span style={{ fontSize: 12, color: brand.textMuted, fontWeight: 400 }}>/mo</span>
                </div>
              ) : (
                <div style={{ fontSize: 18, fontWeight: 700, fontFamily: fonts.display, color: brand.text, marginTop: 6 }}>
                  ${m.lifetime.toLocaleString()} <span style={{ fontSize: 12, color: brand.textMuted, fontWeight: 400 }}>one-time</span>
                </div>
              )}
              <div style={{ marginTop: 12, padding: 10, background: brand.surfaceAlt, borderRadius: 8 }}>
                {(() => {
                  const detailNextBilling = !demo ? (m as MemberDetail).nextBillingAt : null;
                  const isFutureEft = !demo
                    && m.planType === 'eft'
                    && Boolean(detailNextBilling)
                    && new Date(detailNextBilling!).getTime() > Date.now()
                    && m.recentPayments.filter(p => p.status === 'paid').length === 0;
                  const cardLabel = demo?.paymentMethod
                    ?? ((!demo && (m as MemberDetail).cardBrand && (m as MemberDetail).cardLast4)
                      ? `${(m as MemberDetail).cardBrand!.toUpperCase()} ···· ${(m as MemberDetail).cardLast4}`
                      : '—');
                  const billingEndSummary = !demo ? formatMembershipEndSummary((m as MemberDetail).expiresAt) : null;
                  const rows = [
                    { label: isFutureEft ? 'First charge' : 'Next charge', value: m.nextCharge, highlightGold: isFutureEft, isDanger: false },
                    ...(!demo && billingEndSummary ? [{ label: 'Membership ends', value: billingEndSummary.label, highlightGold: false, isDanger: billingEndSummary.isExpired }] : []),
                    { label: 'Method', value: cardLabel, highlightGold: false, isDanger: false },
                    ...(!demo && (m as MemberDetail).cardLast4 && (m as MemberDetail).cardExpMonth && (m as MemberDetail).cardExpYear
                      ? [{ label: 'Card expires', value: `${String((m as MemberDetail).cardExpMonth).padStart(2, '0')}/${(m as MemberDetail).cardExpYear}`, highlightGold: false, isDanger: isCardAlreadyExpired((m as MemberDetail).cardExpMonth, (m as MemberDetail).cardExpYear) }]
                      : []),
                    { label: 'Auto-pay', value: m.planType === 'eft' ? 'ON' : '—', highlightGold: false, isDanger: false },
                  ];
                  return rows;
                })().map((row, i, arr) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: i < arr.length - 1 ? 8 : 0 }}>
                    <div style={{ fontSize: 12, color: brand.textMuted }}>{row.label}</div>
                    <div style={{
                      fontSize: 12, fontWeight: 700,
                      color: row.isDanger || row.value === 'Overdue' ? brand.danger : row.value === 'ON' ? brand.success : row.highlightGold ? brand.gold : brand.text,
                    }}>
                      {row.value === 'ON' ? (
                        <span style={{ background: brand.successBg, color: brand.success, padding: '2px 8px', borderRadius: 4, fontSize: 12 }}>ON</span>
                      ) : row.value}
                    </div>
                  </div>
                ))}
              </div>

              {!demo && (
                <div style={{ marginTop: 10 }}>
                  <OButton variant="secondary" size="sm" icon={CreditCard} onClick={() => { setCardSaved(false); setCardDialogOpen(true); }}>
                    {(m as MemberDetail).cardLast4 ? 'Update card' : 'Add card'}
                  </OButton>
                  {cardSaved && (
                    <div role="status" style={{ marginTop: 6, fontSize: 12, color: brand.success, fontWeight: 600 }}>
                      Card saved for the whole family. Nothing was charged.
                    </div>
                  )}
                </div>
              )}
              {m.recentPayments.length > 0 && (
                <div style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, marginBottom: 8 }}>RECENT PAYMENTS</div>
                  {m.recentPayments.map((p, i) => {
                    const adjs = !demo ? ((p as import('@/lib/supabase/ownerQueries').RecentPaymentEvent).adjustments ?? []) : [];
                    return (
                      <div
                        key={p.id}
                        style={{
                          padding: '7px 0',
                          borderTop: i > 0 ? `1px solid ${brand.border}` : undefined,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <div>
                            <div style={{ fontSize: 12, fontWeight: 600, color: brand.text }}>${p.amount.toFixed(2)}</div>
                            <div style={{ fontSize: 12, color: brand.textMuted }}>{p.date} · {p.method}</div>
                            {'reference' in p && p.reference ? (
                              <div style={{ fontSize: 12, color: brand.textMuted }}>{p.plan} · {p.reference}</div>
                            ) : null}
                          </div>
                          <Chip color={p.status === 'paid' ? 'success' : p.status === 'failed' ? 'danger' : 'warning'} size="sm">
                            {p.status}
                          </Chip>
                        </div>
                        {adjs.length > 0 && (
                          <div style={{ marginTop: 6, paddingLeft: 10, borderLeft: `2px solid ${brand.border}`, display: 'flex', flexDirection: 'column', gap: 6 }}>
                            {adjs.map(adj => {
                              const adjLabel = adj.kind === 'dispute'
                                ? formatDisputeBadgeLabel(adj.state)
                                : (adj.amount < p.amount ? 'Partial refund' : 'Refund');
                              const adjColor: 'warning' | 'danger' | 'success' =
                                adj.kind === 'refund'
                                  ? 'warning'
                                  : adj.state === 'won' || adj.state === 'warning_closed'
                                  ? 'success'
                                  : adj.state === 'under_review' || adj.state === 'warning_under_review'
                                  ? 'warning'
                                  : 'danger';
                              return (
                                <div key={adj.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ fontSize: 12, fontWeight: 600, color: adjColor === 'danger' ? brand.danger : adjColor === 'success' ? brand.success : brand.warning }}>
                                      -${adj.amount.toFixed(2)} · {adjLabel}
                                    </div>
                                    <div style={{ fontSize: 11, color: brand.textMuted, overflowWrap: 'anywhere' }}>
                                      {adj.date} · {adj.reason}
                                    </div>
                                  </div>
                                  <Chip color={adjColor} size="sm">{adjLabel}</Chip>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </OCard>
          </div>

          {/* Pause window (Task #240) */}
          {/* A pause with no end date never resumes by itself, so it needs the button too. */}
          {!demo && (m.status === 'paused' || (m as MemberDetail).subscriptionStatus === 'paused') && (
            <PauseSection member={m as MemberDetail} />
          )}

          {/* Scheduled (future-dated) pause: still active until the start date */}
          {!demo && (m.status === 'active' || m.status === 'at-risk') && (m as MemberDetail).pauseStart && (
            <PauseSection member={m as MemberDetail} scheduled />
          )}

          {/* Initiate pause — active + at-risk members (W28) */}
          {!demo && (m.status === 'active' || m.status === 'at-risk') && (m as MemberDetail).subscriptionStatus !== 'paused' && !(m as MemberDetail).pauseStart && (
            <div>
              <PauseMembershipButton membershipId={(m as MemberDetail).id} onPaused={() => window.location.reload()} />
            </div>
          )}

          {/* Session Pack credits — OTC members only (Task #237) */}
          {!demo && (
            <SessionsOverrideSection member={m as MemberDetail} />
          )}

          {/* Weekly credit usage — EFT limited members only */}
          {!demo && (
            <EftWeeklyCreditsSection member={m as MemberDetail} />
          )}

          {/* Billing date change — EFT with active subscription only */}
          {!demo && (m as MemberDetail).planType === 'eft' &&
           (m as MemberDetail).stripeSubscriptionId &&
           (m as MemberDetail).subscriptionStatus !== 'paused' && (
            <ChangeBillingDateSection member={m as MemberDetail} />
          )}

          {/* Subscription (Phase 3) */}
          {!demo && (
            <SubscriptionSection
              member={m as MemberDetail}
              onPriceChanged={newMrr => setM(prev => ({ ...prev, mrr: newMrr }))}
              onRenewed={updates => setM(prev => {
                if (isDemo(prev)) return prev;
                return {
                  ...prev,
                  expiresAt: updates.expiresAt,
                  cancelAt: null,
                  cancelRequestedAt: null,
                  cancelEffectiveAt: null,
                  ...(updates.sessionsRemaining !== undefined ? { sessionsRemaining: updates.sessionsRemaining } : {}),
                  ...(updates.sessionsTotal !== undefined ? { sessionsTotal: updates.sessionsTotal } : {}),
                };
              })}
            />
          )}

          {/* Scheduled balance payments (split OTC) */}
          {!demo && (m as MemberDetail).scheduledCharges?.length > 0 && (
            <ScheduledChargesSection charges={(m as MemberDetail).scheduledCharges} />
          )}

          {/* Exit interview + waiver — show when member has requested cancellation or is cancelled */}
          {!demo && ((m as MemberDetail).cancelRequestedAt || (m as MemberDetail).subscriptionStatus === 'cancelled') && (
            <ExitInterviewSection member={m as MemberDetail} />
          )}
        </div>
      </div>
    </div>
  );
}

// ── Scheduled Charges Section (deferred / split OTC balance payments) ─────────

function ScheduledChargesSection({ charges }: { charges: import('@/lib/supabase/ownerQueries').ScheduledChargeRow[] }) {
  const router = useRouter();
  const [items, setItems] = useState(charges);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [dateInput, setDateInput] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [pendingCancelCharge, setPendingCancelCharge] = useState<import('@/lib/supabase/ownerQueries').ScheduledChargeRow | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  useEffect(() => {
    setItems(charges);
  }, [charges]);

  const minDate = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toISOString().slice(0, 10);
  })();
  const maxDate = (() => {
    const d = new Date();
    d.setDate(d.getDate() + 90);
    return d.toISOString().slice(0, 10);
  })();

  const hasPending = items.some(c => c.status === 'pending');
  const hasFailed = items.some(c => c.status === 'failed');

  const handleStartReschedule = (charge: import('@/lib/supabase/ownerQueries').ScheduledChargeRow) => {
    setEditingId(charge.id);
    setDateInput(charge.charge_date >= minDate ? charge.charge_date : minDate);
    setErrorMsg(null);
    setNoticeMsg(null);
  };

  const handleSaveReschedule = async (chargeId: string) => {
    if (!dateInput) {
      setErrorMsg('Select a new charge date.');
      return;
    }
    setSavingId(chargeId);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch(`/api/owner/scheduled-charges/${encodeURIComponent(chargeId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reschedule', charge_date: dateInput }),
      });
      const data = await res.json() as {
        ok?: boolean;
        charge?: import('@/lib/supabase/ownerQueries').ScheduledChargeRow;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.charge) {
        setErrorMsg(data.error ?? `Error ${res.status}`);
      } else {
        setItems(prev => prev.map(c => (c.id === chargeId ? data.charge! : c)));
        setEditingId(null);
        setNoticeMsg(`Charge moved to ${formatDateShort(data.charge.charge_date)}. A confirmation email has been sent to the parent.`);
        router.refresh();
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Could not reschedule charge');
    } finally {
      setSavingId(null);
    }
  };

  const handleCancelCharge = async (charge: import('@/lib/supabase/ownerQueries').ScheduledChargeRow) => {
    const amountLabel = `$${(charge.amount_cents / 100).toFixed(2)}`;
    setSavingId(charge.id);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch(`/api/owner/scheduled-charges/${encodeURIComponent(charge.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel' }),
      });
      const data = await res.json() as {
        ok?: boolean;
        charge?: import('@/lib/supabase/ownerQueries').ScheduledChargeRow;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.charge) {
        setErrorMsg(data.error ?? `Error ${res.status}`);
      } else {
        setItems(prev => prev.map(c => (c.id === charge.id ? data.charge! : c)));
        if (editingId === charge.id) setEditingId(null);
        setNoticeMsg(`Pending ${amountLabel} scheduled charge cancelled. A confirmation email has been sent to the parent.`);
        router.refresh();
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Could not cancel charge');
    } finally {
      setPendingCancelCharge(null);
      setSavingId(null);
    }
  };

  return (
    <div style={{ marginTop: 2 }}>
      <SectionHeader title="Scheduled Payments" />
      <OCard style={{ padding: 0, overflow: 'hidden' }}>
        {hasFailed && (
          <div style={{
            padding: '10px 14px',
            background: brand.dangerBg,
            borderBottom: `1px solid ${brand.border}`,
            display: 'flex', alignItems: 'center', gap: 8,
          }}>
            <AlertCircle size={13} color={brand.danger} />
            <span style={{ fontSize: 12, color: brand.danger, fontWeight: 600 }}>
              One or more balance payments failed — contact the family to collect manually.
            </span>
          </div>
        )}
        {hasPending && !hasFailed && (
          <div style={{
            padding: '8px 14px',
            background: 'rgba(241,229,173,0.06)',
            borderBottom: `1px solid ${brand.border}`,
            display: 'flex', alignItems: 'center', gap: 8,
          }}>
            <Clock size={12} color={brand.goldDeep} />
            <span style={{ fontSize: 12, color: brand.goldDeep }}>
              Balance will be collected automatically on the due date.
            </span>
          </div>
        )}
        {noticeMsg && (
          <div style={{
            padding: '9px 14px',
            background: brand.successBg,
            borderBottom: `1px solid ${brand.border}`,
            display: 'flex', alignItems: 'center', gap: 8,
          }}>
            <CheckCircle size={13} color={brand.success} />
            <span style={{ fontSize: 12, color: brand.success, fontWeight: 600 }}>{noticeMsg}</span>
          </div>
        )}
        {errorMsg && (
          <div style={{
            padding: '9px 14px',
            background: brand.dangerBg,
            borderBottom: `1px solid ${brand.border}`,
            fontSize: 12, color: brand.danger,
          }}>
            {errorMsg}
          </div>
        )}
        {items.map((charge, i) => {
          const isLast = i === items.length - 1;
          const isEditing = editingId === charge.id;
          const isSaving = savingId === charge.id;
          const statusColor = charge.status === 'paid' ? brand.success
            : charge.status === 'failed' ? brand.danger
            : charge.status === 'cancelled' ? brand.textMuted
            : brand.goldDeep;
          const statusBg = charge.status === 'paid' ? brand.successBg
            : charge.status === 'failed' ? brand.dangerBg
            : charge.status === 'cancelled' ? brand.surfaceAlt
            : 'rgba(241,229,173,0.08)';

          return (
            <div
              key={charge.id}
              style={{
                padding: '12px 16px',
                borderBottom: !isLast ? `1px solid ${brand.border}` : undefined,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: charge.status === 'cancelled' ? brand.textMuted : brand.text, textDecoration: charge.status === 'cancelled' ? 'line-through' : 'none' }}>
                    ${(charge.amount_cents / 100).toFixed(2)}
                  </div>
                  <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
                    {charge.status === 'cancelled' ? 'Was due' : 'Due'} {formatDateShort(charge.charge_date)}
                  </div>
                  {charge.failure_reason && (
                    <div style={{ fontSize: 12, color: brand.danger, marginTop: 2 }}>
                      {charge.failure_reason}
                    </div>
                  )}
                </div>
                <span style={{
                  padding: '3px 9px', borderRadius: 12,
                  fontSize: 12, fontWeight: 700, background: statusBg, color: statusColor,
                  textTransform: 'uppercase', letterSpacing: 0.4,
                }}>
                  {charge.status}
                </span>
              </div>

              {charge.status === 'pending' && !isEditing && (
                <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                  <button
                    type="button"
                    onClick={() => handleStartReschedule(charge)}
                    disabled={isSaving}
                    style={{
                      flex: 1, padding: '6px 0', borderRadius: 6,
                      border: `1px solid ${brand.border}`, background: 'transparent',
                      color: brand.text, fontSize: 12, fontWeight: 700,
                      cursor: isSaving ? 'not-allowed' : 'pointer', letterSpacing: 0.3,
                    }}
                  >
                    Reschedule Date
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingCancelCharge(charge)}
                    disabled={isSaving}
                    style={{
                      padding: '6px 12px', borderRadius: 6,
                      border: `1px solid ${brand.danger}`, background: 'transparent',
                      color: brand.danger, fontSize: 12, fontWeight: 700,
                      cursor: isSaving ? 'not-allowed' : 'pointer', letterSpacing: 0.3,
                      opacity: isSaving ? 0.6 : 1,
                    }}
                  >
                    {isSaving ? 'Cancelling…' : 'Cancel'}
                  </button>
                </div>
              )}

              {charge.status === 'pending' && isEditing && (
                <div style={{ marginTop: 10, paddingTop: 10, borderTop: `1px solid ${brand.border}`, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div>
                    <label htmlFor={`reschedule-charge-date-${charge.id}`} style={{ display: 'block', fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 4 }}>
                      New charge date (1–90 days out)
                    </label>
                    <input
                      id={`reschedule-charge-date-${charge.id}`}
                      type="date"
                      min={minDate}
                      max={maxDate}
                      value={dateInput}
                      onChange={e => { setDateInput(e.target.value); setErrorMsg(null); }}
                      style={{
                        width: '100%', padding: '7px 10px', borderRadius: 6,
                        border: `1px solid ${brand.border}`, background: brand.surfaceAlt,
                        color: brand.text, fontSize: 12, fontWeight: 600, outline: 'none',
                        boxSizing: 'border-box',
                      }}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <OButton
                      variant="gold"
                      size="sm"
                      onClick={() => { void handleSaveReschedule(charge.id); }}
                      disabled={isSaving}
                      style={{ flex: 1 }}
                    >
                      {isSaving ? 'Saving…' : 'Confirm Date'}
                    </OButton>
                    <OButton
                      variant="secondary"
                      size="sm"
                      onClick={() => { setEditingId(null); setErrorMsg(null); }}
                      disabled={isSaving}
                      style={{ flex: 1 }}
                    >
                      Cancel
                    </OButton>
                  </div>
                  <div style={{ fontSize: 12, color: brand.textMuted }}>
                    A confirmation email will be sent to the parent.
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </OCard>
      <ConfirmDialog
        open={Boolean(pendingCancelCharge)}
        onClose={() => { if (!savingId) setPendingCancelCharge(null); }}
        onConfirm={() => { if (pendingCancelCharge) return handleCancelCharge(pendingCancelCharge); }}
        title="Cancel scheduled charge?"
        description={
          pendingCancelCharge
            ? `Cancel the pending $${(pendingCancelCharge.amount_cents / 100).toFixed(2)} scheduled charge due ${formatDateShort(pendingCancelCharge.charge_date)}?`
            : undefined
        }
        warning="The parent's card will not be charged for this item and a confirmation email will be sent."
        confirmLabel="Cancel Charge"
        tone="danger"
        loading={Boolean(savingId)}
      />
    </div>
  );
}

export type ZeroMembershipPlayerProps = {
  kidId: string;
  familyId: string;
  kidFirstName?: string;
  kidLastName?: string | null;
  playerName: string;
  siblings?: MemberSibling[];
  ageGroup: string | null;
  birthday: string | null;
  sportType: string | null;
  competitionLevel: string | null;
  parentFirstName: string;
  parentLastName: string | null;
  parentEmail: string;
  parentPhone: string | null;
  waiverStatus?: 'signed' | 'unsigned' | 'outdated' | null;
  waiverSignedAt?: string | null;
};

export function ZeroMembershipPlayerView(props: ZeroMembershipPlayerProps) {
  const router = useRouter();
  const [activeModal, setActiveModal] = useState<'message' | 'edit' | null>(null);
  const initialNameParts = props.playerName.trim().split(/\s+/);
  const [profile, setProfile] = useState({
    kidFirstName: props.kidFirstName ?? initialNameParts[0] ?? '',
    kidLastName: props.kidLastName !== undefined ? props.kidLastName : (initialNameParts.slice(1).join(' ') || null),
    parentFirstName: props.parentFirstName,
    parentLastName: props.parentLastName,
    parentEmail: props.parentEmail,
    parentPhone: props.parentPhone,
    ageGroup: props.ageGroup ?? '—',
    birthday: props.birthday,
    sportType: props.sportType,
  });

  const athleteFullName = [profile.kidFirstName, profile.kidLastName].filter(Boolean).join(' ') || props.playerName;
  const parentFullName = [profile.parentFirstName, profile.parentLastName].filter(Boolean).join(' ') || 'Family Contact';

  // Synthetic MemberDetail adapter so MessageModal and EditMemberModal work seamlessly.
  const modalMember = {
    id: props.kidId,
    kidId: props.kidId,
    kidFirstName: profile.kidFirstName,
    kidLastName: profile.kidLastName,
    familyId: props.familyId,
    name: athleteFullName,
    age: profile.ageGroup,
    parent: parentFullName,
    parentFirstName: profile.parentFirstName,
    parentLastName: profile.parentLastName,
    parentEmail: profile.parentEmail,
    parentPhone: profile.parentPhone,
    program: 'No linked membership',
    birthday: profile.birthday,
    sportType: profile.sportType,
  } as unknown as MemberDetail;

  return (
    <div>
      <PageHeader
        breadcrumb={`Members → ${athleteFullName}`}
        title={athleteFullName}
        subtitle={`${profile.ageGroup} · No linked memberships`}
        actions={
          <>
            <OButton variant="secondary" icon={MessageCircle} onClick={() => setActiveModal('message')}>Message</OButton>
            <OButton variant="secondary" icon={Edit2} onClick={() => setActiveModal('edit')}>Edit</OButton>
            <OButton variant="gold" onClick={() => router.push('/owner/enroll')}>Enroll Member</OButton>
          </>
        }
      />

      {activeModal === 'message' && (
        <MessageModal member={modalMember} onClose={() => setActiveModal(null)} />
      )}
      {activeModal === 'edit' && (
        <EditMemberModal
          member={modalMember}
          updateEndpoint={`/api/owner/players/${encodeURIComponent(props.kidId)}/update`}
          showProgram={false}
          onClose={() => setActiveModal(null)}
          onSaved={updates => {
            setProfile({
              kidFirstName: updates.kidFirstName,
              kidLastName: updates.kidLastName,
              parentFirstName: updates.parentFirstName,
              parentLastName: updates.parentLastName,
              parentEmail: updates.parentEmail,
              parentPhone: updates.parentPhone,
              ageGroup: updates.ageGroup ?? '—',
              birthday: updates.birthday,
              sportType: updates.sportType,
            });
            setActiveModal(null);
            router.refresh();
          }}
        />
      )}

      <div className="member-detail-layout">
        <div>
          <SectionHeader title="Membership" />
          <OCard style={{ padding: 20 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: brand.text, marginBottom: 6 }}>
              No linked memberships
            </div>
            <div style={{ fontSize: 13, color: brand.textMuted, lineHeight: 1.6, marginBottom: 14 }}>
              This athlete does not have an active or historical membership linked yet. You can still update their contact and athlete profile, send a message, or start a new enrollment.
            </div>
            <OButton variant="gold" size="sm" onClick={() => router.push('/owner/enroll')}>
              Start Enrollment
            </OButton>
          </OCard>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Contact */}
          <div>
            <SectionHeader title="Contact" />
            <OCard style={{ padding: 16 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <InfoRow label="Parent" value={parentFullName} large />
                <div>
                  <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 2 }}>Email</div>
                  {profile.parentEmail ? (
                    <a
                      href={`mailto:${profile.parentEmail}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13, color: brand.gold, textDecoration: 'none', fontWeight: 500 }}
                    >
                      <Mail size={12} />
                      {profile.parentEmail}
                    </a>
                  ) : (
                    <div style={{ fontSize: 13, color: brand.textMuted }}>—</div>
                  )}
                </div>
                <div>
                  <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 2 }}>Phone</div>
                  {profile.parentPhone ? (
                    <a
                      href={`tel:${profile.parentPhone}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13, color: brand.gold, textDecoration: 'none', fontWeight: 500 }}
                    >
                      <Phone size={12} />
                      {profile.parentPhone}
                    </a>
                  ) : (
                    <div style={{ fontSize: 13, color: brand.textMuted }}>—</div>
                  )}
                </div>
                <div>
                  <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 2 }}>SMS</div>
                  {profile.parentPhone ? (
                    <a
                      href={`sms:${profile.parentPhone}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 13, color: brand.gold, textDecoration: 'none', fontWeight: 500 }}
                    >
                      <MessageSquare size={12} />
                      Text {profile.parentFirstName || parentFullName.split(' ')[0]}
                    </a>
                  ) : (
                    <div style={{ fontSize: 13, color: brand.textMuted }}>No phone on file</div>
                  )}
                </div>
                {(props.siblings?.length ?? 0) > 0 && (
                  <div style={{ paddingTop: 10, borderTop: `1px solid ${brand.border}` }}>
                    <div style={{ fontSize: 12, color: brand.textMuted, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 6 }}>
                      Siblings
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {(props.siblings ?? []).map(sib => {
                        const href = playerHref({ kidId: sib.kidId });
                        if (!href) return null;
                        return (
                          <Link
                            key={sib.kidId}
                            href={href}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              fontSize: 13,
                              color: brand.gold,
                              textDecoration: 'none',
                              fontWeight: 600,
                            }}
                          >
                            <span>{sib.name}</span>
                            {sib.ageGroup && (
                              <span style={{ fontSize: 12, color: brand.textMuted, fontWeight: 500 }}>{sib.ageGroup}</span>
                            )}
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </OCard>
          </div>

          {/* Membership Agreement */}
          <div>
            <SectionHeader title="Membership Agreement" />
            <OCard style={{ padding: 14 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {props.waiverStatus === 'signed' ? (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <CheckCircle size={13} color={brand.success} />
                      <span style={{ fontSize: 12, fontWeight: 700, color: brand.success }}>Signed</span>
                    </div>
                    {props.waiverSignedAt && (
                      <div style={{ fontSize: 12, color: brand.textMuted }}>
                        {new Date(props.waiverSignedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}
                      </div>
                    )}
                    <a
                      href={`/api/admin/waivers/${props.familyId}/pdf`}
                      download
                      style={{ fontSize: 12, color: brand.gold, textDecoration: 'underline', fontWeight: 600 }}
                    >
                      Download PDF
                    </a>
                  </>
                ) : props.waiverStatus === 'outdated' ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <AlertCircle size={13} color={brand.warning} />
                    <span style={{ fontSize: 12, fontWeight: 700, color: brand.warning }}>Outdated — re-sign needed</span>
                  </div>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <XCircle size={13} color={brand.danger} />
                    <span style={{ fontSize: 12, fontWeight: 700, color: brand.danger }}>Not signed</span>
                  </div>
                )}
              </div>
            </OCard>
          </div>

          {/* Unified Athlete Profile */}
          <AthleteProfileSection
            kidId={props.kidId}
            initialCompetitionLevel={props.competitionLevel}
            ageGroup={profile.ageGroup}
            birthday={profile.birthday}
            sportType={profile.sportType}
          />
        </div>
      </div>
    </div>
  );
}
