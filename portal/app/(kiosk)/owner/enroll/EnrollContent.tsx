'use client';

import { GlassInlineLoading } from '@/components/glass/GlassLoader';
import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { brand, fonts, withAlpha, resolveColor } from '@/lib/ownerBrandTokens';
import { validateFamilyStep } from '@/lib/enrollmentSteps';
import { Notice, OButton } from '@/components/owner/ui';
import {
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  User,
  ClipboardList,
  FileText,
  CreditCard,
  RotateCcw,
  UserPlus,
  Eye,
  Sparkles,
  AlertCircle,
  Check,
  MapPin,
} from 'lucide-react';
import { setPortalLocation } from '@/app/location/actions';
import { playerHref } from '@/lib/playerLinks';
import type SignatureCanvasType from 'react-signature-canvas';
import type { Stripe } from '@stripe/stripe-js';
import {
  AGE_GROUP_OPTIONS,
  SPORT_OPTIONS,
  deriveAgeGroupFromBirthday,
  getTodayIsoDate,
  validateAthleteBirthday,
  validateAthleteSport,
} from '@/lib/athleteProfile';
import {
  OFFERING_TYPES,
  formatOfferingPrice,
  getBillingTypeLabel,
  getOfferingTypeMeta,
  type CageRentalDuration,
  type CageRentalType,
  type CampSessionOption,
  type EnrollmentOffering,
  type OfferingType,
  type OfferingTypeMeta,
} from '@/lib/enrollmentCatalog';
import type { EnrollFormData, PaymentSummaryItem } from './KioskStripePayment';
import {
  CustomerContactSelector,
  type CustomerEntryMode,
} from './CustomerContactSelector';
import type {
  EnrollContactAthlete,
  EnrollContactOption,
} from '@/lib/enrollmentContacts';

const SignatureCanvas = dynamic(
  async () => {
    const { default: SC } = await import('react-signature-canvas');
    return {
      default: SC as unknown as React.ComponentType<{
        ref?: React.Ref<SignatureCanvasType>;
        penColor?: string;
        canvasProps?: React.CanvasHTMLAttributes<HTMLCanvasElement>;
        onEnd?: () => void;
      }>,
    };
  },
  { ssr: false },
);

const KioskStripePayment = dynamic(
  () => import('./KioskStripePayment').then((m) => m.KioskStripePayment),
  {
    ssr: false,
    loading: () => <GlassInlineLoading label="Loading secure payment" />,
  },
);

// ── Types ──────────────────────────────────────────────────────────────────

type Waiver = {
  id: string;
  version: number;
  effective_date: string;
  body_text: string;
};

type Location = {
  id: string;
  name: string;
  stripe_onboarding_status: string | null;
};

type ExistingKidSummary = {
  id: string;
  first_name: string;
  last_name: string | null;
  age_group: string | null;
  birthday: string | null;
  sport_type: string | null;
};

type ExistingFamilySummary = {
  id: string;
  parent_first_name: string;
  parent_last_name: string;
  parent_email: string;
  parent_phone: string;
  primary_location_id: string | null;
  kids: ExistingKidSummary[];
};

type InitialResume = {
  enrollmentIds: { familyId: string; kidId: string; membershipId: string };
  form: EnrollFormData;
  summary: PaymentSummaryItem;
};

type Props = {
  waiver: Waiver | null;
  stripePublishableKey: string | null;
  locations: Location[];
  initialResume?: InitialResume | null;
  initialContactId?: string | null;
  initialLocationId?: string | null;
};

type Step = 1 | 2 | 3 | 4 | 5 | 6; // 6 = confirmation

type ScheduledEnrollmentNotice = {
  chargeDate: string;
  amountCents: number;
  kind: 'otc_deferred' | 'eft_future';
};

// ── Styles ─────────────────────────────────────────────────────────────────

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '11px 14px',
  border: `1px solid ${brand.border}`,
  borderRadius: 8,
  fontSize: 14,
  color: brand.text,
  background: brand.darker,
  fontFamily: fonts.body,
  outline: 'none',
  boxSizing: 'border-box',
};

const labelStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  color: brand.textMuted,
  letterSpacing: 0.6,
  textTransform: 'uppercase',
  marginBottom: 5,
  display: 'block',
};

const fieldWrap: React.CSSProperties = { marginBottom: 16 };

const errorStyle: React.CSSProperties = {
  fontSize: 12,
  color: brand.danger,
  marginTop: 4,
};

// ── Five-step progress bar ─────────────────────────────────────────────────

const STEPS = [
  { n: 1 as const, icon: ClipboardList, label: 'Select Offering' },
  { n: 2 as const, icon: User, label: 'Family & Athlete' },
  { n: 3 as const, icon: Eye, label: 'Review Selection' },
  { n: 4 as const, icon: FileText, label: 'Agreement' },
  { n: 5 as const, icon: CreditCard, label: 'Payment' },
];

