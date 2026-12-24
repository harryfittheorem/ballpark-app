import type { EnrollmentReceipt } from './enrollReceipt';

export type RootFlow = 'owner' | 'coach' | 'member';

export type RawRole = 'coach' | 'admin' | 'owner' | 'super_admin' | 'parent' | null;

export type AttentionAction = 'reply' | 'retry' | 'promote' | 'mark-noshows';

export type SessionPhase = 'live' | 'upcoming' | 'needs-outcome' | 'done';

export type FollowUpChip = 'at-risk' | 'cancellations' | 'expiring-packs' | 'low-credits' | 'recently-active';

export type PeopleFilter = FollowUpChip | 'leads' | 'members';

export type ContactKind = 'member' | 'lead';

export type TimelineKind = 'message' | 'call' | 'visit' | 'payment' | 'drill' | 'note' | 'video';

export interface TimelineEvent {
  id: string;
  kind: TimelineKind;
  title: string;
  detail: string;
  atLabel: string;
  atMs: number;
}

export interface OwnerLocation {
  id: string;
  name: string;
  timezone: string;
}

export interface AttentionItem {
  id: string;
  tone: 'gold' | 'danger' | 'neutral';
  title: string;
  subtitle: string;
  action: AttentionAction;
  actionLabel: string;
  threadId?: string;
  membershipId?: string;
  sessionId?: string;
}

export interface ChecklistItem {
  id: string;
  label: string;
  done: boolean;
  /** Server row id when the shared GM checklist is readable. */
  serverId?: string;
  /** Failed-card rows need a checkbox that does not look like a normal task. */
  kind?: 'task' | 'failed-card';
}

export interface SessionCoach {
  id: string;
  name: string;
  initials: string;
  detail: string;
  assigned: boolean;
  certified: boolean;
}

export interface RosterPerson {
  bookingId: string;
  memberId: string;
  kidId: string;
  name: string;
  initials: string;
  personKind?: 'member' | 'lead';
  /** Set for web calendar bookings, whose outcomes are recorded on the appointment. */
  leadAppointmentId?: string | null;
  parentName?: string;
  packName: string;
  credits: number | null;
  status: 'here' | 'expected' | 'no-show' | 'cancelled';
  checkedInAt: string | null;
  membershipId: string | null;
}

export interface WaitPerson {
  id: string;
  memberId: string;
  kidId: string;
  name: string;
  position: number;
  credits: number | null;
  joinedLabel: string;
  sessionTypeId: string;
  coachId: string | null;
}

export interface OwnerSession {
  id: string;
  title: string;
  startIso: string;
  endIso: string;
  coachId: string | null;
  coachName: string;
  place: string;
  kind: 'group' | 'private';
  /** Live session_types.type_category when the phone could read it. */
  bookingCategory?: string;
  phase: SessionPhase;
  capacity: number;
  sessionTypeId: string;
  locationId: string;
  paidLabel?: string;
  roster: RosterPerson[];
  waitlist: WaitPerson[];
  coaches: SessionCoach[];
  cancelled: boolean;
  refundCredits: boolean;
}

export interface TodaySnapshot {
  locationId: string;
  locationName: string;
  timezone: string;
  greeting: string;
  summary: string;
  attention: AttentionItem[];
  checklist: ChecklistItem[];
  /** True when checklist rows came from gm_checklist_items. */
  checklistShared: boolean;
  sessions: OwnerSession[];
  savedAt: string;
}

export interface MemberVisit {
  id: string;
  title: string;
  when: string;
  coach: string;
  state: string;
}

export interface MemberPurchase {
  id: string;
  title: string;
  when: string;
  amount: string;
  reference?: string | null;
}

export interface MemberPaymentAdjustment {
  id: string;
  kind: 'refund' | 'dispute';
  amount: number;
  state: string | null;
  reason: string | null;
  date: string;
  createdAt: string;
}

export interface MemberPaymentEvent {
  id: string;
  date: string;
  createdAt?: string;
  amount: number;
  status: 'paid' | 'failed' | 'refunded';
  method: string;
  plan?: string;
  reference?: string;
  errorCode?: string | null;
  refundedAmount?: number;
  disputeState?: string | null;
  disputedAmount?: number;
  adjustments?: MemberPaymentAdjustment[];
}

