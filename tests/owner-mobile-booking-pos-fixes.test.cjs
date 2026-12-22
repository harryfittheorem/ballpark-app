const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const repo = path.resolve(__dirname, '..');

function loadSrc(file, requireMap = {}) {
  const filename = path.join(repo, file);
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText;
  const mod = { exports: {} };
  vm.runInThisContext(`(function(require,module,exports){${source}\n})`, { filename })(
    (id) => {
      if (requireMap[id]) return requireMap[id];
      if (id.startsWith('./') || id.startsWith('../')) {
        const resolved = path.join(path.dirname(filename), id);
        const withTs = resolved.endsWith('.ts') ? resolved : `${resolved}.ts`;
        return loadSrc(path.relative(repo, withTs), requireMap);
      }
      throw new Error(`unexpected import ${id} from ${file}`);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

test('Group Class booking guard allows staff regular group classes while protecting camp-only types and active camp days', () => {
  const migration = fs.readFileSync(
    path.join(repo, 'supabase/migrations/20270108000000_fix_staff_group_class_booking_guard.sql'),
    'utf8',
  );
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.guard_camp_booking\(\)/);
  assert.match(migration, /v_role IN \('owner', 'admin', 'super_admin'\)/);
  assert.match(migration, /COALESCE\(v_name, ''\) !~\* '\\m\(camp\|clinic\)\\M'/);
  assert.match(migration, /JOIN public\.camp_event_days d ON d\.event_id = c\.id/);
  assert.match(migration, /c\.status <> 'archived'/);
  assert.match(migration, /d\.starts_at < NEW\.scheduled_end/);
  assert.match(migration, /d\.ends_at > NEW\.scheduled_start/);

  const entitlement = loadSrc('portal/lib/bookingEntitlement.ts');
  const translated = entitlement.formatPortalBookingError('camp_or_clinic_event_workflow_required');
  assert.match(translated, /Camps & Clinics/i);
  assert.doesNotMatch(translated, /camp_or_clinic_event_workflow_required/);

  const liveSource = fs.readFileSync(path.join(repo, 'src/owner/live.ts'), 'utf8');
  assert.match(liveSource, /export function formatStaffBookingError/);
  assert.match(liveSource, /camp_or_clinic_event_workflow_required/);

  const availSource = fs.readFileSync(path.join(repo, 'src/owner/bookingAvailability.ts'), 'utf8');
  assert.match(availSource, /export function isCampOnlySessionType/);
  assert.match(availSource, /if \(isCampOnlySessionType\(st\)\) continue;/);
});

test('POS Card sheet removes live test-card dead UI and routes payment links through /api/owner/pos/send-link', () => {
  const sendLinkSource = fs.readFileSync(
    path.join(repo, 'portal/app/api/owner/pos/send-link/route.ts'),
    'utf8',
  );
  assert.match(sendLinkSource, /requireStaffPosAuth/);
  assert.match(sendLinkSource, /api\.stripe\.com\/v1\/checkout\/sessions/);
  assert.match(sendLinkSource, /customer_type === 'family'/);
  assert.match(sendLinkSource, /amount_cents/);
  assert.doesNotMatch(sendLinkSource, /pending_enrollment/);

  const workspaceSource = fs.readFileSync(path.join(repo, 'src/owner/workspace.tsx'), 'utf8');
  const chargeStart = workspaceSource.indexOf('chargeCheckout: (input) =>');
  const chargeEnd = workspaceSource.indexOf('retryFailedCharge:', chargeStart);
  const chargeBlock = workspaceSource.slice(chargeStart, chargeEnd);
  assert.match(chargeBlock, /\/api\/owner\/pos\/send-link/);
  assert.doesNotMatch(chargeBlock, /\/api\/owner\/enroll\/resend-link/);
  assert.match(chargeBlock, /payment_mode:\s*'new_card'/);
  assert.match(chargeBlock, /\/api\/owner\/pos\/confirm/);

  const screenSource = fs.readFileSync(path.join(repo, 'src/screens/Owner/TakePaymentScreen.tsx'), 'utf8');
  assert.match(screenSource, /\{owner\.preview \?/);
  assert.match(screenSource, /testID="card-collect"/);
  assert.match(screenSource, /testID="card-link-email"/);
  assert.match(screenSource, /testID="share-payment-link"/);
  assert.match(screenSource, /<PosPaymentSheet/);
});

test('Sheet keyboard avoidance prevents double-padding on iOS Modal while keeping Android/web padding intact', () => {
  const { computeSheetKeyboardLayout } = loadSrc('src/utils/sheetKeyboard.ts');

  const iosLayout = computeSheetKeyboardLayout({
    windowHeight: 844,
    insetTop: 47,
    insetBottom: 34,
    keyboardHeight: 336,
    handledByKeyboardAvoidingView: true,
  });
  assert.equal(iosLayout.keyboardOpen, true);
  assert.equal(iosLayout.backdropPaddingBottom, 0);
  assert.equal(iosLayout.sheetPaddingBottom, 16);
  assert.equal(iosLayout.sheetMaxHeight, 449);
  assert.equal(iosLayout.scrollMaxHeight, 329);

  const androidLayout = computeSheetKeyboardLayout({
    windowHeight: 844,
    insetTop: 47,
    insetBottom: 34,
    keyboardHeight: 336,
    handledByKeyboardAvoidingView: false,
  });
  assert.equal(androidLayout.backdropPaddingBottom, 336);

  const chromeSource = fs.readFileSync(path.join(repo, 'src/screens/Owner/chrome.tsx'), 'utf8');
  assert.match(chromeSource, /<KeyboardAvoidingView/);
  assert.match(chromeSource, /handledByKeyboardAvoidingView:\s*iosModalAvoidance/);

  const hookSource = fs.readFileSync(path.join(repo, 'src/hooks/useKeyboardHeight.ts'), 'utf8');
  assert.match(hookSource, /keyboardWillChangeFrame/);
  assert.match(hookSource, /Keyboard\.metrics/);
});

test('Split pay plans $100 cash + $49 saved card accurately, highlights selection, and routes directly to split checkout', () => {
  const money = loadSrc('src/owner/money.ts');
  const now = new Date('2026-12-21T16:00:00Z');
  const baseDesk = {
    gapNote: null,
    source: 'live',
    weekLabel: 'This week',
    pointsPerDollar: 100,
    books: [],
    catalog: [
      { id: 'pack-149', category: 'pack', name: '4-Pack Lessons', detail: '4 sessions', priceCents: 14900 },
    ],
    taxRateBps: 0,
    billing: { taxRateBps: 0, stripeConnected: true, stripeOnboardingStatus: 'connected', stripePayoutInterval: 'daily' },
    promos: [],
    pipeline: [],
    pipelineNote: null,
    tasks: [],
    reviews: { average: null, readyCount: 0, unrepliedCount: 0, connected: false, requestsSent: false, replied: false },
    checkout: {
      ...money.blankCheckout('fam-1', 'pack-149'),
      category: 'pack',
      cart: [{ id: 'pack-149', qty: 1 }],
      splitOn: true,
      splitFirst: 'cash',
      splitSecond: 'saved-card',
      splitFirstCents: 10000,
    },
    drafts: [],
    signup: money.blankSignup('pack-149'),
    waiverId: null,
  };

  // $149 split into $100 cash + $49 saved card succeeds for a member with a saved card
  const validSplit = money.planCharge(baseDesk, 0, 'Visa •• 4242', { method: 'cash' }, now);
  assert.equal(validSplit.ok, true);
  assert.equal(validSplit.totalCents, 14900);
  assert.match(validSplit.receipt, /\$100\.00 cash/);
  assert.match(validSplit.receipt, /\$49\.00 saved Visa •• 4242/);

  // Rejects saved-card leg if customer has no saved card on file
  const noCardSplit = money.planCharge(baseDesk, 0, null, { method: 'cash' }, now);
  assert.equal(noCardSplit.ok, false);
  assert.match(noCardSplit.error, /no saved card/i);

  // Allows $100 cash + $49 card link for walk-in
  const walkInSplit = money.planCharge(
    {
      ...baseDesk,
      checkout: { ...baseDesk.checkout, memberId: 'walk-in', splitFirst: 'cash', splitSecond: 'link', splitFirstCents: 10000 },
    },
    0,
    null,
    { method: 'cash' },
    now,
  );
  assert.equal(walkInSplit.ok, true);
  assert.match(walkInSplit.receipt, /\$100\.00 cash/);
  assert.match(walkInSplit.receipt, /\$49\.00 card link/);

  // Backend create-intent supports partial split_card_amount_cents
  const createIntentSource = fs.readFileSync(
    path.join(repo, 'portal/app/api/owner/pos/create-intent/route.ts'),
    'utf8',
  );
  assert.match(createIntentSource, /split_card_amount_cents/);
  assert.match(createIntentSource, /const chargeCents = splitCardAmountCents \?\? totals\.totalCents/);

  // Workspace handles splitOn BEFORE single-method saved-card branch
  const workspaceSource = fs.readFileSync(path.join(repo, 'src/owner/workspace.tsx'), 'utf8');
  const splitBranchIdx = workspaceSource.indexOf('if (current.money.checkout.splitOn)');
  const singleSavedIdx = workspaceSource.indexOf("if (planned.method === 'saved-card')");
  assert.ok(splitBranchIdx > 0 && singleSavedIdx > splitBranchIdx, 'splitOn branch must run before single-method saved-card branch');
  assert.match(workspaceSource, /split_card_amount_cents:\s*savedCardLeg\.amountCents/);

  // Screen renders active split summary, Edit button, selected highlights, and routes pay-primary directly for splitOn
  const screenSource = fs.readFileSync(path.join(repo, 'src/screens/Owner/TakePaymentScreen.tsx'), 'utf8');
  assert.match(screenSource, /testID="split-inline-summary"/);
  assert.match(screenSource, /testID="split-edit"/);
  assert.match(screenSource, /selected=\{checkout\.splitFirst === 'cash'\}/);
  assert.match(screenSource, /selected=\{checkout\.splitSecond === 'saved-card'\}/);
  assert.match(screenSource, /if \(checkout\.splitOn\)\s*\{\s*charge\(checkout\.splitFirst \?\? 'cash'\);\s*return;\s*\}/);
});

test('Native modal sheet coordinator queues handoffs until closing modal dismisses and keeps web synchronous', () => {
  const { createSheetCoordinator } = loadSrc('src/utils/sheetCoordinator.ts');
  const coord = createSheetCoordinator();

  // Open first sheet (e.g., Book Session member picker)
  coord.requestOpen('book-pick');
  assert.equal(coord.getPhase('book-pick'), 'open');
  assert.equal(coord.getPhase('book-session'), 'hidden');

  // Same-tick handoff: close first sheet and open second sheet
  coord.requestClose('book-pick');
  coord.requestOpen('book-session');
  assert.equal(coord.getPhase('book-pick'), 'closing');
  assert.equal(coord.getPhase('book-session'), 'queued');

  // Once first sheet finishes native dismissal, second sheet becomes open
  coord.notifyDismissed('book-pick');
  assert.equal(coord.getPhase('book-pick'), 'hidden');
  assert.equal(coord.getPhase('book-session'), 'open');

  // Closing a queued sheet removes it without disturbing active sheet
  coord.requestOpen('call-sheet');
  assert.equal(coord.getPhase('call-sheet'), 'queued');
  coord.requestClose('call-sheet');
  assert.equal(coord.getPhase('call-sheet'), 'hidden');
  assert.equal(coord.getPhase('book-session'), 'open');

  // Re-opening a closing sheet cancels dismissal cleanly
  coord.requestClose('book-session');
  assert.equal(coord.getPhase('book-session'), 'closing');
  coord.requestOpen('book-session');
  assert.equal(coord.getPhase('book-session'), 'open');

  // Releasing an active sheet on unmount promotes next queued sheet
  coord.requestOpen('next-sheet');
  coord.release('book-session');
  assert.equal(coord.getPhase('book-session'), 'hidden');
  assert.equal(coord.getPhase('next-sheet'), 'open');

  // Verify chrome.tsx wires coordinator on native with onDismiss + fallback timer and keeps web portal synchronous
  const chromeSource = fs.readFileSync(path.join(repo, 'src/screens/Owner/chrome.tsx'), 'utf8');
  assert.match(chromeSource, /nativeSheetCoordinator\.requestOpen\(sheetId\)/);
  assert.match(chromeSource, /nativeSheetCoordinator\.requestClose\(sheetId\)/);
  assert.match(chromeSource, /onDismiss=\{\(\) => nativeSheetCoordinator\.notifyDismissed\(sheetId\)\}/);
  assert.match(chromeSource, /ANDROID_DISMISS_FALLBACK_MS/);
  assert.match(chromeSource, /if \(isWeb && typeof document !== 'undefined'\)\s*\{\s*return createPortal\(layer, document\.body\);/);

  // Verify TodayScreen closes Calls Due before opening CallSheet and BookContactSearchSheet shows loading state at app start
  const todaySource = fs.readFileSync(path.join(repo, 'src/screens/Owner/TodayScreen.tsx'), 'utf8');
  assert.match(todaySource, /testID=\{`call-due-call-\$\{item\.id\}`\}[\s\S]*setCallsOpen\(false\);\s*setCallItem\(item\);/);
  const contactSearchSource = fs.readFileSync(path.join(repo, 'src/screens/Owner/BookContactSearchSheet.tsx'), 'utf8');
  assert.match(contactSearchSource, /testID="book-pick-loading"/);
});

test('BookSessionSheet guards non-UUID locationId, filters past slots on today, and avoids background selection resets', () => {
  const reactStub = {
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useRef: (v) => ({ current: v }),
    useState: (v) => [v, () => {}],
  };
  const rnStub = {
    Pressable: 'Pressable',
    StyleSheet: { create: (s) => s, hairlineWidth: 1 },
    Text: 'Text',
    View: 'View',
  };
  const dayBounds = loadSrc('src/owner/dayBounds.ts');
  const format = loadSrc('src/owner/format.ts');
  const ids = loadSrc('src/owner/ids.ts');
  const bookingAvailability = loadSrc('src/owner/bookingAvailability.ts', {
    './dayBounds': dayBounds,
    './format': format,
  });
  const bookSheet = loadSrc('src/screens/Owner/BookSessionSheet.tsx', {
    react: reactStub,
    'react-native': rnStub,
    'lucide-react-native': { Calendar: 'Calendar', Check: 'Check', ChevronDown: 'ChevronDown', ChevronUp: 'ChevronUp', Clock: 'Clock' },
    '@/api/bookings': {},
    '@/api/ownerCalendars': {},
    '@/owner/bookingAvailability': bookingAvailability,
    '@/owner/dayBounds': dayBounds,
    '@/owner/format': format,
    '@/owner/ids': ids,
    '@/owner/workspace': { useOwner: () => ({}) },
    '@/theme/ownerBright': { ownerHit: { min: 44, row: 52, primary: 52 } },
    '@/theme/ownerTheme': { useOwnerPalette: () => ({}) },
    '@/theme': { fontFamilies: {} },
    '@/utils/error': { errorMessage: (e) => String(e) },
    './chrome': { Pill: 'Pill', Sheet: 'Sheet' },
    '@/components/ui/Skeleton': {},
    './SuccessConfirmationModal': { SuccessConfirmationModal: 'SuccessConfirmationModal' },
  });

  // App-start non-UUID locationId guard
  assert.equal(bookSheet.shouldFetchLiveBookingOptions(false, ''), false);
  assert.equal(bookSheet.shouldFetchLiveBookingOptions(false, 'loc-south'), false);
  assert.equal(bookSheet.shouldFetchLiveBookingOptions(false, null), false);
  assert.equal(bookSheet.shouldFetchLiveBookingOptions(false, '44444444-4444-4444-8444-444444444444'), true);
  assert.equal(bookSheet.shouldFetchLiveBookingOptions(true, '44444444-4444-4444-8444-444444444444'), false);

  // Camp-only session type filter allows regular Group Class and hides Camp/Clinic types
  assert.equal(bookSheet.isCampOnlySessionType({ type_category: 'group', name: 'Group Class' }), false);
  assert.equal(bookSheet.isCampOnlySessionType({ type_category: 'group', name: 'Summer Baseball Camp' }), true);
  assert.equal(bookSheet.isCampOnlySessionType({ type_category: 'group', name: 'Pitching Clinic' }), true);
  assert.equal(bookSheet.isCampOnlySessionType({ type_category: 'private', name: 'Private Lesson' }), false);

  // Past time slot filtering on today's date (2026-12-21 12:15 PM America/Chicago = 18:15Z)
  const now = new Date('2026-12-21T18:15:00Z');
  const todaySlots = bookSheet.slotTimes(
    '2026-12-21',
    'America/Chicago',
    60,
    [{ start_time: '09:00', end_time: '17:00' }],
    now,
  );
  assert.ok(todaySlots.length > 0);
  assert.equal(todaySlots[0].startIso, '2026-12-21T18:30:00.000Z');
  assert.equal(todaySlots[todaySlots.length - 1].startIso, '2026-12-21T22:00:00.000Z');
  assert.ok(todaySlots.every((slot) => new Date(slot.startIso).getTime() > now.getTime()));

  // Future day retains all slots starting from 09:00 AM Chicago (15:00Z)
  const tomorrowSlots = bookSheet.slotTimes(
    '2026-12-22',
    'America/Chicago',
    60,
    [{ start_time: '09:00', end_time: '17:00' }],
    now,
  );
  assert.equal(tomorrowSlots[0].startIso, '2026-12-22T15:00:00.000Z');
  assert.equal(tomorrowSlots.length, 15);

  // Background floor refreshes (owner.today?.sessions) must not be in BookSessionSheet effect dependency arrays
  const bookSheetSource = fs.readFileSync(path.join(repo, 'src/screens/Owner/BookSessionSheet.tsx'), 'utf8');
  assert.match(bookSheetSource, /testID="book-loading"/);
  assert.match(bookSheetSource, /testID="book-past-due-warning"/);
  assert.doesNotMatch(bookSheetSource, /\[visible,[^\]]*owner\.today\?\.sessions/);
});

test('Past-due membership status is preserved and surfaced on Member Profile and BookSessionSheet', () => {
  const liveSource = fs.readFileSync(path.join(repo, 'src/owner/live.ts'), 'utf8');
  assert.match(liveSource, /export function mapMembershipStatus/);
  assert.match(liveSource, /if \(status === 'payment_overdue'\) return 'payment_overdue';/);
  assert.match(liveSource, /status:\s*mapMembershipStatus\(membership\?\.status\)/);

  const logic = loadSrc('src/owner/logic.ts', {
    './dayBounds': loadSrc('src/owner/dayBounds.ts'),
    './format': loadSrc('src/owner/format.ts'),
  });
  assert.equal(
    logic.membershipStateLabel({
      status: 'payment_overdue',
      cancelling: false,
      expiringPack: false,
      packName: 'Unlimited',
      autoRenews: false,
      contactKind: 'member',
    }),
    'Past due',
  );

  const profileSource = fs.readFileSync(path.join(repo, 'src/screens/Owner/MemberProfileScreen.tsx'), 'utf8');
  assert.match(profileSource, /testID="profile-status-badge"/);
  assert.match(profileSource, /resolveMemberStatusBadge\(effectiveDetail, member\.status\)/);
  const badgeSource = fs.readFileSync(path.join(repo, 'src/owner/memberDetail.ts'), 'utf8');
  assert.match(badgeSource, /raw === 'payment_overdue'\) return \{ label: 'Payment Overdue', tone: 'danger' \}/);

  const bookSheetSource = fs.readFileSync(path.join(repo, 'src/screens/Owner/BookSessionSheet.tsx'), 'utf8');
  assert.match(bookSheetSource, /const isPastDue = member\?\.status === 'payment_overdue'/);
  assert.match(bookSheetSource, /const canConfirm = !busy && !isPastDue && !showingLoading/);
  assert.match(bookSheetSource, /disabled=\{!canConfirm\}/);
});