function StepBar({ current }: { current: Step }) {
  return (
    <nav aria-label="Enrollment progress" className="gx-kiosk-steps">
      {STEPS.map((s, idx) => {
        const done = current > s.n;
        const active = current === s.n;
        const Icon = s.icon;
        return (
          <div
            key={s.n}
            aria-current={active ? 'step' : undefined}
            style={{ display: 'flex', alignItems: 'center', flex: 1, minWidth: 0 }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
              <div
                className={`gx-kiosk-dot ${active ? 'is-active' : ''}`}
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  background: done ? brand.success : active ? brand.gold : brand.darker,
                  border: `2px solid ${done ? brand.success : active ? brand.gold : brand.border}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transition: 'all 0.2s',
                  flexShrink: 0,
                }}
              >
                {done ? (
                  <CheckCircle size={17} color={brand.dark} strokeWidth={2.5} aria-hidden="true" />
                ) : (
                  <Icon size={15} color={active ? brand.dark : brand.textMuted} strokeWidth={2.5} aria-hidden="true" />
                )}
              </div>
              <div
                className="gx-kiosk-step-label"
                style={{
                  color: done ? brand.success : active ? brand.gold : brand.textMuted,
                  fontFamily: fonts.display,
                }}
              >
                {s.label}
              </div>
            </div>
            {idx < STEPS.length - 1 && (
              <div
                aria-hidden="true"
                style={{
                  height: 2,
                  flex: 0.4,
                  marginBottom: 22,
                  background: done ? brand.success : brand.border,
                  transition: 'background 0.2s',
                  minWidth: 8,
                }}
              />
            )}
          </div>
        );
      })}
    </nav>
  );
}

// ── Offering card helper ───────────────────────────────────────────────────

function OfferingCard({
  offering,
  selected,
  onSelect,
}: {
  offering: EnrollmentOffering;
  selected: boolean;
  onSelect: () => void;
}) {
  const isRecurring = offering.billingType === 'recurring';
  const isFree = offering.billingType === 'free';
  const priceText = formatOfferingPrice(offering);

  const hasDetails = Boolean(offering.description || offering.benefits.length);
  const count = offering.lessonsPerMonth ?? offering.lessonCount;
  const showCount = count && !new RegExp(`\\b${count}\\s+lessons?\\b`, 'i').test(offering.name);

  return (
    <div className="gx-offer" style={{
      border: `2px solid ${selected ? brand.gold : brand.border}`,
      background: selected ? withAlpha(brand.gold, '14') : brand.darker,
    }}>
      <label className="gx-offer-choice">
        <input type="radio" role="radio" name="enrollment-offering" value={offering.id}
          checked={selected} aria-checked={selected} onChange={onSelect} className="sr-only" />
        <span className="gx-offer-heading" style={{ fontFamily: fonts.display, color: selected ? brand.gold : brand.text }}>
          {offering.name}
          <span aria-hidden="true" className="gx-offer-mark" style={{
            border: `2px solid ${selected ? brand.gold : brand.border}`,
            background: selected ? brand.gold : 'transparent',
          }}>{selected && <Check size={12} color={brand.dark} strokeWidth={3} />}</span>
        </span>
        <span className="gx-offer-price">
          <strong style={{ fontFamily: fonts.display, color: selected ? brand.gold : brand.text }}>{priceText}</strong>
          <span style={{color: isFree ? brand.success : isRecurring ? brand.gold : brand.textLight}}>
            {isFree ? 'No payment required' : isRecurring ? 'Recurring monthly' : 'One-time'}
          </span>
        </span>
        {showCount && <span>{offering.lessonsPerMonth ? 'Monthly lessons' : 'Lesson credits'}: {count}</span>}
      </label>
      {hasDetails && (
        <details>
          <summary>
            <span className="gx-more">More details</span><span className="gx-less">Hide details</span>
            <span className="sr-only"> for {offering.name}</span>
            <ChevronDown size={15} aria-hidden="true" />
          </summary>
          <div className="gx-offer-info">
            {offering.description && <p>{offering.description}</p>}
            {offering.benefits.length > 0 && <ul>{offering.benefits.map((benefit,i) => <li key={i}>{benefit}</li>)}</ul>}
          </div>
        </details>
      )}
    </div>
  );
}

// ── Step 1: Select Offering ────────────────────────────────────────────────

function OfferingStep({
  form,
  offeringTypes,
  offerings,
  campSessions,
  onOfferingTypeChange,
  onSelectOffering,
  onCageChange,
  onCampSessionChange,
  onNext,
}: {
  form: EnrollFormData;
  offeringTypes: readonly OfferingTypeMeta[];
  offerings: readonly EnrollmentOffering[];
  campSessions: CampSessionOption[];
  onOfferingTypeChange: (nextType: OfferingType | '') => void;
  onSelectOffering: (offeringId: string) => void;
  onCageChange: (rentalType: CageRentalType | '', duration: CageRentalDuration | '') => void;
  onCampSessionChange: (campSessionId: string) => void;
  onNext: () => void;
}) {
  const selectedTypeMeta = form.offeringType
    ? offeringTypes.find((t) => t.id === form.offeringType) ?? getOfferingTypeMeta(form.offeringType)
    : null;

  const selectedOffering = useMemo(() => {
    if (!form.offeringId) return null;
    return offerings.find((o) => o.id === form.offeringId) ?? null;
  }, [form.offeringId, offerings]);

  const typeOfferings = useMemo(() => {
    if (!form.offeringType) return [];
    const fromApi = offerings.filter((o) => o.offeringType === form.offeringType);
    return fromApi;
  }, [form.offeringType, offerings]);

  const canContinue = Boolean(
    form.offeringType &&
      selectedOffering &&
      selectedOffering.offeringType === form.offeringType,
  );

  return (
    <div>
      <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
        Select Offering
      </h2>
      <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 24 }}>
        Choose the offering type first to view the relevant plans, pricing, and billing terms.
      </p>

      {/* Required Offering Type dropdown */}
      <div style={fieldWrap}>
        <label htmlFor="offering-type" style={labelStyle}>
          Offering Type *
        </label>
        <select
          id="offering-type"
          name="offeringType"
          required
          style={{ ...inputStyle, appearance: 'auto' }}
          value={form.offeringType}
          onChange={(e) => onOfferingTypeChange(e.target.value as OfferingType | '')}
        >
          <option value="">Select an offering type…</option>
          {offeringTypes.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        {selectedTypeMeta && (
          <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 6 }}>
            {selectedTypeMeta.description}
          </div>
        )}
      </div>

      {selectedTypeMeta && !typeOfferings.length && (
        <div
          role="status"
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 12,
            padding: '16px 18px',
            borderRadius: 10,
            background: brand.surface,
            border: `1px solid ${brand.border}`,
            color: brand.textLight,
            fontSize: 14,
            marginBottom: 24,
          }}
        >
          <AlertCircle size={18} color={brand.gold} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
          <div>{selectedTypeMeta.emptyMessage ?? 'No active offerings for this category.'}</div>
        </div>
      )}

      {(form.offeringType === 'membership'||form.offeringType==='individual_membership') && typeOfferings.length>0 && (
        <div style={{ marginBottom: 24 }}>
          <div style={{ ...labelStyle, marginBottom: 10 }}>Membership Plan *</div>
          <div
            role="radiogroup"
            aria-label="Membership Plans"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}
          >
            {typeOfferings.map((item) => (
              <OfferingCard
                key={item.id}
                offering={item}
                selected={form.offeringId === item.id}
                onSelect={() => onSelectOffering(item.id)}
              />
            ))}
          </div>
        </div>
      )}

      {/* Cage Rental — Rental Type + Duration dropdowns with dynamic price */}
      {form.offeringType === 'cage_rental' && typeOfferings.length>0 && (
        <div style={{ marginBottom: 24 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
            <div style={fieldWrap}>
              <label htmlFor="cage-rental-type" style={labelStyle}>
                Rental Type *
              </label>
              <select
                id="cage-rental-type"
                style={{ ...inputStyle, appearance: 'auto' }}
                value={form.cageRentalType}
                onChange={(e) => onCageChange(e.target.value as CageRentalType | '', '')}
              >
                <option value="">Select rental type…</option>
                {typeOfferings.some(p=>p.rentalType==='individual')&&<option value="individual">Individual</option>}
                {typeOfferings.some(p=>p.rentalType==='team')&&<option value="team">Team</option>}
              </select>
            </div>
            <div style={fieldWrap}>
              <label htmlFor="cage-rental-duration" style={labelStyle}>
                Duration *
              </label>
              <select
                id="cage-rental-duration"
                style={{ ...inputStyle, appearance: 'auto' }}
                value={form.cageDuration}
                onChange={(e) =>
                  onCageChange(
                    form.cageRentalType,
                    e.target.value ? (Number(e.target.value) as CageRentalDuration) : '',
                  )
                }
              >
                <option value="">Select duration…</option>
                {typeOfferings.filter(p=>p.rentalType===form.cageRentalType).map(p=><option key={p.id} value={p.durationMinutes}>{p.durationMinutes} Minutes</option>)}
              </select>
            </div>
          </div>

          {selectedOffering && selectedOffering.offeringType === 'cage_rental' && (
            <div
              role="status"
              style={{
                padding: '16px 18px',
                borderRadius: 10,
                background: withAlpha(brand.gold, '14'),
                border: `1px solid ${brand.goldDeep}`,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={{ fontFamily: fonts.display, fontSize: 16, fontWeight: 700, color: brand.gold }}>
                  {selectedOffering.name}
                </div>
                <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
                  One-time payment · No recurring billing
                  {selectedOffering.description && <div>{selectedOffering.description}</div>}
                </div>
              </div>
              <div style={{ fontFamily: fonts.display, fontSize: 24, fontWeight: 700, color: brand.gold }}>
                {formatOfferingPrice(selectedOffering)}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Camps & Clinics — 3 one-time options + optional existing camp session */}
      {form.offeringType === 'camps_clinics' && typeOfferings.length>0 && (
        <div style={{ marginBottom: 24 }}>
          <div style={{ ...labelStyle, marginBottom: 10 }}>Camp / Clinic Option *</div>
          <div
            role="radiogroup"
            aria-label="Camps and Clinics Options"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 12, marginBottom: campSessions.length > 0 ? 18 : 0 }}
          >
            {typeOfferings.map((item) => (
              <OfferingCard
                key={item.id}
                offering={item}
                selected={form.offeringId === item.id}
                onSelect={() => onSelectOffering(item.id)}
              />
            ))}
          </div>

          {campSessions.length > 0 && (
            <div style={fieldWrap}>
              <label htmlFor="camp-session-select" style={labelStyle}>
                Camp Session (Optional)
              </label>
              <select
                id="camp-session-select"
                style={{ ...inputStyle, appearance: 'auto' }}
                value={form.campSessionId}
                onChange={(e) => onCampSessionChange(e.target.value)}
              >
                <option value="">General camp registration (no specific session)</option>
                {campSessions.map((cs) => (
                  <option key={cs.id} value={cs.id}>
                    {cs.name}
                    {cs.startsAt ? ` (${cs.startsAt.slice(0, 10)})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {/* Package — 9 one-time lesson packages */}
      {form.offeringType === 'package' && typeOfferings.length>0 && (
        <div style={{ marginBottom: 24 }}>
          <div style={{ ...labelStyle, marginBottom: 10 }}>Lesson Package *</div>
          <div
            role="radiogroup"
            aria-label="Lesson Packages"
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 12 }}
          >
            {typeOfferings.map((item) => (
              <OfferingCard
                key={item.id}
                offering={item}
                selected={form.offeringId === item.id}
                onSelect={() => onSelectOffering(item.id)}
              />
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
        <OButton variant="gold" icon={ChevronRight} onClick={onNext} disabled={!canContinue}>
          Continue: Family & Athlete
        </OButton>
      </div>
    </div>
  );
}

// ── Step 2: Family & Athlete ───────────────────────────────────────────────

function FamilyStep({
  form,
  setForm,
  selectedOffering,
  locations,
  existingFamily,
  setExistingFamily,
  customerMode,
  onCustomerModeChange,
  selectedContact,
  onSelectContact,
  onClearContact,
  onSelectAthlete,
  loadingInitialContact,
  initialContactError,
  onBack,
  onNext,
}: {
  form: EnrollFormData;
  setForm: React.Dispatch<React.SetStateAction<EnrollFormData>>;
  selectedOffering: EnrollmentOffering | null;
  locations: Location[];
  existingFamily: ExistingFamilySummary | null;
  setExistingFamily: React.Dispatch<React.SetStateAction<ExistingFamilySummary | null>>;
  customerMode: CustomerEntryMode;
  onCustomerModeChange: (next: CustomerEntryMode) => void;
  selectedContact: EnrollContactOption | null;
  onSelectContact: (contact: EnrollContactOption) => void;
  onClearContact: () => void;
  onSelectAthlete: (athlete: EnrollContactAthlete | null) => void;
  loadingInitialContact: boolean;
  initialContactError: string | null;
  onBack: () => void;
  onNext: () => void;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [checkingEmail, setCheckingEmail] = useState(false);
  const [duplicateMatch, setDuplicateMatch] = useState<EnrollContactOption | null>(null);

  const selectedLocation = locations.find((l) => l.id === form.locationId) ?? locations[0] ?? null;
  const isFreeOffering = selectedOffering?.billingType === 'free' || selectedOffering?.amountCents === 0;
  const locationStripeReady = isFreeOffering || selectedLocation?.stripe_onboarding_status === 'connected';
  const hasLocationSelected = Boolean(selectedLocation?.id);
  const nextBlocked = !hasLocationSelected || !locationStripeReady;

  const todayIso = getTodayIsoDate();

  // Context-aware labels adapted to selected offering
  const isTeamCage = selectedOffering?.offeringType === 'cage_rental' && selectedOffering.rentalType === 'team';
  const isIndividualCage = selectedOffering?.offeringType === 'cage_rental' && selectedOffering.rentalType === 'individual';
  const contactSectionTitle = isTeamCage
    ? 'Contact / Coach'
    : isIndividualCage
    ? 'Primary Contact'
    : 'Parent / Guardian';
  const athleteSectionTitle = isTeamCage
    ? 'Athlete / Team Contact'
    : isIndividualCage
    ? 'Athlete / Renter'
    : 'Athlete';

  const validate = () => {
    const e = validateFamilyStep({
      parentFirstName: form.parentFirstName,
      parentLastName: form.parentLastName,
      parentEmail: form.parentEmail,
      kidFirstName: form.kidFirstName,
      locationId: form.locationId,
      requireLocation: locations.length > 1,
    });
    const bdayCheck = validateAthleteBirthday(form.kidBirthday);
    if (!bdayCheck.ok) e.kidBirthday = bdayCheck.error;
    const sportCheck = validateAthleteSport(form.kidSport);
    if (!sportCheck.ok) e.kidSport = sportCheck.error;
    return e;
  };

  const lookupEmail = useCallback(
    async (emailValue: string): Promise<{ ok: boolean; error?: string }> => {
      const trimmed = emailValue.trim();
      if (!trimmed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
        return { ok: false, error: 'Invalid email' };
      }
      setCheckingEmail(true);
      try {
        const res = await fetch('/api/owner/enroll/check-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: trimmed,
            phone: form.parentPhone.trim() || undefined,
            allow_existing: true,
            offering_type: form.offeringType || undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          available?: boolean;
          existing_family?: ExistingFamilySummary | null;
          existing_contact?: EnrollContactOption | null;
          error?: string;
        };
        if (!res.ok || !data.available) {
          setExistingFamily(null);
          setDuplicateMatch(null);
          setForm((prev) => ({ ...prev, existingFamilyId: null, existingKidId: null }));
          return { ok: false, error: data.error ?? 'Could not verify this email address. Please try again.' };
        }
        const matched = data.existing_family ?? null;
        const matchedContact = data.existing_contact ?? null;

        // In "Add New Contact" mode, surface a clear warning and let staff choose
        // to select the existing contact instead of silently merging records.
        if (customerMode === 'new') {
          setDuplicateMatch(matchedContact);
          setExistingFamily(null);
          return { ok: true };
        }

        setDuplicateMatch(null);
        setExistingFamily(matched);
        if (matched) {
          setForm((prev) => ({
            ...prev,
            existingFamilyId: matched.id,
            crmContactId: prev.crmContactId || `family:${matched.id}`,
            parentFirstName: prev.parentFirstName.trim() ? prev.parentFirstName : matched.parent_first_name,
            parentLastName: prev.parentLastName.trim() ? prev.parentLastName : matched.parent_last_name,
            parentPhone: prev.parentPhone.trim() ? prev.parentPhone : matched.parent_phone,
            locationId: prev.locationId || matched.primary_location_id || '',
          }));
        } else if (!selectedContact) {
          setForm((prev) => ({ ...prev, existingFamilyId: null, existingKidId: null }));
        }
        return { ok: true };
      } catch {
        return {
          ok: false,
          error: 'Could not verify this email address. Please check your connection and try again.',
        };
      } finally {
        setCheckingEmail(false);
      }
    },
    [customerMode, form.offeringType, form.parentPhone, selectedContact, setExistingFamily, setForm],
  );

  const handleNext = async () => {
    const e = validate();
    if (Object.keys(e).length > 0) {
      setErrors(e);
      return;
    }

    const emailRes = await lookupEmail(form.parentEmail);
    if (!emailRes.ok) {
      setErrors((prev) => ({ ...prev, parentEmail: emailRes.error ?? 'Invalid email' }));
      return;
    }
    onNext();
  };

  const f = (field: keyof EnrollFormData) => ({
    value: (form[field] ?? '') as string,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      const val = e.target.value;
      setForm((prev) => ({
        ...prev,
        [field]: val,
        ...(field === 'parentEmail' ? { existingFamilyId: null, existingKidId: null } : {}),
        ...(field === 'kidFirstName' || field === 'kidLastName' ? { existingKidId: null } : {}),
      }));
      if (field === 'parentEmail') setExistingFamily(null);
      if (errors[field]) setErrors((prev) => ({ ...prev, [field]: '' }));
    },
  });

  return (
    <div>
      <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
        Family & Athlete
      </h2>
      <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 18 }}>
        Select an existing lead or customer from Contacts, or add a new contact for{' '}
        <strong style={{ color: brand.gold }}>{selectedOffering?.name ?? 'this offering'}</strong>.
      </p>

      {/* Customer Information: Select Existing Contact (primary) vs Add New Contact */}
      <CustomerContactSelector
        mode={customerMode}
        onModeChange={(next) => {
          setDuplicateMatch(null);
          onCustomerModeChange(next);
        }}
        locationId={form.locationId}
        selectedContact={selectedContact}
        selectedKidId={form.existingKidId}
        onSelectContact={(contact) => {
          setDuplicateMatch(null);
          setErrors({});
          onSelectContact(contact);
        }}
        onClearContact={() => {
          setDuplicateMatch(null);
          onClearContact();
        }}
        onSelectAthlete={(athlete) => {
          setErrors((prev) => ({ ...prev, kidFirstName: '', kidBirthday: '', kidSport: '' }));
          onSelectAthlete(athlete);
        }}
        duplicateMatch={duplicateMatch}
        onUseDuplicateMatch={(contact) => {
          setDuplicateMatch(null);
          onCustomerModeChange('existing');
          onSelectContact(contact);
        }}
        loadingInitialContact={loadingInitialContact}
        initialContactError={initialContactError}
      />

      {/* Stripe readiness alert for the active application-wide location */}
      {hasLocationSelected && !locationStripeReady && (
        <div style={{ marginBottom: 20 }}>
          <div
            role="alert"
            style={{
              padding: '12px 16px',
              background: '#2d1a00',
              border: '1px solid #b45309',
              borderRadius: 8,
              fontSize: 13,
              color: '#fbbf24',
              lineHeight: 1.5,
            }}
          >
            <strong>No Stripe account connected for {selectedLocation?.name ?? 'this location'}.</strong> Paid enrollments require Stripe setup first.{' '}
            <a
              href="/owner/payments"
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: '#fbbf24', fontWeight: 700, textDecoration: 'underline' }}
            >
              Go to Payments →
            </a>
          </div>
        </div>
      )}

      {/* Existing customer reuse banner (shown only when matched by email without Contact Selector) */}
      {existingFamily && !selectedContact && (
        <div
          role="status"
          style={{
            marginBottom: 20,
            padding: '12px 16px',
            borderRadius: 10,
            background: withAlpha(brand.gold, '14'),
            border: `1px solid ${brand.goldDeep}`,
            fontSize: 13,
            color: brand.textLight,
          }}
        >
          <div style={{ fontWeight: 700, color: brand.gold, marginBottom: 4 }}>
            Existing customer matched: {existingFamily.parent_first_name} {existingFamily.parent_last_name}
          </div>
          <div style={{ fontSize: 12, color: brand.textMuted }}>
            We will reuse this family profile instead of creating a duplicate account.
          </div>
          {existingFamily.kids.length > 0 && (
            <div style={{ marginTop: 10, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: brand.textMuted, textTransform: 'uppercase' }}>
                Select existing athlete:
              </span>
              {existingFamily.kids.map((kid) => {
                const isPicked = form.existingKidId === kid.id;
                return (
                  <button
                    key={kid.id}
                    type="button"
                    onClick={() => {
                      setForm((prev) => ({
                        ...prev,
                        existingKidId: kid.id,
                        kidFirstName: kid.first_name,
                        kidLastName: kid.last_name ?? '',
                        kidBirthday: kid.birthday ?? '',
                        kidSport: kid.sport_type ?? '',
                        ageGroup: kid.age_group ?? '',
                      }));
                      setErrors((prev) => ({ ...prev, kidFirstName: '', kidBirthday: '', kidSport: '' }));
                    }}
                    style={{
                      padding: '5px 10px',
                      borderRadius: 999,
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                      border: `1px solid ${isPicked ? brand.gold : brand.border}`,
                      background: isPicked ? brand.gold : brand.darker,
                      color: isPicked ? brand.dark : brand.text,
                    }}
                  >
                    {kid.first_name} {kid.last_name ?? ''}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    existingKidId: null,
                    kidFirstName: '',
                    kidLastName: '',
                    kidBirthday: '',
                    kidSport: '',
                    ageGroup: '',
                  }))
                }
                style={{
                  padding: '5px 10px',
                  borderRadius: 999,
                  fontSize: 12,
                  cursor: 'pointer',
                  border: `1px dashed ${brand.border}`,
                  background: 'transparent',
                  color: brand.textMuted,
                }}
              >
                + New athlete
              </button>
            </div>
          )}
        </div>
      )}

      {/* Contact section */}
      <div style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 12 }}>
          {contactSectionTitle}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          <div style={fieldWrap}>
            <label htmlFor="parent-first-name" style={labelStyle}>First Name *</label>
            <input
              id="parent-first-name"
              aria-invalid={!!errors.parentFirstName}
              style={{ ...inputStyle, borderColor: errors.parentFirstName ? brand.danger : brand.border }}
              placeholder="Carlos"
              {...f('parentFirstName')}
            />
            {errors.parentFirstName && <div role="alert" style={errorStyle}>{errors.parentFirstName}</div>}
          </div>
          <div style={fieldWrap}>
            <label htmlFor="parent-last-name" style={labelStyle}>Last Name *</label>
            <input
              id="parent-last-name"
              aria-invalid={!!errors.parentLastName}
              style={{ ...inputStyle, borderColor: errors.parentLastName ? brand.danger : brand.border }}
              placeholder="Martinez"
              {...f('parentLastName')}
            />
            {errors.parentLastName && <div role="alert" style={errorStyle}>{errors.parentLastName}</div>}
          </div>
          <div style={fieldWrap}>
            <label htmlFor="parent-email" style={labelStyle}>Email *</label>
            <input
              id="parent-email"
              type="email"
              aria-invalid={!!errors.parentEmail}
              style={{ ...inputStyle, borderColor: errors.parentEmail ? brand.danger : brand.border }}
              placeholder="carlos@email.com"
              {...f('parentEmail')}
              onBlur={() => {
                if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.parentEmail.trim())) {
                  void lookupEmail(form.parentEmail);
                }
              }}
            />
            {errors.parentEmail && <div role="alert" style={errorStyle}>{errors.parentEmail}</div>}
          </div>
          <div style={fieldWrap}>
            <label htmlFor="parent-phone" style={labelStyle}>Phone</label>
            <input id="parent-phone" type="tel" style={inputStyle} placeholder="(555) 555-5555" {...f('parentPhone')} />
          </div>
        </div>
      </div>

      {/* Athlete section */}
      <div>
        <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 12 }}>
          {athleteSectionTitle}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
          <div style={fieldWrap}>
            <label htmlFor="kid-first-name" style={labelStyle}>First Name *</label>
            <input
              id="kid-first-name"
              aria-invalid={!!errors.kidFirstName}
              style={{ ...inputStyle, borderColor: errors.kidFirstName ? brand.danger : brand.border }}
              placeholder="Jake"
              {...f('kidFirstName')}
            />
            {errors.kidFirstName && <div role="alert" style={errorStyle}>{errors.kidFirstName}</div>}
          </div>
          <div style={fieldWrap}>
            <label htmlFor="kid-last-name" style={labelStyle}>Last Name</label>
            <input id="kid-last-name" style={inputStyle} placeholder="Martinez" {...f('kidLastName')} />
          </div>
          <div style={fieldWrap}>
            <label htmlFor="kid-birthday" style={labelStyle}>Birthday</label>
            <input
              id="kid-birthday"
              type="date"
              max={todayIso}
              aria-invalid={!!errors.kidBirthday}
              style={{ ...inputStyle, borderColor: errors.kidBirthday ? brand.danger : brand.border }}
              value={form.kidBirthday}
              onChange={(e) => {
                const nextBirthday = e.target.value;
                const bdayCheck = validateAthleteBirthday(nextBirthday);
                const derivedAge =
                  bdayCheck.ok && bdayCheck.value ? deriveAgeGroupFromBirthday(bdayCheck.value) : null;
                setForm((prev) => ({
                  ...prev,
                  kidBirthday: nextBirthday,
                  ...(derivedAge ? { ageGroup: derivedAge } : {}),
                }));
                if (!bdayCheck.ok) {
                  setErrors((prev) => ({ ...prev, kidBirthday: bdayCheck.error }));
                } else if (errors.kidBirthday) {
                  setErrors((prev) => ({ ...prev, kidBirthday: '' }));
                }
              }}
            />
            {errors.kidBirthday && <div role="alert" style={errorStyle}>{errors.kidBirthday}</div>}
          </div>
          <div style={fieldWrap}>
            <label htmlFor="kid-sport" style={labelStyle}>Sport</label>
            <select
              id="kid-sport"
              aria-invalid={!!errors.kidSport}
              style={{ ...inputStyle, appearance: 'auto', borderColor: errors.kidSport ? brand.danger : brand.border }}
              {...f('kidSport')}
            >
              <option value="">Select…</option>
              {SPORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            {errors.kidSport && <div role="alert" style={errorStyle}>{errors.kidSport}</div>}
          </div>
          <div style={fieldWrap}>
            <label htmlFor="kid-age-group" style={labelStyle}>Age Group</label>
            <select id="kid-age-group" style={{ ...inputStyle, appearance: 'auto' }} {...f('ageGroup')}>
              <option value="">Select…</option>
              {AGE_GROUP_OPTIONS.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginTop: 8, flexWrap: 'wrap' }}>
        <OButton variant="secondary" icon={ChevronLeft} onClick={onBack} disabled={checkingEmail}>
          Back
        </OButton>
        <OButton
          variant="gold"
          icon={ChevronRight}
          onClick={handleNext}
          disabled={nextBlocked || checkingEmail}
          loading={checkingEmail}
        >
          {checkingEmail ? 'Checking Customer…' : 'Continue: Review Selection'}
        </OButton>
      </div>
    </div>
  );
}