export interface MemberMeasurement {
  id: string;
  recordedOn: string;
  averageEv: number | null;
  peakEv: number | null;
  avgDistanceFt: number | null;
  unit: string;
  source: string;
}

export interface MembershipPlanOption {
  id: string;
  name: string;
  plan_type: 'eft' | 'otc';
  amount_cents: number;
  description: string | null;
  sort_order?: number;
}

/** One row of the web member page's Activity Timeline. */
export interface ActivityTimelineItem {
  id: string;
  kind: 'booking' | 'payment' | 'membership' | 'crm';
  categoryLabel: string;
  title: string;
  subtitle: string;
  dateLabel: string;
  status: string;
}

export interface MemberDetailData {
  membershipId: string | null;
  kidId: string;
  familyId: string;
  kidFirstName: string;
  kidLastName: string | null;
  parentFirstName: string;
  parentLastName: string | null;
  parentEmail: string;
  parentPhone: string | null;
  birthday: string | null;
  sportType: string | null;
  ageGroup: string | null;
  pointsBalance: number;
  waiverStatus: 'signed' | 'unsigned' | 'outdated';
  waiverSignedAt: string | null;
  rawStatus: string;
  status: 'active' | 'at-risk' | 'paused' | 'cancelled' | 'payment_overdue' | 'pending_enrollment';
  derivedStatus: 'active' | 'at_risk' | 'paused' | 'cancelled' | 'pending';
  subscriptionStatus: 'active' | 'past_due' | 'payment_overdue' | 'cancelled' | 'paused' | 'none';
  stripeSubscriptionId: string | null;
  program: string;
  planType: 'eft' | 'otc';
  mrr: number;
  lifetime: number;
  joinedDate: string;
  tenureMonths: number;
  nextCharge: string;
  nextBillingAt: string | null;
  expiresAt: string | null;
  sessionsRemaining: number | null;
  sessionsTotal: number | null;
  weeklySessionsUsed: number | null;
  weeklyTotal: number | null;
  weeklyPeriodStart: string | null;
  pauseStart: string | null;
  pauseEnd: string | null;
  pausedAt: string | null;
  pauseScheduled: boolean;
  cancelAt: string | null;
  cancelRequestedAt: string | null;
  cancelEffectiveAt: string | null;
  atRisk: boolean;
  churnRisk: 'low' | 'medium' | 'high';
  riskReason: string | null;
  riskReasons: string[];
  cardBrand: string | null;
  cardLast4: string | null;
  cardExpMonth: number | null;
  cardExpYear: number | null;
  hasDeclinedPayment: boolean;
  latestFailedPayment: {
    id: string;
    amount: number;
    date: string;
    method: string;
    errorCode: string | null;
  } | null;
  paymentHistory: MemberPaymentEvent[];
  bookingCount: number;
  engagementScore: number;
  bestVeloMph: number | null;
  lastSession: string;
  measurements: MemberMeasurement[];
  measurementCount: number;
  daysSinceLastMeasurement: number | null;
  bestPeakEv: number | null;
  bestDistanceFt: number | null;
  /** Web membership panels. Absent only in the offline demo. */
  billingAnchorDay?: number | null;
  pauseSummary?: { scheduled: boolean; reason: string; by: string | null; start: string; end: string } | null;
  pauseHistoryUnavailable?: boolean;
  riskDetails?: { level: string; reasons: string[]; recommendation: string | null } | null;
  isFutureFirstCharge?: boolean;
  scheduledCharges?: Array<{ id: string; amount_cents: number; charge_date: string; status: string; failure_reason?: string | null }>;
  statusHistory?: Array<{ id: string; title: string; detail: string | null; date: string; by: string }>;
  messageHistory?: Array<{ id: string; channel: 'email' | 'sms'; date: string; subject?: string; body: string; sender: string; direction: 'in' | 'out' }>;
  reviewAsked?: boolean;
  reviewLeft?: boolean;
  referralAsked?: boolean;
  referralGiven?: boolean;
  exitInterviewRequested?: boolean;
  waiverAuthorized?: boolean;
  activityTimeline?: ActivityTimelineItem[];
}

