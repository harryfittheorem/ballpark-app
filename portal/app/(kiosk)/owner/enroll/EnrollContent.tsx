'use client';

import { GlassInlineLoading } from '@/components/glass/GlassLoader';
import { useState, useRef, useCallback, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { brand, fonts, withAlpha, resolveColor } from '@/lib/ownerBrandTokens';
import { Notice, OButton } from '@/components/owner/ui';
import {
  CheckCircle, ChevronLeft, ChevronRight, User, ClipboardList,
  FileText, CreditCard, RotateCcw, UserPlus,
} from 'lucide-react';
import type { MembershipPlan } from '@/app/api/owner/membership-plans/route';
import type SignatureCanvasType from 'react-signature-canvas';
import {
  AGE_GROUP_OPTIONS,
  SPORT_OPTIONS,
  deriveAgeGroupFromBirthday,
  getTodayIsoDate,
  validateAthleteBirthday,
  validateAthleteSport,
} from '@/lib/athleteProfile';

// Dynamically import SignatureCanvas (requires DOM canvas API).
// Explicitly resolve .default so Next.js dev-mode ESM resolution works the
// same as production — without this, the module object is returned unwrapped
// in dev and the component renders null, collapsing the canvas container.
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

// Stripe Elements and the payment form load only when the payment step opens.
import type { Stripe } from '@stripe/stripe-js';
import type { EnrollFormData } from './KioskStripePayment';
const KioskStripePayment = dynamic(() => import('./KioskStripePayment').then(m => m.KioskStripePayment), {
  ssr: false,
  loading: () => <GlassInlineLoading label="Loading secure payment" />,
});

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

type InitialResume = {
  enrollmentIds: { familyId: string; kidId: string; membershipId: string };
  form: FormData;
};

type Props = {
  waiver: Waiver | null;
  stripePublishableKey: string | null;
  locations: Location[];
  initialResume?: InitialResume | null;
};

type Step = 1 | 2 | 3 | 4 | 5; // 5 = confirmation

type FormData = EnrollFormData;

// ── Styles ─────────────────────────────────────────────────────────────────

const inputStyle: React.CSSProperties = {
  width: '100%', padding: '11px 14px',
  border: `1px solid ${brand.border}`, borderRadius: 8,
  fontSize: 14, color: brand.text, background: brand.darker,
  fontFamily: fonts.body, outline: 'none', boxSizing: 'border-box',
};

const labelStyle: React.CSSProperties = {
  fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.6,
  textTransform: 'uppercase', marginBottom: 5, display: 'block',
};

const fieldWrap: React.CSSProperties = { marginBottom: 16 };

const errorStyle: React.CSSProperties = {
  fontSize: 12, color: brand.danger, marginTop: 4,
};

// ── Step indicator ─────────────────────────────────────────────────────────

const STEPS = [
  { n: 1, icon: User, label: 'Family & Athlete' },
  { n: 2, icon: ClipboardList, label: 'Plan' },
  { n: 3, icon: FileText, label: 'Agreement' },
  { n: 4, icon: CreditCard, label: 'Payment' },
];

function StepBar({ current }: { current: Step }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 0, marginBottom: 32 }}>
      {STEPS.map((s, idx) => {
        const done = current > s.n;
        const active = current === s.n;
        const Icon = s.icon;
        return (
          <div key={s.n} style={{ display: 'flex', alignItems: 'center', flex: 1 }}>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, flex: 1 }}>
              <div className={`gx-kiosk-dot ${active ? 'is-active' : ''}`} style={{
                width: 40, height: 40, borderRadius: 20,
                background: done ? brand.success : active ? brand.gold : brand.darker,
                border: `2px solid ${done ? brand.success : active ? brand.gold : brand.border}`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                transition: 'all 0.2s',
              }}>
                {done
                  ? <CheckCircle size={18} color={brand.dark} strokeWidth={2.5} />
                  : <Icon size={16} color={active ? brand.dark : brand.textMuted} strokeWidth={2.5} />
                }
              </div>
              <div style={{
                fontSize: 12, fontWeight: 700, letterSpacing: 0.5, textTransform: 'uppercase',
                color: done ? brand.success : active ? brand.gold : brand.textMuted,
                fontFamily: fonts.display, whiteSpace: 'nowrap',
              }}>{s.label}</div>
            </div>
            {idx < STEPS.length - 1 && (
              <div style={{
                height: 2, flex: 0.5, marginBottom: 20,
                background: done ? brand.success : brand.border,
                transition: 'background 0.2s',
              }} />
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Step 1: Family & Athlete ───────────────────────────────────────────────

function Step1({
  form, setForm, onNext, locations,
}: {
  form: FormData;
  setForm: React.Dispatch<React.SetStateAction<FormData>>;
  onNext: () => void;
  locations: Location[];
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [checkingEmail, setCheckingEmail] = useState(false);

  const showLocationPicker = locations.length > 1;

  const selectedLocation = locations.find(l => l.id === form.locationId) ?? null;
  // For single-location tenants the picker is hidden but locationId is auto-set;
  // readiness must be checked regardless of whether the picker is visible.
  const locationStripeReady = selectedLocation?.stripe_onboarding_status === 'connected';
  const hasLocationSelected = !!form.locationId;

  // Block Next when:
  //  - picker is shown and no location selected yet, OR
  //  - any location is resolved (picked or defaulted) but not Stripe-connected
  const nextBlocked = !hasLocationSelected || !locationStripeReady;

  const todayIso = getTodayIsoDate();

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.parentFirstName.trim()) e.parentFirstName = 'Required';
    if (!form.parentLastName.trim()) e.parentLastName = 'Required';
    if (!form.parentEmail.trim()) e.parentEmail = 'Required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.parentEmail)) e.parentEmail = 'Invalid email';
    if (!form.kidFirstName.trim()) e.kidFirstName = 'Required';
    const bdayCheck = validateAthleteBirthday(form.kidBirthday);
    if (!bdayCheck.ok) e.kidBirthday = bdayCheck.error;
    const sportCheck = validateAthleteSport(form.kidSport);
    if (!sportCheck.ok) e.kidSport = sportCheck.error;
    if (showLocationPicker && !form.locationId) e.locationId = 'Required';
    return e;
  };

  const handleNext = async () => {
    const e = validate();
    if (Object.keys(e).length > 0) { setErrors(e); return; }

    setCheckingEmail(true);
    try {
      const res = await fetch('/api/owner/enroll/check-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: form.parentEmail.trim() }),
      });
      const data = await res.json().catch(() => ({})) as { available?: boolean; error?: string };
      if (!res.ok || !data.available) {
        setErrors(prev => ({
          ...prev,
          parentEmail: data.error ?? 'Could not verify this email address. Please try again.',
        }));
        return;
      }
      onNext();
    } catch {
      setErrors(prev => ({
        ...prev,
        parentEmail: 'Could not verify this email address. Please check your connection and try again.',
      }));
    } finally {
      setCheckingEmail(false);
    }
  };

  const f = (field: keyof FormData) => ({
    value: form[field],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      setForm(prev => ({ ...prev, [field]: e.target.value }));
      if (errors[field]) setErrors(prev => ({ ...prev, [field]: '' }));
    },
  });

  return (
    <div>
      <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 4 }}>Family & Athlete</h2>
      <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 24 }}>Enter the parent contact details and athlete information.</p>

      {/* Location section — picker shown for multi-location tenants only;
          Stripe readiness guard shown for all tenants when location is resolved */}
      {(showLocationPicker || (hasLocationSelected && !locationStripeReady)) && (
        <div style={{ marginBottom: 20 }}>
          {showLocationPicker && (
            <>
              <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 12 }}>Location</div>
              <div style={fieldWrap}>
                <label style={labelStyle}>Enroll Under *</label>
                <select
                  style={{ ...inputStyle, appearance: 'auto', borderColor: errors.locationId ? brand.danger : brand.border }}
                  value={form.locationId}
                  onChange={e => {
                    setForm(prev => ({ ...prev, locationId: e.target.value }));
                    if (errors.locationId) setErrors(prev => ({ ...prev, locationId: '' }));
                  }}
                >
                  <option value="">Select a location…</option>
                  {locations.map(loc => (
                    <option key={loc.id} value={loc.id}>{loc.name}</option>
                  ))}
                </select>
                {errors.locationId && <div style={errorStyle}>{errors.locationId}</div>}
              </div>
            </>
          )}

          {/* Stripe readiness guard — fires for all tenants when location is resolved but not connected */}
          {hasLocationSelected && !locationStripeReady && (
            <div style={{
              marginTop: showLocationPicker ? 4 : 0,
              padding: '12px 16px',
              background: '#2d1a00',
              border: '1px solid #b45309',
              borderRadius: 8,
              fontSize: 13,
              color: '#fbbf24',
              lineHeight: 1.5,
            }}>
              <strong>No Stripe account connected for this location.</strong> Payments will not work until setup is complete.{' '}
              <a
                href="/owner/payments"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: '#fbbf24', fontWeight: 700, textDecoration: 'underline' }}
              >
                Go to Payments →
              </a>{' '}
              to complete setup first.
            </div>
          )}
        </div>
      )}

      <div style={{ marginBottom: 20 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 12 }}>Parent / Guardian</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          <div style={fieldWrap}>
            <label style={labelStyle}>First Name *</label>
            <input style={{ ...inputStyle, borderColor: errors.parentFirstName ? brand.danger : brand.border }} placeholder="Carlos" {...f('parentFirstName')} />
            {errors.parentFirstName && <div style={errorStyle}>{errors.parentFirstName}</div>}
          </div>
          <div style={fieldWrap}>
            <label style={labelStyle}>Last Name *</label>
            <input style={{ ...inputStyle, borderColor: errors.parentLastName ? brand.danger : brand.border }} placeholder="Martinez" {...f('parentLastName')} />
            {errors.parentLastName && <div style={errorStyle}>{errors.parentLastName}</div>}
          </div>
          <div style={fieldWrap}>
            <label style={labelStyle}>Email *</label>
            <input type="email" style={{ ...inputStyle, borderColor: errors.parentEmail ? brand.danger : brand.border }} placeholder="carlos@email.com" {...f('parentEmail')} />
            {errors.parentEmail && <div style={errorStyle}>{errors.parentEmail}</div>}
          </div>
          <div style={fieldWrap}>
            <label style={labelStyle}>Phone</label>
            <input type="tel" style={inputStyle} placeholder="(555) 555-5555" {...f('parentPhone')} />
          </div>
        </div>
      </div>

      <div>
        <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.8, textTransform: 'uppercase', marginBottom: 12 }}>Athlete</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
          <div style={fieldWrap}>
            <label style={labelStyle}>First Name *</label>
            <input style={{ ...inputStyle, borderColor: errors.kidFirstName ? brand.danger : brand.border }} placeholder="Jake" {...f('kidFirstName')} />
            {errors.kidFirstName && <div style={errorStyle}>{errors.kidFirstName}</div>}
          </div>
          <div style={fieldWrap}>
            <label style={labelStyle}>Last Name</label>
            <input style={inputStyle} placeholder="Martinez" {...f('kidLastName')} />
          </div>
          <div style={fieldWrap}>
            <label style={labelStyle}>Birthday</label>
            <input
              type="date"
              max={todayIso}
              aria-invalid={!!errors.kidBirthday}
              style={{ ...inputStyle, borderColor: errors.kidBirthday ? brand.danger : brand.border }}
              value={form.kidBirthday}
              onChange={e => {
                const nextBirthday = e.target.value;
                const bdayCheck = validateAthleteBirthday(nextBirthday);
                const derivedAge = bdayCheck.ok && bdayCheck.value
                  ? deriveAgeGroupFromBirthday(bdayCheck.value)
                  : null;
                setForm(prev => ({
                  ...prev,
                  kidBirthday: nextBirthday,
                  ...(derivedAge ? { ageGroup: derivedAge } : {}),
                }));
                if (!bdayCheck.ok) {
                  setErrors(prev => ({ ...prev, kidBirthday: bdayCheck.error }));
                } else if (errors.kidBirthday) {
                  setErrors(prev => ({ ...prev, kidBirthday: '' }));
                }
              }}
            />
            {errors.kidBirthday && <div role="alert" style={errorStyle}>{errors.kidBirthday}</div>}
          </div>
          <div style={fieldWrap}>
            <label style={labelStyle}>Sport</label>
            <select
              aria-invalid={!!errors.kidSport}
              style={{ ...inputStyle, appearance: 'auto', borderColor: errors.kidSport ? brand.danger : brand.border }}
              {...f('kidSport')}
            >
              <option value="">Select…</option>
              {SPORT_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
            {errors.kidSport && <div role="alert" style={errorStyle}>{errors.kidSport}</div>}
          </div>
          <div style={fieldWrap}>
            <label style={labelStyle}>Age Group</label>
            <select style={{ ...inputStyle, appearance: 'auto' }} {...f('ageGroup')}>
              <option value="">Select…</option>
              {AGE_GROUP_OPTIONS.map(a => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
        <OButton variant="gold" icon={ChevronRight} onClick={handleNext} disabled={nextBlocked || checkingEmail} loading={checkingEmail}>
          {checkingEmail ? 'Verifying Email…' : 'Next: Choose Plan'}
        </OButton>
      </div>
    </div>
  );
}

// ── Step 2: Plan Selection ─────────────────────────────────────────────────

function Step2({
  form, setForm, onNext, onBack,
}: {
  form: FormData;
  setForm: React.Dispatch<React.SetStateAction<FormData>>;
  onNext: () => void;
  onBack: () => void;
}) {
  const [plans, setPlans] = useState<MembershipPlan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/owner/membership-plans')
      .then(r => r.json())
      .then((data: MembershipPlan[] | { error: string }) => {
        if (Array.isArray(data)) setPlans(data);
        else setError((data as { error: string }).error);
        setLoading(false);
      })
      .catch(e => { setError(String(e)); setLoading(false); });
  }, []);

  const handleNext = () => {
    if (!form.planId) return;
    onNext();
  };

  return (
    <div>
      <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 4 }}>Choose a Plan</h2>
      <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 24 }}>Select the membership plan for {form.kidFirstName || 'this athlete'}.</p>

      {loading && (
        <div style={{ padding: '20px 0', textAlign: 'center' }}><GlassInlineLoading label="Loading plans…" /></div>
      )}
      {error && (
        <div style={{ color: brand.danger, fontSize: 13, padding: '12px 16px', background: brand.dangerBg, borderRadius: 8, marginBottom: 16 }}>
          Could not load plans: {error}
        </div>
      )}

      {!loading && plans.length === 0 && !error && (
        <div style={{ color: brand.textMuted, fontSize: 13, padding: '20px 0', textAlign: 'center' }}>
          No active plans configured. Add plans in the billing settings.
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12, marginBottom: 24 }}>
        {plans.map(plan => {
          const selected = form.planId === plan.id;
          const priceLabel = plan.amount_cents > 0
            ? `$${(plan.amount_cents / 100).toFixed(2)}`
            : 'Free';
          const billingLabel = plan.plan_type === 'eft' ? '/mo · EFT' : ' · OTC';
          return (
            <div
              key={plan.id}
              onClick={() => setForm(f => ({ ...f, planId: plan.id }))}
              style={{
                padding: '16px 18px', borderRadius: 10, cursor: 'pointer',
                border: `2px solid ${selected ? brand.gold : brand.border}`,
                background: selected ? `${withAlpha(brand.gold, '14')}` : brand.darker,
                transition: 'all 0.15s',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
                <div style={{ fontFamily: fonts.display, fontSize: 15, fontWeight: 700, color: selected ? brand.gold : brand.text }}>
                  {plan.name}
                </div>
                <div style={{
                  width: 18, height: 18, borderRadius: 9,
                  border: `2px solid ${selected ? brand.gold : brand.border}`,
                  background: selected ? brand.gold : 'transparent',
                  flexShrink: 0, marginLeft: 8, marginTop: 2,
                }} />
              </div>
              <div style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: selected ? brand.gold : brand.text, marginBottom: 4 }}>
                {priceLabel}
                <span style={{ fontSize: 12, fontWeight: 400, color: brand.textMuted, fontFamily: fonts.body }}>{billingLabel}</span>
              </div>
              {plan.description && (
                <div style={{ fontSize: 12, color: brand.textMuted, lineHeight: 1.5 }}>{plan.description}</div>
              )}
            </div>
          );
        })}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <OButton variant="secondary" icon={ChevronLeft} onClick={onBack}>Back</OButton>
        <OButton variant="gold" icon={ChevronRight} onClick={handleNext} disabled={!form.planId}>
          Next: Agreement
        </OButton>
      </div>
    </div>
  );
}