// ── Step 3: Review Selection ───────────────────────────────────────────────

function ReviewStep({
  form,
  selectedOffering,
  selectedLocation,
  selectedCampSession,
  existingFamily,
  onEditOffering,
  onEditFamily,
  onBack,
  onNext,
}: {
  form: EnrollFormData;
  selectedOffering: EnrollmentOffering | null;
  selectedLocation: Location | null;
  selectedCampSession: CampSessionOption | null;
  existingFamily: ExistingFamilySummary | null;
  onEditOffering: () => void;
  onEditFamily: () => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const offeringTypeLabel = selectedOffering
    ? getOfferingTypeMeta(selectedOffering.offeringType).label
    : '—';

  const rowStyle: React.CSSProperties = {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 16,
    padding: '11px 0',
    borderBottom: `1px solid ${brand.border}`,
    fontSize: 13,
  };

  return (
    <div>
      <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
        Review Selection
      </h2>
      <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 20 }}>
        Confirm the offering, customer details, pricing, and billing terms before signing the agreement.
      </p>

      <div
        style={{
          background: brand.darker,
          border: `1px solid ${brand.border}`,
          borderRadius: 12,
          padding: '18px 20px',
          marginBottom: 20,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: brand.gold, letterSpacing: 0.7, textTransform: 'uppercase' }}>
            Offering Details
          </div>
          <button
            type="button"
            onClick={onEditOffering}
            style={{
              background: 'none',
              border: 'none',
              color: brand.gold,
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              textDecoration: 'underline',
              padding: 0,
            }}
          >
            Edit Offering
          </button>
        </div>

        <div style={rowStyle}>
          <span style={{ color: brand.textMuted }}>Location</span>
          <strong style={{ color: brand.text, textAlign: 'right' }}>{selectedLocation?.name ?? 'Default Location'}</strong>
        </div>
        <div style={rowStyle}>
          <span style={{ color: brand.textMuted }}>Offering Type</span>
          <strong style={{ color: brand.text, textAlign: 'right' }}>{offeringTypeLabel}</strong>
        </div>
        <div style={rowStyle}>
          <span style={{ color: brand.textMuted }}>Selected Option</span>
          <strong style={{ color: brand.gold, textAlign: 'right' }}>
            {selectedOffering?.name ?? '—'}
            {selectedCampSession ? ` — ${selectedCampSession.name}` : ''}
          </strong>
        </div>
        <div style={rowStyle}>
          <span style={{ color: brand.textMuted }}>Price</span>
          <strong style={{ fontFamily: fonts.display, fontSize: 18, color: brand.gold, textAlign: 'right' }}>
            {selectedOffering ? formatOfferingPrice(selectedOffering) : '—'}
          </strong>
        </div>
        {selectedOffering && (selectedOffering.lessonsPerMonth || selectedOffering.lessonCount) && (
          <div style={rowStyle}>
            <span style={{color:brand.textMuted}}>{selectedOffering.lessonsPerMonth ? 'Monthly lessons' : 'Lesson credits'}</span>
            <strong>{selectedOffering.lessonsPerMonth ?? selectedOffering.lessonCount}</strong>
          </div>
        )}
        <div style={{ ...rowStyle, borderBottom: selectedOffering?.benefits.length ? `1px solid ${brand.border}` : 'none' }}>
          <span style={{ color: brand.textMuted }}>Billing Type</span>
          <strong style={{ color: brand.text, textAlign: 'right' }}>
            {selectedOffering ? getBillingTypeLabel(selectedOffering.billingType) : '—'}
          </strong>
        </div>

        {selectedOffering && selectedOffering.benefits.length > 0 && (
          <div style={{ paddingTop: 12 }}>
            <div style={{ fontSize: 12, color: brand.textMuted, marginBottom: 6 }}>Included Benefits</div>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: brand.textLight, lineHeight: 1.6 }}>
              {selectedOffering.benefits.map((b,i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div
        style={{
          background: brand.darker,
          border: `1px solid ${brand.border}`,
          borderRadius: 12,
          padding: '18px 20px',
          marginBottom: 24,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: brand.gold, letterSpacing: 0.7, textTransform: 'uppercase' }}>
            Customer & Athlete
          </div>
          <button
            type="button"
            onClick={onEditFamily}
            style={{
              background: 'none',
              border: 'none',
              color: brand.gold,
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              textDecoration: 'underline',
              padding: 0,
            }}
          >
            Edit Details
          </button>
        </div>

        <div style={rowStyle}>
          <span style={{ color: brand.textMuted }}>Customer</span>
          <div style={{ textAlign: 'right' }}>
            <strong style={{ color: brand.text }}>
              {form.parentFirstName} {form.parentLastName}
            </strong>
            {existingFamily && (
              <div style={{ fontSize: 11, color: brand.gold, marginTop: 2 }}>
                Existing profile — will reuse
              </div>
            )}
            <div style={{ fontSize: 12, color: brand.textMuted }}>
              {form.parentEmail}
              {form.parentPhone ? ` · ${form.parentPhone}` : ''}
            </div>
          </div>
        </div>
        <div style={{ ...rowStyle, borderBottom: 'none' }}>
          <span style={{ color: brand.textMuted }}>Athlete</span>
          <div style={{ textAlign: 'right' }}>
            <strong style={{ color: brand.text }}>
              {form.kidFirstName}
              {form.kidLastName ? ` ${form.kidLastName}` : ''}
            </strong>
            {(form.ageGroup || form.kidSport) && (
              <div style={{ fontSize: 12, color: brand.textMuted }}>
                {[form.ageGroup, form.kidSport].filter(Boolean).join(' · ')}
              </div>
            )}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <OButton variant="secondary" icon={ChevronLeft} onClick={onBack}>
          Back
        </OButton>
        <OButton variant="gold" icon={ChevronRight} onClick={onNext} disabled={!selectedOffering}>
          Continue: Agreement
        </OButton>
      </div>
    </div>
  );
}

// ── Step 4: Agreement + Signature ──────────────────────────────────────────

function AgreementStep({
  waiver,
  selectedOffering,
  onBack,
  onNext,
}: {
  waiver: Waiver | null;
  selectedOffering: EnrollmentOffering | null;
  onNext: (signatureDataUrl: string) => Promise<void>;
  onBack: () => void;
}) {
  const sigCanvasRef = useRef<SignatureCanvasType | null>(null);
  const [hasInk, setHasInk] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const offeringTypeLabel = selectedOffering
    ? getOfferingTypeMeta(selectedOffering.offeringType).label
    : 'this offering';

  const handleClear = useCallback(() => {
    sigCanvasRef.current?.clear();
    setHasInk(false);
  }, []);

  const handleStroke = useCallback(() => {
    if (!hasInk) setHasInk(true);
  }, [hasInk]);

  const handleSign = useCallback(async () => {
    if (!hasInk || !sigCanvasRef.current) return;
    setSubmitting(true);
    const dataUrl = sigCanvasRef.current.toDataURL('image/png');
    try {
      await onNext(dataUrl);
    } finally {
      setSubmitting(false);
    }
  }, [hasInk, onNext]);

  if (!waiver) {
    return (
      <div>
        <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 16 }}>
          Agreement
        </h2>
        <div
          role="alert"
          style={{
            padding: '18px 20px',
            background: brand.dangerBg,
            borderRadius: 8,
            color: brand.danger,
            fontSize: 13,
            lineHeight: 1.6,
          }}
        >
          No active agreement or liability waiver is configured for <strong>{offeringTypeLabel}</strong> at this facility.
          Please configure an active waiver in admin settings before completing enrollment.
        </div>
        <div style={{ marginTop: 24 }}>
          <OButton variant="secondary" icon={ChevronLeft} onClick={onBack}>
            Back
          </OButton>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
        Liability Agreement
      </h2>
      <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 16 }}>
        Version {waiver.version} · Effective {waiver.effective_date} — Required for{' '}
        <strong style={{ color: brand.text }}>{selectedOffering?.name ?? offeringTypeLabel}</strong>. Have the signer read and sign below.
      </p>

      {/* Scrollable waiver body */}
      <div
        tabIndex={0}
        aria-label="Liability waiver text"
        style={{
          height: 260,
          overflowY: 'auto',
          background: brand.darker,
          border: `1px solid ${brand.border}`,
          borderRadius: 8,
          padding: '16px 20px',
          marginBottom: 20,
        }}
      >
        <pre
          style={{
            fontFamily: fonts.body,
            fontSize: 12,
            color: brand.textLight,
            lineHeight: 1.7,
            whiteSpace: 'pre-wrap',
            margin: 0,
          }}
        >
          {waiver.body_text}
        </pre>
      </div>

      {/* Signature pad */}
      <div style={{ marginBottom: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
            Digital Signature *
          </div>
          {hasInk && (
            <button
              type="button"
              onClick={handleClear}
              style={{
                background: 'none',
                border: 'none',
                color: brand.textMuted,
                cursor: 'pointer',
                fontSize: 12,
                display: 'flex',
                alignItems: 'center',
                gap: 4,
                padding: '2px 4px',
              }}
            >
              <RotateCcw size={12} aria-hidden="true" /> Clear
            </button>
          )}
        </div>
        <div
          aria-label="Signature canvas"
          style={{
            border: `2px solid ${hasInk ? brand.gold : brand.border}`,
            borderRadius: 8,
            background: brand.darkest,
            overflow: 'hidden',
            cursor: 'crosshair',
            transition: 'border-color 0.2s',
            minHeight: 160,
          }}
        >
          <SignatureCanvas
            ref={sigCanvasRef}
            penColor={resolveColor(brand.gold)}
            canvasProps={{
              width: 700,
              height: 160,
              style: { width: '100%', height: 160, display: 'block' },
            }}
            onEnd={handleStroke}
          />
        </div>
        {!hasInk && (
          <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 6, textAlign: 'center' }}>
            Sign above using a finger, stylus, or mouse to enable continuing
          </div>
        )}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <OButton variant="secondary" icon={ChevronLeft} onClick={onBack} disabled={submitting}>
          Back
        </OButton>
        <OButton variant="gold" icon={ChevronRight} onClick={handleSign} disabled={!hasInk || submitting}>
          {submitting ? 'Saving…' : 'I Agree & Sign'}
        </OButton>
      </div>
    </div>
  );
}

