// Type-only extraction from portal/lib/supabase/ownerQueries.ts.
export type OwnerMember = {
  id: string;
  kidId: string;
  name: string;
  age: string;
  parent: string;
  parentEmail: string;
  parentPhone: string | null;
  program: string;
  planType: 'eft' | 'otc';
  status: 'active' | 'at-risk' | 'paused' | 'cancelled' | 'payment_overdue';
  engagementScore: number;
  churnRisk: 'low' | 'medium' | 'high';
  lastSession: string;
  nextCharge: string;
  mrr: number;
  lifetime: number;
  joinedDate: string;
  riskReason?: string;
  cardLast4: string | null;
  cardBrand: string | null;
  cardExpMonth: number | null;
  cardExpYear: number | null;
  expiresAt?: string | null;
  sessionsRemaining?: number | null;
  sessionsTotal?: number | null;
  pauseStart?: string | null;
  pauseEnd?: string | null;
  cancelRequestedAt?: string | null;
  cancelEffectiveAt?: string | null;
  competitionLevel?: 'Rec' | 'Travel' | 'Both' | null;
  noReeval?: boolean;
  daysSinceReeval?: number | null;
  lastReevalDate?: string | null;
};
export type RevenueMonth = { month: string; eft: number; otc: number; total: number };
export type MembershipPackage = {
  name: string; planType: string; price: number; activeCount: number;
  mrr: number; pctRevenue: number; ltv: number;
};
export type OwnerKPIs = {
  mrr: number; activeMembers: number; totalMembers: number;
  failedPaymentsCount: number; atRiskCount: number; collectedMtd: number;
  autoPayRate: number; pastDue: number; retentionRate: number | null;
  retentionPeriod?: string; sessionsToday: number; utilizationPct: number;
  paidToday: number; paidTodayCount: number; newSignupsMtd: number;
  newSignupsDelta: number; churnedMtd: number; churnedMrrImpact: number;
};
export type BookingStatus = 'completed' | 'cancelled' | 'confirmed' | 'pending' | 'no_show';
export type PaymentStatus = 'paid' | 'failed' | 'refunded';
export type TimelineEvent = {
  id: string; kind: 'booking' | 'payment'; dateIso: string; dateLabel: string;
  title: string; subtitle: string; status: BookingStatus | PaymentStatus; amount?: number;
};
export type RecentPaymentEvent = {
  id: string; date: string; amount: number; status: 'paid' | 'failed' | 'refunded'; method: string;
};
export type ScheduledChargeRow = {
  id: string; amount_cents: number; charge_date: string;
  status: 'pending' | 'paid' | 'failed'; failure_reason: string | null;
};
export type BookingFormCoach = { id: string; name: string };
export type BookingFormSessionType = { id: string; name: string; category: string; durationMinutes?: number };
export type BookingFormLocation = { id: string; name: string };
export type BookingFormOptions = {
  coaches: BookingFormCoach[]; sessionTypes: BookingFormSessionType[]; locations: BookingFormLocation[];
};
export type MemberDetail = OwnerMember & {
  familyId: string;
  parentFirstName: string;
  parentLastName: string | null;
  bookingCount: number;
  hittraxSessionCount: number;
  pointsBalance: number;
  timeline: TimelineEvent[];
  recentPayments: RecentPaymentEvent[];
  stripeSubscriptionId: string | null;
  subscriptionStatus: 'active' | 'past_due' | 'payment_overdue' | 'cancelled' | 'paused' | 'none';
  nextBillingAt: string | null;
  cancelAt: string | null;
  pauseStart: string | null;
  pauseEnd: string | null;
  pausedAt: string | null;
  cancelRequestedAt?: string | null;
  cancelEffectiveAt?: string | null;
  sessionsRemaining: number | null;
  sessionsTotal: number | null;
  weeklySessionsUsed: number | null;
  weeklyTotal: number | null;
  weeklyPeriodStart: string | null;
  billingAnchorDay: number | null;
  scheduledCharges: ScheduledChargeRow[];
  reviewAsked: boolean;
  reviewLeft: boolean;
  referralAsked: boolean;
  referralGiven: boolean;
  adminEvents: Array<{ id: string; eventType: string; note: string | null; createdBy: string; createdAt: string }>;
  exitInterviewRequested: boolean;
  waiverAuthorized: boolean;
  birthday: string | null;
  sportType: string | null;
  measurements: Array<{
    id: string; recordedOn: string; averageEv: number | null; peakEv: number | null;
    avgDistanceFt: number | null; unit: string; source: string;
  }>;
  measurementCount: number;
  daysSinceLastMeasurement: number | null;
};
export type CoachLessonDetail = {
  id: string; kid_name: string; scheduled_start: string; scheduled_end: string;
  actual_coach_name: string | null; type_name: string; status: string; rating: number | null;
};