// ── Step 3: Agreement + Signature ─────────────────────────────────────────

function Step3({
  waiver, form, onBack, onNext,
}: {
  waiver: Waiver | null;
  form: FormData;
  onNext: (signatureDataUrl: string) => Promise<void>;
  onBack: () => void;
}) {
  const sigCanvasRef = useRef<SignatureCanvasType | null>(null);
  const [hasInk, setHasInk] = useState(false);
  const [submitting, setSubmitting] = useState(false);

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
        <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 16 }}>Agreement</h2>
        <div style={{ padding: '20px', background: brand.dangerBg, borderRadius: 8, color: brand.danger, fontSize: 13 }}>
          No active waiver found for this tenant. Please configure a waiver in the admin settings before enrolling members.
        </div>
        <div style={{ marginTop: 24 }}>
          <OButton variant="secondary" icon={ChevronLeft} onClick={onBack}>Back</OButton>
        </div>
      </div>
    );
  }

  return (
    <div>
      <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 4 }}>Liability Agreement</h2>
      <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 16 }}>
        Version {waiver.version} · Effective {waiver.effective_date} — Have the parent read and sign below.
      </p>

      {/* Waiver body */}
      <div style={{
        height: 260, overflowY: 'auto', background: brand.darker,
        border: `1px solid ${brand.border}`, borderRadius: 8,
        padding: '16px 20px', marginBottom: 20,
      }}>
        <pre style={{ fontFamily: fonts.body, fontSize: 12, color: brand.textLight, lineHeight: 1.7, whiteSpace: 'pre-wrap', margin: 0 }}>
          {waiver.body_text}
        </pre>
      </div>

      {/* Signature pad */}
      <div style={{ marginBottom: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: brand.textMuted, letterSpacing: 0.5, textTransform: 'uppercase' }}>
            Parent Signature
          </div>
          {hasInk && (
            <button
              onClick={handleClear}
              style={{ background: 'none', border: 'none', color: brand.textMuted, cursor: 'pointer', fontSize: 12, display: 'flex', alignItems: 'center', gap: 4, padding: 0 }}
            >
              <RotateCcw size={12} /> Clear
            </button>
          )}
        </div>
        <div style={{
          border: `2px solid ${hasInk ? brand.gold : brand.border}`, borderRadius: 8,
          background: brand.darkest, overflow: 'hidden', cursor: 'crosshair',
          transition: 'border-color 0.2s', minHeight: 160,
        }}>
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
            Have the parent sign with their finger or a mouse
          </div>
        )}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
        <OButton variant="secondary" icon={ChevronLeft} onClick={onBack} disabled={submitting}>Back</OButton>
        <OButton
          variant="gold"
          icon={ChevronRight}
          onClick={handleSign}
          disabled={!hasInk || submitting}
        >
          {submitting ? 'Saving…' : 'I Agree & Sign'}
        </OButton>
      </div>
    </div>
  );
}