// ── Step 5: Payment ────────────────────────────────────────────────────────

function PaymentStep({
  form,
  summary,
  stripePublishableKey,
  enrollmentIds,
  onSuccess,
  onBack,
}: {
  form: EnrollFormData;
  summary: PaymentSummaryItem | null;
  stripePublishableKey: string | null;
  enrollmentIds: { familyId: string; kidId: string; membershipId: string; crmContactId?: string | null } | null;
  onSuccess: (scheduled?: ScheduledEnrollmentNotice) => void;
  onBack: () => void;
}) {
  const isFree = summary?.billingType === 'free' || summary?.amountCents === 0;
  const isRecurring = !isFree && (summary?.billingType === 'recurring' || summary?.planType === 'eft');

  // Recurring EFT future-dated first payment config
  const [futureFirstChargeEnabled, setFutureFirstChargeEnabled] = useState(false);
  const [firstChargeDateInput, setFirstChargeDateInput] = useState('');
  const [configErrors, setConfigErrors] = useState<{ firstChargeDate?: string }>({});
  const [eftFirstChargeDate, setEftFirstChargeDate] = useState<string | null>(null);

  // Stripe & completion state
  const [phase, setPhase] = useState<'configure' | 'payment'>(isRecurring ? 'configure' : 'payment');
  const [stripePromise, setStripePromise] = useState<Promise<Stripe | null> | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [intentType, setIntentType] = useState<'setup' | 'payment'>(isRecurring ? 'setup' : 'payment');
  const [connectedAccountId, setConnectedAccountId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completingFree, setCompletingFree] = useState(false);

  const initializePayment = useCallback(
    async (opts: { firstChargeDate?: string }) => {
      if (!stripePublishableKey) {
        setError('Stripe is not configured for this tenant. Contact support to set up payment processing.');
        setLoading(false);
        return;
      }
      if (!enrollmentIds?.membershipId) {
        setError('Enrollment data missing. Please go back and try again.');
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);

      const body: Record<string, unknown> = {
        membership_id: enrollmentIds.membershipId,
        customer_email: form.parentEmail,
        customer_name: `${form.parentFirstName} ${form.parentLastName}`.trim(),
      };
      if (opts.firstChargeDate) body.first_charge_date = opts.firstChargeDate;

      try {
        const r = await fetch('/api/owner/enroll/setup-intent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = (await r.json()) as {
          client_secret?: string;
          intent_type?: string;
          connected_account_id?: string;
          first_charge_date?: string | null;
          error?: string;
        };
        if (!r.ok || data.error || !data.client_secret) {
          setError(data.error ?? 'Could not initialize payment. Please try again.');
          setLoading(false);
          return;
        }
        setClientSecret(data.client_secret);
        setIntentType(data.intent_type === 'payment' ? 'payment' : 'setup');
        setConnectedAccountId(data.connected_account_id ?? null);
        setEftFirstChargeDate(data.first_charge_date ?? null);
        const stripeOpts = data.connected_account_id
          ? { stripeAccount: data.connected_account_id }
          : undefined;
        setStripePromise(
          import('@stripe/stripe-js').then((m) => m.loadStripe(stripePublishableKey, stripeOpts)),
        );
        setPhase('payment');
        setLoading(false);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      }
    },
    [
      stripePublishableKey,
      enrollmentIds?.membershipId,
      form.parentEmail,
      form.parentFirstName,
      form.parentLastName,
    ],
  );

  // For paid one-time offerings (Cage Rental, Camps & Clinics, paid Packages),
  // immediately initialize the one-time PaymentIntent (no autopay/subscription config).
  useEffect(() => {
    if (!isFree && !isRecurring && !clientSecret && !loading && !error) {
      void initializePayment({});
    }
  }, [isFree, isRecurring, clientSecret, loading, error, initializePayment]);

  const handleCompleteFree = async () => {
    if (!enrollmentIds) return;
    setCompletingFree(true);
    setError(null);
    try {
      const res = await fetch('/api/owner/enroll/attach-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          family_id: enrollmentIds.familyId,
          membership_id: enrollmentIds.membershipId,
          free_completion: true,
          ...(enrollmentIds.crmContactId ? { crm_contact_id: enrollmentIds.crmContactId } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        activated?: boolean;
        error?: string;
      };
      if (!res.ok || !data.activated) {
        setError(data.error ?? 'Could not complete complimentary enrollment. Please try again.');
        setCompletingFree(false);
        return;
      }
      onSuccess();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not complete enrollment.');
      setCompletingFree(false);
    }
  };

  // ── Case A: $0.00 Free Package (Complimentary / Referral Lesson) ─────────
  if (isFree) {
    return (
      <div>
        <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
          Complete Enrollment
        </h2>
        <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 20 }}>
          No payment card is required for this $0.00 package. Confirm below to activate the lesson credit.
        </p>

        <div
          style={{
            background: brand.successBg,
            border: `1px solid ${brand.success}`,
            borderRadius: 10,
            padding: '16px 18px',
            marginBottom: 20,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Sparkles size={20} color={brand.success} aria-hidden="true" />
            <div>
              <div style={{ fontSize: 14, fontWeight: 700, color: brand.text }}>{summary?.name}</div>
              <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
                No Payment Required · Credit will be added immediately
              </div>
            </div>
          </div>
          <div style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.success }}>
            $0.00
          </div>
        </div>

        {error && (
          <div role="alert" style={{ padding: '12px 14px', background: brand.dangerBg, borderRadius: 8, color: brand.danger, fontSize: 13, marginBottom: 16 }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <OButton variant="secondary" icon={ChevronLeft} onClick={onBack} disabled={completingFree}>
            Back
          </OButton>
          <OButton variant="gold" icon={CheckCircle} onClick={handleCompleteFree} disabled={completingFree} loading={completingFree}>
            {completingFree ? 'Completing…' : 'Complete Enrollment'}
          </OButton>
        </div>
      </div>
    );
  }

  // ── Case B: Recurring Membership Configure Phase (future-dated first payment) ──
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

  const handleRecurringConfigNext = () => {
    if (futureFirstChargeEnabled) {
      const errs: { firstChargeDate?: string } = {};
      if (!firstChargeDateInput) {
        errs.firstChargeDate = 'Select a first charge date';
      } else {
        const d = new Date(firstChargeDateInput + 'T00:00:00Z');
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        const diff = Math.round((d.getTime() - today.getTime()) / 86400000);
        if (diff < 1) errs.firstChargeDate = 'First charge date must be at least tomorrow';
        else if (diff > 90) errs.firstChargeDate = 'First charge date cannot be more than 90 days out';
      }
      if (Object.keys(errs).length > 0) {
        setConfigErrors(errs);
        return;
      }
      void initializePayment({ firstChargeDate: firstChargeDateInput });
      return;
    }
    void initializePayment({});
  };

  if (isRecurring && phase === 'configure') {
    const totalCents = summary?.amountCents ?? 0;
    return (
      <div>
        <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 4 }}>
          Payment
        </h2>
        <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 20 }}>
          Save a card for recurring monthly billing. Optionally schedule the first monthly charge for a future date.
        </p>

        <div
          style={{
            background: `${withAlpha(brand.gold, '14')}`,
            border: `1px solid ${brand.goldDeep}`,
            borderRadius: 8,
            padding: '12px 16px',
            marginBottom: 24,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: brand.gold }}>{summary?.name}</div>
            <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>Recurring monthly billing</div>
          </div>
          <div style={{ fontFamily: fonts.display, fontSize: 20, fontWeight: 700, color: brand.gold, whiteSpace: 'nowrap' }}>
            ${(totalCents / 100).toFixed(2)}
            <span style={{ fontSize: 12, fontWeight: 400, color: brand.textMuted }}>/mo</span>
          </div>
        </div>

        {/* Future-date first payment toggle */}
        <div
          style={{
            background: brand.surface,
            border: `1px solid ${futureFirstChargeEnabled ? brand.gold : brand.border}`,
            borderRadius: 10,
            padding: '16px 18px',
            marginBottom: 20,
            transition: 'border-color 0.2s',
          }}
        >
          <button
            type="button"
            role="switch"
            aria-checked={futureFirstChargeEnabled}
            onClick={() => {
              setFutureFirstChargeEnabled((v) => !v);
              setConfigErrors({});
            }}
            style={{
              width: '100%',
              background: 'none',
              border: 'none',
              padding: 0,
              textAlign: 'left',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              cursor: 'pointer',
            }}
          >
            <div>
              <div style={{ fontSize: 14, fontWeight: 700, color: futureFirstChargeEnabled ? brand.gold : brand.text }}>
                Future-date first payment
              </div>
              <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
                Membership starts today so the athlete can book right away. Card is saved today and charged on the chosen date.
              </div>
            </div>
            <div
              aria-hidden="true"
              style={{
                width: 44,
                height: 24,
                borderRadius: 12,
                flexShrink: 0,
                marginLeft: 16,
                background: futureFirstChargeEnabled ? brand.gold : brand.border,
                position: 'relative',
                transition: 'background 0.2s',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  top: 3,
                  left: futureFirstChargeEnabled ? 23 : 3,
                  width: 18,
                  height: 18,
                  borderRadius: 9,
                  background: futureFirstChargeEnabled ? brand.dark : brand.textMuted,
                  transition: 'left 0.2s',
                }}
              />
            </div>
          </button>

          {futureFirstChargeEnabled && (
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: `1px solid ${brand.border}` }}>
              <div style={{ maxWidth: 260 }}>
                <label htmlFor="first-charge-date" style={labelStyle}>First charge date *</label>
                <input
                  id="first-charge-date"
                  type="date"
                  min={minDate}
                  max={maxDate}
                  value={firstChargeDateInput}
                  onChange={(e) => {
                    setFirstChargeDateInput(e.target.value);
                    setConfigErrors({});
                  }}
                  style={{ ...inputStyle, borderColor: configErrors.firstChargeDate ? brand.danger : brand.border }}
                />
                {configErrors.firstChargeDate && (
                  <div role="alert" style={errorStyle}>{configErrors.firstChargeDate}</div>
                )}
              </div>
              {firstChargeDateInput && (
                <div
                  style={{
                    marginTop: 12,
                    padding: '10px 14px',
                    background: `${withAlpha(brand.gold, '14')}`,
                    borderRadius: 8,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 12,
                    border: `1px solid ${brand.goldDeep}`,
                  }}
                >
                  <div style={{ fontSize: 12, color: brand.textMuted, lineHeight: 1.5 }}>
                    Membership activates <strong style={{ color: brand.text }}>today</strong>. First monthly invoice bills on{' '}
                    <strong style={{ color: brand.gold }}>{firstChargeDateInput}</strong> (no proration).
                  </div>
                  <div style={{ fontFamily: fonts.display, fontSize: 16, fontWeight: 700, color: brand.gold, whiteSpace: 'nowrap' }}>
                    ${(totalCents / 100).toFixed(2)}/mo
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {loading && (
          <div role="status" style={{ color: brand.textMuted, fontSize: 13, textAlign: 'center', padding: '8px 0', marginBottom: 12 }}>
            Initializing secure payment…
          </div>
        )}
        {error && (
          <div role="alert" style={{ padding: '12px 14px', background: brand.dangerBg, borderRadius: 8, color: brand.danger, fontSize: 13, marginBottom: 16 }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <OButton variant="secondary" icon={ChevronLeft} onClick={onBack} disabled={loading}>
            Back
          </OButton>
          <OButton variant="gold" icon={ChevronRight} onClick={handleRecurringConfigNext} disabled={loading}>
            {loading ? 'Initializing…' : 'Proceed to Payment'}
          </OButton>
        </div>
      </div>
    );
  }

  // ── Case C: Stripe Payment Phase (One-Time PaymentIntent OR Recurring SetupIntent) ──
  if (loading) {
    return (
      <div>
        <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 24 }}>
          Payment
        </h2>
        <div role="status" style={{ textAlign: 'center', padding: '32px 0' }}>
          <GlassInlineLoading label="Initializing secure payment…" />
        </div>
      </div>
    );
  }

  if (error) {
    const isStripeNotConfigured = error.includes('Stripe account not configured');
    return (
      <div>
        <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 16 }}>
          Payment
        </h2>
        <div role="alert" style={{ padding: '14px 16px', background: brand.dangerBg, borderRadius: 8, color: brand.danger, fontSize: 13, marginBottom: 20 }}>
          <div>{error}</div>
          {isStripeNotConfigured && (
            <div style={{ marginTop: 10, fontSize: 12 }}>
              Go to{' '}
              <a href="/owner/payments" target="_blank" rel="noopener noreferrer" style={{ color: brand.danger, fontWeight: 700, textDecoration: 'underline' }}>
                Payments settings
              </a>{' '}
              to connect a Stripe account for this location.
            </div>
          )}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <OButton
            variant="secondary"
            icon={ChevronLeft}
            onClick={() => {
              if (isRecurring) {
                setPhase('configure');
                setError(null);
              } else {
                onBack();
              }
            }}
          >
            Back
          </OButton>
          <OButton
            variant="gold"
            onClick={() => {
              setError(null);
              void initializePayment(isRecurring && eftFirstChargeDate ? { firstChargeDate: eftFirstChargeDate } : {});
            }}
          >
            Retry Payment Setup
          </OButton>
        </div>
      </div>
    );
  }

  if (!stripePromise || !clientSecret) return null;

  return (
    <div>
      <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 16 }}>
        Payment
      </h2>
      <KioskStripePayment
        stripe={stripePromise}
        appearance={{
          theme: 'night',
          variables: {
            colorPrimary: brand.gold,
            colorBackground: brand.darker,
            colorText: brand.text,
            colorDanger: brand.danger,
            borderRadius: '8px',
            fontFamily: fonts.body,
          },
        }}
        summary={summary}
        clientSecret={clientSecret}
        intentType={intentType}
        connectedAccountId={connectedAccountId}
        enrollmentIds={enrollmentIds}
        splitDepositCents={null}
        splitDueDate={null}
        deferredChargeDate={null}
        deferredAmountCents={null}
        firstChargeDate={eftFirstChargeDate}
        onSuccess={onSuccess}
        onBack={() => {
          if (isRecurring) {
            setPhase('configure');
            setClientSecret(null);
            setStripePromise(null);
          } else {
            onBack();
          }
        }}
      />
    </div>
  );
}