/** Player-level data from the web player page, across all of the player's packages. */
export interface MemberRecord {
  waiverStatus: 'signed' | 'unsigned' | 'outdated' | null;
  waiverSignedAt: string | null;
  memberships: Array<{
    id: string; planName: string; planType: string; status: string; startedAt: string | null;
    sessionsRemaining: number | null; sessionsTotal: number | null;
  }>;
  athlete: {
    firstName: string; lastName: string | null; birthday: string | null; sportType: string | null;
    ageGroup: string | null; competitionLevel: string | null;
  };
  parent: { firstName: string; lastName: string | null; email: string; phone: string | null };
  siblings: Array<{ kidId: string; name: string; ageGroup: string | null }>;
  payments: { page: number; pageSize: number; total: number; rows: Array<MemberPaymentEvent & { packageName: string }> };
  sessions: {
    page: number; pageSize: number; total: number;
    rows: Array<{ id: string; startsAt: string; instructor: string; type: string; status: string; rating: number | null }>;
  };
}

export interface MemberProfile {
  id: string;
  kidId: string;
  name: string;
  initials: string;
  status: 'active' | 'paused' | 'cancelled' | 'payment_overdue' | 'pending';
  waiverSigned: boolean;
  parentName: string;
  phone: string | null;
  email: string | null;
  points: number;
  packName: string;
  credits: number | null;
  autoRenews: boolean;
  membershipId: string | null;
  atRisk: boolean;
  cancelling: boolean;
  expiringPack: boolean;
  lowCredits: boolean;
  visits: MemberVisit[];
  purchases: MemberPurchase[];
  lifetimeCents: number;
  cardLabel: string | null;
  locationId: string;
  /** Leads and walk-ins live on People with members. */
  contactKind?: ContactKind;
  /** Household id. Profile identity is `id`, which is unique per athlete or lead. */
  familyId?: string | null;
  threadId?: string | null;
  timeline?: TimelineEvent[];
  summary?: string | null;
}

export interface ThreadMessage {
  id: string;
  from: 'them' | 'us';
  text: string;
  atLabel: string;
  pending?: boolean;
  failed?: boolean;
  error?: string;
}

export interface MessageThread {
  id: string;
  name: string;
  initials: string;
  phone: string;
  locationLabel: string;
  stage: string;
  atLabel: string;
  lastAtMs?: number;
  channel: string;
  unreplied: boolean;
  isNewLead: boolean;
  starred?: boolean;
  revision: number;
  familyId: string | null;
  kidId: string | null;
  messages: ThreadMessage[];
}

export interface AnnouncementDraft {
  id: string;
  title: string;
  body: string;
  atLabel: string;
}

export type CatalogCategory = 'membership' | 'pack' | 'retail';

/** Day-one ways to take money. Tap to Pay is intentionally absent. */
export type PayMethod = 'saved-card' | 'cash' | 'link' | 'card';

export interface CatalogItem {
  id: string;
  category: CatalogCategory;
  name: string;
  detail: string;
  priceCents: number;
  /** Set when the row came from membership_plans. */
  planId?: string;
  /** Set when the row came from products. */
  productId?: string;
  /** Units on hand. Null or absent means unlimited. */
  stock?: number | null;
  /** A session pack: needs a family and athlete, and adds session credits. */
  isPack?: boolean;
  /** Credits one unit adds. Absent on a pack means it is not set up and cannot be sold. */
  packSessions?: number | null;
}

export interface PromoOffer {
  code: string;
  discountType: 'percent' | 'fixed';
  /** Percent 1–100, or fixed amount in cents. */
  discountValue: number;
}

export interface FailedCharge {
  id: string;
  memberId: string | null;
  membershipId: string | null;
  name: string;
  detail: string;
  amountCents: number;
  state: 'open' | 'retried' | 'link-sent' | 'failed';
  error: string | null;
}

export interface LedgerRow {
  id: string;
  kind: 'dispute' | 'refund';
  title: string;
  detail: string;
  amountCents: number;
  actionLabel: string | null;
}

export interface LocationBooks {
  locationId: string;
  todayCents: number;
  comparePercent: number | null;
  compareLabel: string | null;
  paidCount: number;
  failed: FailedCharge[];
  disputes: LedgerRow[];
  refunds: LedgerRow[];
  weekCents: number;
  attendancePercent: number | null;
  newMembers: number;
}

export interface PipelineStage {
  id: 'new' | 'contacted' | 'trial' | 'won';
  label: string;
  count: number;
}

