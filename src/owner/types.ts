export type RootFlow = 'owner' | 'coach' | 'member';

export type RawRole = 'coach' | 'admin' | 'owner' | 'super_admin' | 'parent' | null;

export type AttentionAction = 'reply' | 'retry' | 'promote' | 'mark-noshows';

export type SessionPhase = 'live' | 'upcoming' | 'needs-outcome' | 'done';

export type FollowUpChip = 'at-risk' | 'cancellations' | 'expiring-packs' | 'low-credits';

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
}

export interface MemberProfile {
  id: string;
  kidId: string;
  name: string;
  initials: string;
  status: 'active' | 'paused' | 'cancelled';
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
}

export interface ThreadMessage {
  id: string;
  from: 'them' | 'us';
  text: string;
  atLabel: string;
  pending?: boolean;
  failed?: boolean;
}

export interface MessageThread {
  id: string;
  name: string;
  initials: string;
  phone: string;
  locationLabel: string;
  stage: string;
  atLabel: string;
  channel: string;
  unreplied: boolean;
  isNewLead: boolean;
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

export interface OwnerState {
  locations: OwnerLocation[];
  locationId: string;
  coachFilterId: string | null;
  todayByLocation: Record<string, TodaySnapshot>;
  members: MemberProfile[];
  threads: MessageThread[];
  announcements: AnnouncementDraft[];
  /** Preview clock. Live mode uses the device clock and stores null. */
  nowIso: string | null;
}