// ── Step 6: Confirmation Screen ────────────────────────────────────────────

function ConfirmationScreen({
  form,
  summary,
  onEnrollAnother,
  onViewMember,
  memberId,
  deferredCharge,
}: {
  form: EnrollFormData;
  summary: PaymentSummaryItem | null;
  onEnrollAnother: () => void;
  onViewMember: () => void;
  memberId: string | null;
  deferredCharge: ScheduledEnrollmentNotice | null;
}) {
  const isFutureEft = deferredCharge?.kind === 'eft_future';
  const isFree = summary?.billingType === 'free' || summary?.amountCents === 0;
  const isRecurring = summary?.billingType === 'recurring' || summary?.planType === 'eft';

  return (
    <div style={{ textAlign: 'center', padding: '32px 0' }}>
      <div
        style={{
          width: 72,
          height: 72,
          borderRadius: 36,
          background: brand.successBg,
          border: `2px solid ${brand.success}`,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          margin: '0 auto 20px',
        }}
      >
        <CheckCircle size={36} color={brand.success} strokeWidth={2} aria-hidden="true" />
      </div>
      <h2 style={{ fontFamily: fonts.display, fontSize: 28, fontWeight: 700, color: brand.text, marginBottom: 8 }}>
        {deferredCharge && !isFutureEft ? 'Card Saved!' : 'Enrollment Complete!'}
      </h2>
      <p style={{ fontSize: 15, color: brand.textLight, marginBottom: 4 }}>
        <strong style={{ color: brand.gold }}>
          {form.kidFirstName}
          {form.kidLastName ? ` ${form.kidLastName}` : ''}
        </strong>{' '}
        is now enrolled.
      </p>
      {summary && (
        <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 6 }}>
          {summary.offeringTypeLabel ? `${summary.offeringTypeLabel}: ` : ''}
          {summary.name} ·{' '}
          {isFree
            ? '$0.00 (No Payment Required)'
            : `$${(summary.amountCents / 100).toFixed(2)}${isRecurring ? '/mo recurring' : ' one-time'}`}
        </p>
      )}

      {deferredCharge ? (
        <div
          style={{
            margin: '20px auto 20px',
            maxWidth: 420,
            background: `${withAlpha(brand.gold, '14')}`,
            border: `1px solid ${brand.goldDeep}`,
            borderRadius: 10,
            padding: '16px 20px',
            textAlign: 'left',
          }}
        >
          <div style={{ fontFamily: fonts.display, fontSize: 13, fontWeight: 700, color: brand.gold, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 8 }}>
            {isFutureEft ? 'First Payment Scheduled' : 'Payment Scheduled'}
          </div>
          {isFutureEft ? (
            <p style={{ fontSize: 13, color: brand.textLight, margin: '0 0 6px', lineHeight: 1.5 }}>
              Membership is active today — {form.kidFirstName} can start booking right away. Card saved; first monthly payment of{' '}
              <strong style={{ color: brand.gold }}>${(deferredCharge.amountCents / 100).toFixed(2)}</strong> will be billed automatically on{' '}
              <strong style={{ color: brand.gold }}>{deferredCharge.chargeDate}</strong>.
            </p>
          ) : (
            <p style={{ fontSize: 13, color: brand.textLight, margin: '0 0 6px' }}>
              Card saved. Full payment of <strong style={{ color: brand.gold }}>${(deferredCharge.amountCents / 100).toFixed(2)}</strong> will be charged on{' '}
              <strong style={{ color: brand.gold }}>{deferredCharge.chargeDate}</strong>.
            </p>
          )}
          <p style={{ fontSize: 12, color: brand.textMuted, margin: 0 }}>
            A confirmation email has been sent to {form.parentEmail}.
          </p>
        </div>
      ) : (
        <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 28 }}>
          A confirmation email has been sent to <strong style={{ color: brand.text }}>{form.parentEmail}</strong>.
        </p>
      )}

      <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap', marginTop: deferredCharge ? 8 : 0 }}>
        <OButton variant="secondary" icon={UserPlus} onClick={onEnrollAnother}>
          Enroll Another
        </OButton>
        {memberId && (
          <OButton variant="gold" icon={ChevronRight} onClick={onViewMember}>
            View Member
          </OButton>
        )}
      </div>
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────