export interface DeskTask {
  id: string;
  title: string;
  detail: string;
  action: 'text' | 'sell';
  done: boolean;
  threadId?: string;
  memberId?: string;
}

export interface ReviewDesk {
  average: number | null;
  readyCount: number;
  unrepliedCount: number;
  /** False when Google is not connected. Buttons stay visible and explain why. */
  connected: boolean;
  requestsSent: boolean;
  replied: boolean;
}

export interface CartLine {
  id: string;
  qty: number;
}

export interface LocationBilling {
  taxRateBps: number;
  stripeConnected: boolean;
  stripeOnboardingStatus: string;
  stripePayoutInterval: string | null;
}

export interface CheckoutDraft {
  memberId: string | 'walk-in';
  category: CatalogCategory;
  itemId: string;
  cart: CartLine[];
  promoCode: string | null;
  promoError: string | null;
  redeemRewards: boolean;
  receiptOn: boolean;
  /** Typed email for the receipt or card link. Blank uses the family's email. */
  email?: string;
  splitOn: boolean;
  splitFirst: PayMethod | null;
  splitSecond: PayMethod | null;
  splitFirstCents: number | null;
  method: PayMethod | null;
  status: 'editing' | 'paid' | 'failed' | 'link-sent' | 'later';
  error: string | null;
  receipt: string | null;
  last4: string | null;
}

export interface SignupDraft {
  id: string;
  name: string;
  firstName?: string;
  lastName?: string;
  phone: string;
  email: string;
  athlete: string;
  athleteFirstName?: string;
  athleteLastName?: string;
  birthday?: string;
  ageGroup?: string;
  sportType?: string;
  planId: string;
  waiver: 'phone' | 'text' | null;
  signed: boolean;
}

export interface SignupForm {
  name: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  athlete: string;
  athleteFirstName: string;
  athleteLastName: string;
  birthday: string;
  ageGroup: string;
  sportType: string;
  customerMode: 'new' | 'existing';
  crmContactId: string | null;
  existingFamilyId: string | null;
  existingKidId: string | null;
  selectedContactName: string;
  planId: string;
  waiver: 'phone' | 'text' | null;
  signed: boolean;
  signaturePaths: string[];
  signatureImageData: string | null;
  status: 'editing' | 'created' | 'failed' | 'link-sent';
  error: string | null;
  memberId: string | null;
  bookOpen: boolean;
  enrollmentRequestId?: string | null;
  enrollmentMembershipId?: string | null;
  enrollmentFamilyId?: string | null;
  enrollmentKidId?: string | null;
  /** Set after a card enrollment is charged, until staff close the confirmation. */
  confirmation?: {
    memberName: string;
    planName: string;
    /** Null when nothing was charged today. */
    amountCents: number | null;
    paymentMethod: string;
    receipt: EnrollmentReceipt | null;
  } | null;
}

export interface MoneyDesk {
  /** Honest limit of what this phone could read. Null when the rows on screen are complete. */
  gapNote: string | null;
  source: 'preview' | 'live';
  weekLabel: string;
  /** Reward points that equal one dollar. 100 means one point is one cent. */
  pointsPerDollar: number;
  books: LocationBooks[];
  catalog: CatalogItem[];
  /** Flat POS tax for the active location, in basis points. 700 = 7.00%. */
  taxRateBps: number;
  billing: LocationBilling;
  promos: PromoOffer[];
  pipeline: PipelineStage[];
  pipelineNote: string | null;
  tasks: DeskTask[];
  reviews: ReviewDesk;
  checkout: CheckoutDraft;
  drafts: SignupDraft[];
  signup: SignupForm;
  /** Active waiver version, when the phone could read one. */
  waiverId: string | null;
}

export interface CallRecapRecord {
  callId: string;
  threadId: string;
  personName: string;
  summary: string;
  outcome: string;
  followUp: string;
  atLabel: string;
}

export interface OwnerState {
  locations: OwnerLocation[];
  locationId: string;
  coachFilterId: string | null;
  todayByLocation: Record<string, TodaySnapshot>;
  members: MemberProfile[];
  threads: MessageThread[];
  announcements: AnnouncementDraft[];
  money: MoneyDesk;
  callRecaps: CallRecapRecord[];
  /** Preview clock. Live mode uses the device clock and stores null. */
  nowIso: string | null;
}