// ── Step 4: Payment ────────────────────────────────────────────────────────
// Both OTC and EFT plans have a "configure" phase first (OTC: charge later / split;
// EFT: optional future-dated first payment) before the Stripe form.

type ScheduledEnrollmentNotice = {
  chargeDate: string;
  amountCents: number;
  kind: 'otc_deferred' | 'eft_future';
};

function Step4({
  form,
  plans,
  stripePublishableKey,
  enrollmentIds,
  onSuccess,
  onBack,
}: {
  form: FormData;
  plans: MembershipPlan[];
  stripePublishableKey: string | null;
  enrollmentIds: { familyId: string; kidId: string; membershipId: string } | null;
  onSuccess: (scheduled?: ScheduledEnrollmentNotice) => void;
  onBack: () => void;
}) {
  const selectedPlan = plans.find(p => p.id === form.planId);
  const isOtc = selectedPlan?.plan_type === 'otc';

  // ── Split payment config state (OTC only) ─────────────────────────────────
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [depositInput, setDepositInput] = useState('');
  const [dueDateInput, setDueDateInput] = useState('');
  const [configErrors, setConfigErrors] = useState<{ deposit?: string; dueDate?: string; deferDate?: string; firstChargeDate?: string }>({});

  // ── Deferred charge state (OTC only, mutually exclusive with split) ────────
  const [deferEnabled, setDeferEnabled] = useState(false);
  const [deferDateInput, setDeferDateInput] = useState('');

  // ── Future-dated first payment state (EFT only) ────────────────────────────
  const [futureFirstChargeEnabled, setFutureFirstChargeEnabled] = useState(false);
  const [firstChargeDateInput, setFirstChargeDateInput] = useState('');
  const [eftFirstChargeDate, setEftFirstChargeDate] = useState<string | null>(null);

  // ── Stripe state (loaded after config is confirmed) ───────────────────────
  const [phase, setPhase] = useState<'configure' | 'payment'>('configure');
  const [stripePromise, setStripePromise] = useState<Promise<Stripe | null> | null>(null);
  const [clientSecret, setClientSecret] = useState<string | null>(null);
  const [intentType, setIntentType] = useState<'setup' | 'payment'>('setup');
  const [connectedAccountId, setConnectedAccountId] = useState<string | null>(null);
  const [splitDepositCents, setSplitDepositCents] = useState<number | null>(null);
  const [splitDueDate, setSplitDueDate] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── Deferred OTC charge state (propagated to confirmation) ───────────────
  const [deferredChargeDate, setDeferredChargeDate] = useState<string | null>(null);
  const [deferredAmountCents, setDeferredAmountCents] = useState<number | null>(null);

  // Create Stripe intent after staff confirm payment timing/config.
  const initializePayment = useCallback(async (opts: {
    depositCents?: number;
    dueDate?: string;
    deferred?: boolean;
    deferredChargeDate?: string;
    firstChargeDate?: string;
  }) => {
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
    if (opts.depositCents != null) body.split_deposit_cents = opts.depositCents;
    if (opts.dueDate) body.split_due_date = opts.dueDate;
    if (opts.deferred) body.deferred = true;
    if (opts.deferredChargeDate) body.deferred_charge_date = opts.deferredChargeDate;
    if (opts.firstChargeDate) body.first_charge_date = opts.firstChargeDate;

    try {
      const r = await fetch('/api/owner/enroll/setup-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await r.json() as {
        client_secret?: string;
        intent_type?: string;
        connected_account_id?: string;
        is_split?: boolean;
        split_balance_cents?: number | null;
        split_due_date?: string | null;
        is_deferred?: boolean;
        deferred_amount_cents?: number | null;
        deferred_charge_date?: string | null;
        first_charge_date?: string | null;
        error?: string;
      };
      if (data.error || !data.client_secret) {
        setError(data.error ?? 'Could not initialize payment');
        setLoading(false);
        return;
      }
      setClientSecret(data.client_secret);
      setIntentType(data.intent_type === 'payment' ? 'payment' : 'setup');
      setConnectedAccountId(data.connected_account_id ?? null);
      if (data.is_split) {
        setSplitDepositCents(opts.depositCents ?? null);
        setSplitDueDate(opts.dueDate ?? null);
      } else {
        setSplitDepositCents(null);
        setSplitDueDate(null);
      }
      if (data.is_deferred) {
        setDeferredChargeDate(data.deferred_charge_date ?? null);
        setDeferredAmountCents(data.deferred_amount_cents ?? null);
      } else {
        setDeferredChargeDate(null);
        setDeferredAmountCents(null);
      }
      setEftFirstChargeDate(data.first_charge_date ?? null);
      const stripeOpts = data.connected_account_id
        ? { stripeAccount: data.connected_account_id }
        : undefined;
      setStripePromise(import('@stripe/stripe-js').then(m => m.loadStripe(stripePublishableKey, stripeOpts)));
      setPhase('payment');
      setLoading(false);
    } catch (e) {
      setError(String(e));
      setLoading(false);
    }
  }, [stripePublishableKey, enrollmentIds?.membershipId, form.parentEmail, form.parentFirstName, form.parentLastName]);

  // ── Min/max date helpers for the date picker ──────────────────────────────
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

  const handleConfigNext = () => {
    if (!isOtc) {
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
        if (Object.keys(errs).length > 0) { setConfigErrors(errs); return; }
        void initializePayment({ firstChargeDate: firstChargeDateInput });
        return;
      }
      void initializePayment({});
      return;
    }
    if (deferEnabled) {
      const errs: { deferDate?: string } = {};
      if (!deferDateInput) {
        errs.deferDate = 'Select a charge date';
      } else {
        const d = new Date(deferDateInput + 'T00:00:00Z');
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0);
        const diff = Math.round((d.getTime() - today.getTime()) / 86400000);
        if (diff < 1) errs.deferDate = 'Charge date must be at least tomorrow';
        else if (diff > 90) errs.deferDate = 'Charge date cannot be more than 90 days out';
      }
      if (Object.keys(errs).length > 0) { setConfigErrors(errs); return; }
      void initializePayment({ deferred: true, deferredChargeDate: deferDateInput });
      return;
    }
    if (!splitEnabled) {
      void initializePayment({});
      return;
    }
    const errs: { deposit?: string; dueDate?: string } = {};

    const depositDollars = parseFloat(depositInput.replace(/[$,]/g, ''));
    const totalDollars = (selectedPlan?.amount_cents ?? 0) / 100;

    if (isNaN(depositDollars) || depositDollars <= 0) {
      errs.deposit = 'Enter a valid deposit amount';
    } else if (depositDollars >= totalDollars) {
      errs.deposit = `Deposit must be less than $${totalDollars.toFixed(2)}`;
    } else if (Math.round(depositDollars * 100) < 50) {
      errs.deposit = 'Minimum deposit is $0.50';
    }

    if (!dueDateInput) {
      errs.dueDate = 'Select a balance due date';
    } else {
      const d = new Date(dueDateInput + 'T00:00:00Z');
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const diff = Math.round((d.getTime() - today.getTime()) / 86400000);
      if (diff < 1) errs.dueDate = 'Due date must be at least tomorrow';
      else if (diff > 90) errs.dueDate = 'Due date cannot be more than 90 days out';
    }

    if (Object.keys(errs).length > 0) { setConfigErrors(errs); return; }

    const depositCents = Math.round(depositDollars * 100);
    void initializePayment({ depositCents, dueDate: dueDateInput });
  };

  // ── Configure phase (EFT future-date OR OTC charge-later/split) ───────────
  if (phase === 'configure') {
    const totalCents = selectedPlan?.amount_cents ?? 0;

    if (!isOtc) {
      return (
        <div>
          <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 4 }}>Payment</h2>
          <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 20 }}>
            Save the card for recurring monthly billing. Optionally delay the first charge to a future date.
          </p>

          {/* Plan summary */}
          <div style={{
            background: `${withAlpha(brand.gold, '14')}`, border: `1px solid ${brand.goldDeep}`,
            borderRadius: 8, padding: '12px 16px', marginBottom: 24,
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: brand.gold }}>{selectedPlan?.name}</div>
              <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>Monthly EFT autopay</div>
            </div>
            <div style={{ fontFamily: fonts.display, fontSize: 20, fontWeight: 700, color: brand.gold }}>
              ${(totalCents / 100).toFixed(2)}<span style={{ fontSize: 12, fontWeight: 400, color: brand.textMuted }}>/mo</span>
            </div>
          </div>

          {/* Future-date first payment toggle */}
          <div style={{
            background: brand.surface, border: `1px solid ${futureFirstChargeEnabled ? brand.gold : brand.border}`,
            borderRadius: 10, padding: '16px 18px', marginBottom: 20,
            transition: 'border-color 0.2s',
          }}>
            <div
              style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', userSelect: 'none' }}
              onClick={() => {
                setFutureFirstChargeEnabled(v => !v);
                setConfigErrors({});
              }}
            >
              <div>
                <div style={{ fontSize: 14, fontWeight: 700, color: futureFirstChargeEnabled ? brand.gold : brand.text }}>
                  Future-date first payment
                </div>
                <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
                  Membership starts today so the athlete can book right away. Card is vaulted today and charged on the chosen date.
                </div>
              </div>
              <div style={{
                width: 44, height: 24, borderRadius: 12, flexShrink: 0, marginLeft: 16,
                background: futureFirstChargeEnabled ? brand.gold : brand.border,
                position: 'relative', transition: 'background 0.2s',
              }}>
                <div style={{
                  position: 'absolute', top: 3, left: futureFirstChargeEnabled ? 23 : 3,
                  width: 18, height: 18, borderRadius: 9, background: futureFirstChargeEnabled ? brand.dark : brand.textMuted,
                  transition: 'left 0.2s',
                }} />
              </div>
            </div>

            {futureFirstChargeEnabled && (
              <div style={{ marginTop: 16, paddingTop: 14, borderTop: `1px solid ${brand.border}` }}>
                <div style={{ maxWidth: 260 }}>
                  <label style={labelStyle}>First charge date *</label>
                  <input
                    type="date"
                    min={minDate}
                    max={maxDate}
                    value={firstChargeDateInput}
                    onChange={e => { setFirstChargeDateInput(e.target.value); setConfigErrors(prev => ({ ...prev, firstChargeDate: undefined })); }}
                    style={{ ...inputStyle, borderColor: configErrors.firstChargeDate ? brand.danger : brand.border }}
                  />
                  {configErrors.firstChargeDate && <div style={errorStyle}>{configErrors.firstChargeDate}</div>}
                </div>
                {firstChargeDateInput && (
                  <div style={{
                    marginTop: 12, padding: '10px 14px', background: `${withAlpha(brand.gold, '14')}`,
                    borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12,
                    border: `1px solid ${brand.goldDeep}`,
                  }}>
                    <div style={{ fontSize: 12, color: brand.textMuted, lineHeight: 1.5 }}>
                      Membership activates <strong style={{ color: brand.text }}>today</strong>. First full monthly invoice bills automatically on{' '}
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
            <div style={{ color: brand.textMuted, fontSize: 13, textAlign: 'center', padding: '8px 0', marginBottom: 12 }}>
              Initializing secure payment…
            </div>
          )}
          {error && (
            <div style={{ padding: '12px 14px', background: brand.dangerBg, borderRadius: 8, color: brand.danger, fontSize: 13, marginBottom: 16 }}>
              {error}
              {error.includes('Stripe account not configured') && (
                <div style={{ marginTop: 8, fontSize: 12 }}>
                  Go to <a href="/owner/payments" target="_blank" rel="noopener noreferrer" style={{ color: brand.danger, fontWeight: 700, textDecoration: 'underline' }}>Payments settings</a> to connect a Stripe account for this location.
                </div>
              )}
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <OButton variant="secondary" icon={ChevronLeft} onClick={onBack} disabled={loading}>Back</OButton>
            <OButton variant="gold" icon={ChevronRight} onClick={handleConfigNext} disabled={loading}>
              {loading ? 'Initializing…' : 'Proceed to Payment'}
            </OButton>
          </div>
        </div>
      );
    }

    const depositDollars = parseFloat(depositInput.replace(/[$,]/g, ''));
    const depositCentsPreview = !isNaN(depositDollars) && depositDollars > 0
      ? Math.round(depositDollars * 100)
      : null;
    const balanceCentsPreview = depositCentsPreview != null
      ? totalCents - depositCentsPreview
      : null;

    return (
      <div>
        <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 4 }}>Payment</h2>
        <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 20 }}>
          Configure how the family will pay for this one-time charge.
        </p>

        {/* Plan summary */}
        <div style={{
          background: `${withAlpha(brand.gold, '14')}`, border: `1px solid ${brand.goldDeep}`,
          borderRadius: 8, padding: '12px 16px', marginBottom: 24,
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: brand.gold }}>{selectedPlan?.name}</div>
            <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>One-time charge</div>
          </div>
          <div style={{ fontFamily: fonts.display, fontSize: 20, fontWeight: 700, color: brand.gold }}>
            ${(totalCents / 100).toFixed(2)}
          </div>
        </div>

        {/* Charge later toggle */}
        <div style={{
          background: brand.surface, border: `1px solid ${deferEnabled ? brand.gold : brand.border}`,
          borderRadius: 10, padding: '16px 18px', marginBottom: 12,
          transition: 'border-color 0.2s',
        }}>
          <div
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', userSelect: 'none' }}
            onClick={() => {
              const next = !deferEnabled;
              setDeferEnabled(next);
              if (next) setSplitEnabled(false);
              setConfigErrors({});
            }}
          >
            <div>
              <div style={{ fontSize: 14, fontWeight: 700, color: deferEnabled ? brand.gold : brand.text }}>Charge later</div>
              <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
                Save card now and charge the full amount on a future date.
              </div>
            </div>
            <div style={{
              width: 44, height: 24, borderRadius: 12, flexShrink: 0, marginLeft: 16,
              background: deferEnabled ? brand.gold : brand.border,
              position: 'relative', transition: 'background 0.2s',
            }}>
              <div style={{
                position: 'absolute', top: 3, left: deferEnabled ? 23 : 3,
                width: 18, height: 18, borderRadius: 9, background: deferEnabled ? brand.dark : brand.textMuted,
                transition: 'left 0.2s',
              }} />
            </div>
          </div>

          {deferEnabled && (
            <div style={{ marginTop: 16, paddingTop: 14, borderTop: `1px solid ${brand.border}` }}>
              <div style={{ maxWidth: 260 }}>
                <label style={labelStyle}>Charge date *</label>
                <input
                  type="date"
                  min={minDate}
                  max={maxDate}
                  value={deferDateInput}
                  onChange={e => { setDeferDateInput(e.target.value); setConfigErrors(prev => ({ ...prev, deferDate: undefined })); }}
                  style={{ ...inputStyle, borderColor: configErrors.deferDate ? brand.danger : brand.border }}
                />
                {configErrors.deferDate && <div style={errorStyle}>{configErrors.deferDate}</div>}
              </div>
              {deferDateInput && (
                <div style={{
                  marginTop: 12, padding: '10px 14px', background: `${withAlpha(brand.gold, '14')}`,
                  borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  border: `1px solid ${brand.goldDeep}`,
                }}>
                  <div style={{ fontSize: 12, color: brand.textMuted }}>Full amount charged on {deferDateInput}</div>
                  <div style={{ fontFamily: fonts.display, fontSize: 16, fontWeight: 700, color: brand.gold }}>
                    ${(totalCents / 100).toFixed(2)}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Split toggle */}
        <div style={{
          background: brand.surface, border: `1px solid ${splitEnabled ? brand.gold : brand.border}`,
          borderRadius: 10, padding: '16px 18px', marginBottom: 20,
          transition: 'border-color 0.2s',
          opacity: deferEnabled ? 0.45 : 1,
          pointerEvents: deferEnabled ? 'none' : 'auto',
        }}>
          <div
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer', userSelect: 'none' }}
            onClick={() => { setSplitEnabled(v => !v); setConfigErrors({}); }}
          >
            <div>
              <div style={{ fontSize: 14, fontWeight: 700, color: splitEnabled ? brand.gold : brand.text }}>Split payment</div>
              <div style={{ fontSize: 12, color: brand.textMuted, marginTop: 2 }}>
                Collect a deposit today and schedule the balance for a future date.
              </div>
            </div>
            {/* Toggle pill */}
            <div style={{
              width: 44, height: 24, borderRadius: 12, flexShrink: 0, marginLeft: 16,
              background: splitEnabled ? brand.gold : brand.border,
              position: 'relative', transition: 'background 0.2s',
            }}>
              <div style={{
                position: 'absolute', top: 3, left: splitEnabled ? 23 : 3,
                width: 18, height: 18, borderRadius: 9, background: splitEnabled ? brand.dark : brand.textMuted,
                transition: 'left 0.2s',
              }} />
            </div>
          </div>

          {splitEnabled && (
            <div style={{ marginTop: 18, paddingTop: 16, borderTop: `1px solid ${brand.border}` }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <div>
                  <label style={labelStyle}>Deposit due today *</label>
                  <input
                    type="number"
                    min="0.50"
                    step="0.01"
                    placeholder={`e.g. ${(totalCents / 200).toFixed(2)}`}
                    value={depositInput}
                    onChange={e => { setDepositInput(e.target.value); setConfigErrors(prev => ({ ...prev, deposit: undefined })); }}
                    style={{ ...inputStyle, borderColor: configErrors.deposit ? brand.danger : brand.border }}
                  />
                  {configErrors.deposit && <div style={errorStyle}>{configErrors.deposit}</div>}
                </div>
                <div>
                  <label style={labelStyle}>Balance due date *</label>
                  <input
                    type="date"
                    min={minDate}
                    max={maxDate}
                    value={dueDateInput}
                    onChange={e => { setDueDateInput(e.target.value); setConfigErrors(prev => ({ ...prev, dueDate: undefined })); }}
                    style={{ ...inputStyle, borderColor: configErrors.dueDate ? brand.danger : brand.border }}
                  />
                  {configErrors.dueDate && <div style={errorStyle}>{configErrors.dueDate}</div>}
                </div>
              </div>

              {/* Live balance preview */}
              {depositCentsPreview != null && balanceCentsPreview != null && balanceCentsPreview > 0 && (
                <div style={{
                  marginTop: 14, padding: '10px 14px', background: brand.darker,
                  borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                }}>
                  <div style={{ fontSize: 12, color: brand.textMuted }}>
                    Deposit today{dueDateInput ? ` · Balance on ${dueDateInput}` : ''}
                  </div>
                  <div style={{ display: 'flex', gap: 16, fontFamily: fonts.display, fontSize: 14, fontWeight: 700 }}>
                    <span style={{ color: brand.gold }}>${(depositCentsPreview / 100).toFixed(2)}</span>
                    <span style={{ color: brand.textMuted }}>+</span>
                    <span style={{ color: brand.text }}>${(balanceCentsPreview / 100).toFixed(2)}</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {loading && (
          <div style={{ color: brand.textMuted, fontSize: 13, textAlign: 'center', padding: '8px 0', marginBottom: 12 }}>
            Initializing secure payment…
          </div>
        )}
        {error && (
          <div style={{ padding: '12px 14px', background: brand.dangerBg, borderRadius: 8, color: brand.danger, fontSize: 13, marginBottom: 16 }}>
            {error}
            {error.includes('Stripe account not configured') && (
              <div style={{ marginTop: 8, fontSize: 12 }}>
                Go to <a href="/owner/payments" target="_blank" rel="noopener noreferrer" style={{ color: brand.danger, fontWeight: 700, textDecoration: 'underline' }}>Payments settings</a> to connect a Stripe account for this location.
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <OButton variant="secondary" icon={ChevronLeft} onClick={onBack} disabled={loading}>Back</OButton>
          <OButton variant="gold" icon={ChevronRight} onClick={handleConfigNext} disabled={loading}>
            {loading ? 'Initializing…' : 'Proceed to Payment'}
          </OButton>
        </div>
      </div>
    );
  }

  // ── Stripe payment phase (both EFT and OTC after config) ──────────────────
  if (loading) {
    return (
      <div>
        <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 24 }}>Payment</h2>
        <div style={{ color: brand.textMuted, fontSize: 13, textAlign: 'center', padding: '32px 0' }}>Initializing secure payment…</div>
      </div>
    );
  }

  if (error) {
    const isStripeNotConfigured = error.includes('Stripe account not configured');
    return (
      <div>
        <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 16 }}>Payment</h2>
        <div style={{ padding: '14px 16px', background: brand.dangerBg, borderRadius: 8, color: brand.danger, fontSize: 13, marginBottom: 20 }}>
          <div>{error}</div>
          {isStripeNotConfigured && (
            <div style={{ marginTop: 10, fontSize: 12, color: brand.danger }}>
              Go to <a href="/owner/payments" target="_blank" rel="noopener noreferrer" style={{ color: brand.danger, fontWeight: 700, textDecoration: 'underline' }}>Payments settings</a> to connect a Stripe account for this location, then return here to complete enrollment.
            </div>
          )}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <OButton variant="secondary" icon={ChevronLeft} onClick={() => {
            setPhase('configure');
            setError(null);
          }}>Back</OButton>
        </div>
      </div>
    );
  }

  if (!stripePromise || !clientSecret) return null;

  return (
    <div>
      <h2 style={{ fontFamily: fonts.display, fontSize: 22, fontWeight: 700, color: brand.text, marginBottom: 16 }}>Payment</h2>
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
          form={form}
          plans={plans}
          clientSecret={clientSecret}
          intentType={intentType}
          connectedAccountId={connectedAccountId}
          enrollmentIds={enrollmentIds}
          splitDepositCents={splitDepositCents}
          splitDueDate={splitDueDate}
          deferredChargeDate={deferredChargeDate}
          deferredAmountCents={deferredAmountCents}
          firstChargeDate={eftFirstChargeDate}
          onSuccess={onSuccess}
          onBack={() => {
            setPhase('configure');
            setClientSecret(null);
            setStripePromise(null);
          }}
        />
    </div>
  );
}

// ── Confirmation ───────────────────────────────────────────────────────────

function ConfirmationScreen({
  form, plans, onEnrollAnother, onViewMember, memberId, deferredCharge,
}: {
  form: FormData;
  plans: MembershipPlan[];
  onEnrollAnother: () => void;
  onViewMember: () => void;
  memberId: string | null;
  deferredCharge: ScheduledEnrollmentNotice | null;
}) {
  const selectedPlan = plans.find(p => p.id === form.planId);
  const isFutureEft = deferredCharge?.kind === 'eft_future';

  return (
    <div style={{ textAlign: 'center', padding: '32px 0' }}>
      <div style={{
        width: 72, height: 72, borderRadius: 36,
        background: brand.successBg, border: `2px solid ${brand.success}`,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        margin: '0 auto 20px',
      }}>
        <CheckCircle size={36} color={brand.success} strokeWidth={2} />
      </div>
      <h2 style={{ fontFamily: fonts.display, fontSize: 28, fontWeight: 700, color: brand.text, marginBottom: 8 }}>
        {deferredCharge && !isFutureEft ? 'Card Saved!' : 'Enrollment Complete!'}
      </h2>
      <p style={{ fontSize: 15, color: brand.textLight, marginBottom: 4 }}>
        <strong style={{ color: brand.gold }}>{form.kidFirstName}{form.kidLastName ? ' ' + form.kidLastName : ''}</strong> is now enrolled.
      </p>
      {selectedPlan && (
        <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 4 }}>
          Plan: {selectedPlan.name} · ${(selectedPlan.amount_cents / 100).toFixed(2)}{selectedPlan.plan_type === 'eft' ? '/mo' : ' one-time'}
        </p>
      )}

      {deferredCharge ? (
        <div style={{
          margin: '20px auto 20px',
          maxWidth: 420,
          background: `${withAlpha(brand.gold, '14')}`,
          border: `1px solid ${brand.goldDeep}`,
          borderRadius: 10,
          padding: '16px 20px',
          textAlign: 'left',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <span style={{ fontSize: 18 }}>💳</span>
            <span style={{ fontFamily: fonts.display, fontSize: 13, fontWeight: 700, color: brand.gold, textTransform: 'uppercase', letterSpacing: 0.6 }}>
              {isFutureEft ? 'First Payment Scheduled' : 'Payment Scheduled'}
            </span>
          </div>
          {isFutureEft ? (
            <p style={{ fontSize: 13, color: brand.textLight, margin: '0 0 6px', lineHeight: 1.5 }}>
              Membership is active today — {form.kidFirstName} can start booking right away. Card saved; first monthly payment of{' '}
              <strong style={{ color: brand.gold }}>${(deferredCharge.amountCents / 100).toFixed(2)}</strong>{' '}
              will be billed automatically on{' '}
              <strong style={{ color: brand.gold }}>{deferredCharge.chargeDate}</strong>.
            </p>
          ) : (
            <p style={{ fontSize: 13, color: brand.textLight, margin: '0 0 6px' }}>
              Card saved. Full payment of{' '}
              <strong style={{ color: brand.gold }}>${(deferredCharge.amountCents / 100).toFixed(2)}</strong>{' '}
              will be charged on{' '}
              <strong style={{ color: brand.gold }}>{deferredCharge.chargeDate}</strong>.
            </p>
          )}
          <p style={{ fontSize: 12, color: brand.textMuted, margin: 0 }}>
            A confirmation email has been sent to {form.parentEmail}.
          </p>
        </div>
      ) : (
        <p style={{ fontSize: 13, color: brand.textMuted, marginBottom: 28 }}>
          A welcome email has been sent to <strong style={{ color: brand.text }}>{form.parentEmail}</strong>.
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

const INITIAL_FORM: FormData = {
  parentFirstName: '', parentLastName: '', parentEmail: '', parentPhone: '',
  kidFirstName: '', kidLastName: '', kidBirthday: '', kidSport: '', ageGroup: '', planId: '', locationId: '',
};

export function EnrollContent({ waiver, stripePublishableKey, locations, initialResume = null }: Props) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(initialResume ? 4 : 1);
  const [form, setForm] = useState<FormData>(initialResume ? initialResume.form : INITIAL_FORM);
  const [plans, setPlans] = useState<MembershipPlan[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [enrollmentIds, setEnrollmentIds] = useState<{
    familyId: string; kidId: string; membershipId: string;
  } | null>(initialResume ? initialResume.enrollmentIds : null);
  const [deferredCharge, setDeferredCharge] = useState<ScheduledEnrollmentNotice | null>(null);

  // Auto-select the only location when there is exactly one (and not already set by resume)
  useEffect(() => {
    if (locations.length === 1) {
      setForm(prev => (prev.locationId ? prev : { ...prev, locationId: locations[0].id }));
    }
  }, [locations]);

  // Preload plans in the background
  useEffect(() => {
    fetch('/api/owner/membership-plans')
      .then(r => r.json())
      .then((data: MembershipPlan[] | { error: string }) => {
        if (Array.isArray(data)) setPlans(data);
      })
      .catch(() => {});
  }, []);

  const handleStep1Next = () => { setSubmitError(null); setStep(2); };
  const handleStep2Next = () => { setSubmitError(null); setStep(3); };
  const handleStep3Next = useCallback(async (signatureDataUrl: string) => {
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
          plan_id: form.planId,
          waiver_id: waiver?.id,
          signature_image_data: signatureDataUrl,
          location_id: form.locationId || undefined,
        }),
      });
      const data = await res.json() as {
        ok?: boolean;
        family_id?: string;
        kid_id?: string;
        membership_id?: string;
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
      });
      setStep(4);
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : 'Enrollment failed');
    }
    setSubmitting(false);
  }, [form, waiver]);

  const handlePaymentSuccess = (deferred?: ScheduledEnrollmentNotice) => {
    setDeferredCharge(deferred ?? null);
    setStep(5);
  };

  const handleEnrollAnother = () => {
    const defaultLocationId = locations.length === 1 ? locations[0].id : '';
    setForm({ ...INITIAL_FORM, locationId: defaultLocationId });
    setEnrollmentIds(null);
    setDeferredCharge(null);
    setSubmitError(null);
    setStep(1);
  };

  const handleViewMember = () => {
    if (enrollmentIds?.membershipId) {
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
          <ChevronLeft size={16} /> Members
        </button>
        <div className="gx-kiosk-title">{initialResume ? 'COMPLETE ENROLLMENT' : 'ENROLL NEW MEMBER'}</div>
        <div style={{ width: 80 }} />
      </div>

      {/* Content */}
      <div className="gx-kiosk-body">
        <div className="gx-kiosk-card">
          {/* Step bar — only show during steps 1-4 */}
          {step < 5 && <StepBar current={step} />}

          {/* Submit error from step 3 (enrollment API) */}
          {submitError && step === 4 && (
            <Notice tone="danger" onDismiss={() => setSubmitError(null)}>{submitError}</Notice>
          )}

          <div key={step} className="gx-kiosk-step">
          {step === 1 && (
            <Step1 form={form} setForm={setForm} onNext={handleStep1Next} locations={locations} />
          )}

          {step === 2 && (
            <Step2 form={form} setForm={setForm} onNext={handleStep2Next} onBack={() => setStep(1)} />
          )}

          {step === 3 && (
            <>
              {submitError && (
                <Notice tone="danger" onDismiss={() => setSubmitError(null)}>{submitError}</Notice>
              )}
              <Step3
                waiver={waiver}
                form={form}
                onNext={handleStep3Next}
                onBack={() => setStep(2)}
              />
              {submitting && (
                <div role="status" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, color: brand.textMuted, fontSize: 13, marginTop: 16 }}>
                  <span className="gx-spinner" style={{ width: 14, height: 14 }} aria-hidden="true" />
                  Creating account and uploading signature…
                </div>
              )}
            </>
          )}

          {step === 4 && (
            <Step4
              form={form}
              plans={plans}
              stripePublishableKey={stripePublishableKey}
              enrollmentIds={enrollmentIds}
              onSuccess={handlePaymentSuccess}
              onBack={() => {
                if (initialResume) {
                  router.push('/owner/members?filter=pending-enrollment');
                } else {
                  setStep(3);
                }
              }}
            />
          )}

          {step === 5 && (
            <ConfirmationScreen
              form={form}
              plans={plans}
              memberId={enrollmentIds?.familyId ?? null}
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