const INITIAL_FORM: EnrollFormData = {
  offeringType: '',
  offeringId: '',
  cageRentalType: '',
  cageDuration: '',
  campSessionId: '',
  parentFirstName: '',
  parentLastName: '',
  parentEmail: '',
  parentPhone: '',
  kidFirstName: '',
  kidLastName: '',
  kidBirthday: '',
  kidSport: '',
  ageGroup: '',
  planId: '',
  locationId: '',
  existingFamilyId: null,
  existingKidId: null,
  crmContactId: null,
};

export function EnrollContent({
  waiver,
  stripePublishableKey,
  locations,
  initialResume = null,
  initialContactId = null,
  initialLocationId = null,
}: Props) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(initialResume ? 5 : 1);
  const [form, setForm] = useState<EnrollFormData>(() => {
    if (initialResume) return initialResume.form;
    return {
      ...INITIAL_FORM,
      locationId: initialLocationId || '',
      crmContactId: initialContactId || null,
    };
  });
  const [offeringTypes, setOfferingTypes] = useState<readonly OfferingTypeMeta[]>(OFFERING_TYPES);
  const [offerings, setOfferings] = useState<readonly EnrollmentOffering[]>([]);
  const [revision,setRevision]=useState('');
  const [catalogError,setCatalogError]=useState(false);
  const [retryCatalog,setRetryCatalog]=useState(0);
  const [campSessions, setCampSessions] = useState<CampSessionOption[]>([]);
  const [existingFamily, setExistingFamily] = useState<ExistingFamilySummary | null>(null);
  const [customerMode, setCustomerMode] = useState<CustomerEntryMode>('existing');
  const [selectedContact, setSelectedContact] = useState<EnrollContactOption | null>(null);
  const [loadingInitialContact, setLoadingInitialContact] = useState(Boolean(initialContactId));
  const [initialContactError, setInitialContactError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [enrollmentIds, setEnrollmentIds] = useState<{
    familyId: string;
    kidId: string;
    membershipId: string;
    crmContactId?: string | null;
  } | null>(initialResume ? initialResume.enrollmentIds : null);
  const [deferredCharge, setDeferredCharge] = useState<ScheduledEnrollmentNotice | null>(null);

  const applyContactSelection = useCallback((contact: EnrollContactOption) => {
    setSelectedContact(contact);
    setCustomerMode('existing');
    const firstAthlete = contact.athletes.length === 1 ? contact.athletes[0] : null;
    if (contact.family_id) {
      setExistingFamily({
        id: contact.family_id,
        parent_first_name: contact.first_name,
        parent_last_name: contact.last_name,
        parent_email: contact.email,
        parent_phone: contact.phone,
        primary_location_id: contact.location_id,
        kids: contact.athletes.map((a) => ({
          id: a.id,
          first_name: a.first_name,
          last_name: a.last_name || null,
          age_group: a.age_group,
          birthday: a.birthday,
          sport_type: a.sport_type,
        })),
      });
    } else {
      setExistingFamily(null);
    }

    setForm((prev) => ({
      ...prev,
      crmContactId: contact.contact_id,
      existingFamilyId: contact.family_id,
      parentFirstName: contact.first_name || prev.parentFirstName,
      parentLastName: contact.last_name || prev.parentLastName,
      parentEmail: contact.email || prev.parentEmail,
      parentPhone: contact.phone || prev.parentPhone,
      locationId: prev.locationId || contact.location_id || '',
      existingKidId: firstAthlete ? firstAthlete.id : null,
      kidFirstName: firstAthlete ? firstAthlete.first_name : '',
      kidLastName: firstAthlete ? firstAthlete.last_name : '',
      kidBirthday: firstAthlete?.birthday ?? '',
      kidSport: firstAthlete?.sport_type ?? '',
      ageGroup: firstAthlete?.age_group ?? '',
    }));
  }, []);

  const handleClearContact = useCallback(() => {
    setSelectedContact(null);
    setExistingFamily(null);
    setForm((prev) => ({
      ...prev,
      crmContactId: null,
      existingFamilyId: null,
      existingKidId: null,
    }));
  }, []);

  const handleCustomerModeChange = useCallback((next: CustomerEntryMode) => {
    setCustomerMode(next);
    if (next === 'new') {
      setSelectedContact(null);
      setExistingFamily(null);
      setForm((prev) => ({
        ...prev,
        crmContactId: null,
        existingFamilyId: null,
        existingKidId: null,
      }));
    }
  }, []);

  const handleSelectAthlete = useCallback((athlete: EnrollContactAthlete | null) => {
    if (athlete) {
      setForm((prev) => ({
        ...prev,
        existingKidId: athlete.id,
        kidFirstName: athlete.first_name,
        kidLastName: athlete.last_name,
        kidBirthday: athlete.birthday ?? '',
        kidSport: athlete.sport_type ?? '',
        ageGroup: athlete.age_group ?? '',
      }));
    } else {
      setForm((prev) => ({
        ...prev,
        existingKidId: null,
        kidFirstName: '',
        kidLastName: '',
        kidBirthday: '',
        kidSport: '',
        ageGroup: '',
      }));
    }
  }, []);

  // Preload contact when opened directly from Contacts ("Enroll Contact")
  useEffect(() => {
    if (!initialContactId || initialResume) {
      setLoadingInitialContact(false);
      return;
    }
    let cancelled = false;
    setLoadingInitialContact(true);
    setInitialContactError(null);
    const params = new URLSearchParams({ contact_id: initialContactId });
    if (initialLocationId) params.set('location_id', initialLocationId);
    fetch(`/api/owner/enroll/contacts?${params.toString()}`, { cache: 'no-store' })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          contact?: EnrollContactOption;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok || !data.contact) {
          setInitialContactError(data.error ?? 'Could not load the selected contact.');
        } else {
          applyContactSelection(data.contact);
        }
      })
      .catch(() => {
        if (!cancelled) setInitialContactError('Could not load the selected contact.');
      })
      .finally(() => {
        if (!cancelled) setLoadingInitialContact(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialContactId, initialLocationId, initialResume, applyContactSelection]);

  // Auto-select the only location when there is exactly one
  useEffect(() => {
    if (locations.length === 1) {
      setForm((prev) => (prev.locationId ? prev : { ...prev, locationId: locations[0].id }));
    }
  }, [locations]);

  // Never substitute built-in plans for an empty catalog or a failed tenant read.
  useEffect(()=>{
    if(step!==1)return;
    const controller=new AbortController();
    setRevision('');setCatalogError(false);setOfferings([]);
    fetch('/api/owner/enroll/catalog',{cache:'no-store',signal:controller.signal})
      .then(async response=>{
        if(!response.ok)throw new Error('Catalog unavailable');
        const data=await response.json();
        if(!data.revision||!Array.isArray(data.offerings)||!Array.isArray(data.offeringTypes))throw new Error('Invalid catalog');
        if(controller.signal.aborted)return;
        setOfferingTypes(data.offeringTypes);setOfferings(data.offerings);setCampSessions(data.campSessions??[]);
        setRevision(data.revision);
        setForm(prev=>{
          const selected=data.offerings.find((p:EnrollmentOffering)=>p.id===prev.offeringId);
          if(!selected||selected.offeringType!==prev.offeringType|| (prev.offeringType==='cage_rental'&&(selected.rentalType!==prev.cageRentalType||selected.durationMinutes!==prev.cageDuration)))return {...prev,offeringId:'',cageRentalType:'',cageDuration:''};
          return prev;
        });
      }).catch(()=>{if(!controller.signal.aborted)setCatalogError(true)});
    return ()=>controller.abort();
  },[step,retryCatalog]);

  const selectedOffering = useMemo(() => {
    if (!form.offeringId) return null;
    return offerings.find((o) => o.id === form.offeringId) ?? null;
  }, [form.offeringId, offerings]);

  const selectedLocation = useMemo(
    () => locations.find((l) => l.id === form.locationId) ?? null,
    [locations, form.locationId],
  );

  const selectedCampSession = useMemo(
    () => (form.campSessionId ? campSessions.find((cs) => cs.id === form.campSessionId) ?? null : null),
    [campSessions, form.campSessionId],
  );

  const paymentSummary: PaymentSummaryItem | null = useMemo(() => {
    if (initialResume && enrollmentIds?.membershipId===initialResume.enrollmentIds.membershipId) return initialResume.summary;
    if (selectedOffering) {
      const offeringTypeLabel = getOfferingTypeMeta(selectedOffering.offeringType).label;
      const displayName = selectedCampSession
        ? `${selectedOffering.name} — ${selectedCampSession.name}`
        : selectedOffering.name;
      return {
        name: displayName,
        amountCents: selectedOffering.amountCents,
        planType: selectedOffering.planType,
        billingType: selectedOffering.billingType,
        offeringTypeLabel,
      };
    }

    return null;
  }, [selectedOffering, selectedCampSession, initialResume,enrollmentIds]);

  // Dependent-field reset whenever Offering Type changes
  const handleOfferingTypeChange = (nextType: OfferingType | '') => {
    setForm((prev) => ({
      ...prev,
      offeringType: nextType,
      offeringId: '',
      cageRentalType: '',
      cageDuration: '',
      campSessionId: '',
    }));
    setEnrollmentIds(null);
    setSubmitError(null);
  };

  const handleSelectOffering = (offeringId: string) => {
    setForm((prev) => ({ ...prev, offeringId }));
    setEnrollmentIds(null);
    setSubmitError(null);
  };

  const handleCageChange = (rentalType: CageRentalType | '', duration: CageRentalDuration | '') => {
    const matched = offerings.find(p=>p.offeringType==='cage_rental' && p.rentalType===rentalType && p.durationMinutes===duration);
    setForm((prev) => ({
      ...prev,
      cageRentalType: rentalType,
      cageDuration: duration,
      offeringId: matched?.id ?? '',
    }));
    setEnrollmentIds(null);
    setSubmitError(null);
  };

  const handleCampSessionChange = (campSessionId: string) => {
    setForm((prev) => ({ ...prev, campSessionId }));
    setEnrollmentIds(null);
  };

  // Step 4 -> Step 5: persist agreement signature and pending_enrollment record
  const handleAgreementNext = useCallback(
    async (signatureDataUrl: string) => {
      if (!selectedOffering) {
        setSubmitError('Please select an offering before signing.');
        return;
      }
      setSubmitting(true);
      setSubmitError(null);
      try {
        const res = await fetch('/api/owner/enroll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parent_first_name: form.parentFirstName,
            parent_last_name: form.parentLastName,
            parent_email: form.parentEmail,
            parent_phone: form.parentPhone || undefined,
            kid_first_name: form.kidFirstName,
            kid_last_name: form.kidLastName || undefined,
            birthday: form.kidBirthday || undefined,
            sport_type: form.kidSport || undefined,
            age_group: form.ageGroup || undefined,
            offering_type: selectedOffering.offeringType,
            offering_id: selectedOffering.id,
            catalog_revision: revision,
            camp_session_id: form.campSessionId || undefined,
            reuse_existing_customer: customerMode === 'existing',
            existing_family_id: form.existingFamilyId || undefined,
            existing_kid_id: form.existingKidId || undefined,
            crm_contact_id: form.crmContactId || undefined,
            waiver_id: waiver?.id,
            signature_image_data: signatureDataUrl,
            location_id: form.locationId || undefined,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          family_id?: string;
          kid_id?: string;
          membership_id?: string;
          crm_contact_id?: string;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          setSubmitError(data.error ?? `Error ${res.status}`);
          setSubmitting(false);
          return;
        }
        setEnrollmentIds({
          familyId: data.family_id!,
          kidId: data.kid_id!,
          membershipId: data.membership_id!,
          crmContactId: data.crm_contact_id ?? form.crmContactId ?? null,
        });
        setStep(5);
      } catch (e) {
        setSubmitError(e instanceof Error ? e.message : 'Enrollment failed');
      }
      setSubmitting(false);
    },
    [customerMode, form, selectedOffering, waiver,revision],
  );

  const handlePaymentSuccess = (deferred?: ScheduledEnrollmentNotice) => {
    setDeferredCharge(deferred ?? null);
    setStep(6);
  };

  const handleAppLocationChange = useCallback((nextLocationId: string) => {
    setForm((prev) => ({ ...prev, locationId: nextLocationId }));
    setEnrollmentIds(null);
    void setPortalLocation(nextLocationId).catch(() => {
      // Non-fatal: active form location is already updated for this session
    });
  }, []);

  const handleEnrollAnother = () => {
    const activeLocationId = form.locationId || initialLocationId || locations[0]?.id || '';
    setForm({ ...INITIAL_FORM, locationId: activeLocationId });
    setExistingFamily(null);
    setSelectedContact(null);
    setCustomerMode('existing');
    setInitialContactError(null);
    setEnrollmentIds(null);
    setDeferredCharge(null);
    setSubmitError(null);
    setStep(1);
  };

  const handleViewMember = () => {
    const href = playerHref({
      kidId: enrollmentIds?.kidId,
      membershipId: enrollmentIds?.membershipId,
    });
    if (href) {
      router.push(href);
    } else if (enrollmentIds?.membershipId) {
      router.push(`/owner/members/${enrollmentIds.membershipId}`);
    } else {
      router.push('/owner/members');
    }
  };

  return (
    <div className="gx-kiosk">
      {/* Top bar */}
      <div className="gx-kiosk-bar">
        <button type="button" className="gx-kiosk-back" onClick={() => router.push('/owner/members')}>
          <ChevronLeft size={16} aria-hidden="true" /> Members
        </button>
        <div className="gx-kiosk-title">{initialResume ? 'COMPLETE ENROLLMENT' : 'ENROLL NEW MEMBER'}</div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', minWidth: 80 }}>
          {locations.length > 1 ? (
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 10px',
                borderRadius: 999,
                border: `1px solid ${brand.border}`,
                background: brand.darker,
                color: brand.textLight,
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              <MapPin size={13} color={brand.gold} aria-hidden="true" />
              <select
                aria-label="Application location"
                value={form.locationId || locations[0]?.id || ''}
                onChange={(e) => handleAppLocationChange(e.target.value)}
                style={{
                  background: 'transparent',
                  color: brand.text,
                  border: 'none',
                  outline: 'none',
                  fontSize: 12,
                  fontWeight: 600,
                  fontFamily: fonts.body,
                  cursor: 'pointer',
                }}
              >
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id} style={{ background: brand.darker, color: brand.text }}>
                    {loc.name}
                  </option>
                ))}
              </select>
            </label>
          ) : selectedLocation ? (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '5px 10px',
                borderRadius: 999,
                border: `1px solid ${brand.border}`,
                background: brand.darker,
                color: brand.textMuted,
                fontSize: 12,
                fontWeight: 600,
              }}
            >
              <MapPin size={13} color={brand.gold} aria-hidden="true" />
              {selectedLocation.name}
            </span>
          ) : null}
        </div>
      </div>

      {/* Content */}
      <div className="gx-kiosk-body">
        <div className="gx-kiosk-card">
          {/* Five-step progress bar during steps 1–5 */}
          {step < 6 && <StepBar current={step} />}

          <div key={step} className="gx-kiosk-step">
            {step === 1 && selectedContact && (
              <div
                role="status"
                style={{
                  marginBottom: 18,
                  padding: '12px 16px',
                  borderRadius: 10,
                  background: withAlpha(brand.gold, '14'),
                  border: `1px solid ${brand.goldDeep}`,
                  fontSize: 13,
                  color: brand.textLight,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  Enrolling contact:{' '}
                  <strong style={{ color: brand.gold }}>{selectedContact.full_name}</strong>{' '}
                  <span style={{ color: brand.textMuted }}>({selectedContact.status_label})</span>
                  {' '}— select an offering below to continue.
                </div>
                <button
                  type="button"
                  onClick={handleClearContact}
                  style={{
                    padding: '4px 9px',
                    borderRadius: 6,
                    fontSize: 11.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                    border: `1px solid ${brand.border}`,
                    background: brand.darker,
                    color: brand.textMuted,
                  }}
                >
                  Clear contact
                </button>
              </div>
            )}

            {step===1&&!revision&&(catalogError?<div role="alert">Could not load enrollment plans. <button className="gx-btn gx-btn--secondary gx-btn--md" onClick={()=>setRetryCatalog(n=>n+1)}>Retry</button></div>:<p role="status">Loading enrollment plans…</p>)}
            {step === 1 && revision && (
              <OfferingStep
                form={form}
                offeringTypes={offeringTypes}
                offerings={offerings}
                campSessions={campSessions}
                onOfferingTypeChange={handleOfferingTypeChange}
                onSelectOffering={handleSelectOffering}
                onCageChange={handleCageChange}
                onCampSessionChange={handleCampSessionChange}
                onNext={() => {
                  setSubmitError(null);
                  setStep(2);
                }}
              />
            )}

            {step === 2 && (
              <FamilyStep
                form={form}
                setForm={setForm}
                selectedOffering={selectedOffering}
                locations={locations}
                existingFamily={existingFamily}
                setExistingFamily={setExistingFamily}
                customerMode={customerMode}
                onCustomerModeChange={handleCustomerModeChange}
                selectedContact={selectedContact}
                onSelectContact={applyContactSelection}
                onClearContact={handleClearContact}
                onSelectAthlete={handleSelectAthlete}
                loadingInitialContact={loadingInitialContact}
                initialContactError={initialContactError}
                onBack={() => setStep(1)}
                onNext={() => {
                  setSubmitError(null);
                  setStep(3);
                }}
              />
            )}

            {step === 3 && (
              <ReviewStep
                form={form}
                selectedOffering={selectedOffering}
                selectedLocation={selectedLocation}
                selectedCampSession={selectedCampSession}
                existingFamily={existingFamily}
                onEditOffering={() => setStep(1)}
                onEditFamily={() => setStep(2)}
                onBack={() => setStep(2)}
                onNext={() => {
                  setSubmitError(null);
                  setStep(4);
                }}
              />
            )}

            {step === 4 && (
              <>
                {submitError && (
                  <Notice tone="danger" onDismiss={() => setSubmitError(null)}>
                    {submitError}
                  </Notice>
                )}
                <AgreementStep
                  waiver={waiver}
                  selectedOffering={selectedOffering}
                  onNext={handleAgreementNext}
                  onBack={() => setStep(3)}
                />
                {submitting && (
                  <div
                    role="status"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 8,
                      color: brand.textMuted,
                      fontSize: 13,
                      marginTop: 16,
                    }}
                  >
                    <span className="gx-spinner" style={{ width: 14, height: 14 }} aria-hidden="true" />
                    Saving enrollment and uploading signature…
                  </div>
                )}
              </>
            )}

            {step === 5 && (
              <PaymentStep
                form={form}
                summary={paymentSummary}
                stripePublishableKey={stripePublishableKey}
                enrollmentIds={enrollmentIds}
                onSuccess={handlePaymentSuccess}
                onBack={() => {
                  if (initialResume) {
                    router.push('/owner/members?filter=pending-enrollment');
                  } else {
                    setStep(4);
                  }
                }}
              />
            )}

            {step === 6 && (
              <ConfirmationScreen
                form={form}
                summary={paymentSummary}
                memberId={enrollmentIds?.kidId ?? enrollmentIds?.membershipId ?? null}
                deferredCharge={deferredCharge}
                onEnrollAnother={handleEnrollAnother}
                onViewMember={handleViewMember}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
