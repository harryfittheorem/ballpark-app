import { receiptCardLabel, receiptDate, type EnrollmentReceipt } from './enrollReceipt';
import { initials } from './format';
import { blankCheckout, blankSignup, findPromo, isE2eLabel, moneyExact, signupFullName, splitPersonName } from './money';
import type {
  CheckoutDraft,
  DeskTask,
  MemberProfile,
  MoneyDesk,
  OwnerState,
  PromoOffer,
  SignupForm,
} from './types';

export type MoneyAction =
  | { type: 'checkout-patch'; patch: Partial<CheckoutDraft> }
  | { type: 'apply-promo'; code: string }
  | { type: 'remember-promo'; promo: PromoOffer }
  | { type: 'pos-catalog'; items: MoneyDesk['catalog'] }
  | { type: 'fail-charge'; message: string }
  | { type: 'complete-charge'; status: 'paid' | 'link-sent' | 'later'; receipt: string; last4: string | null; totalCents: number }
  | { type: 'retry-failed'; id: string; outcome: 'retried' | 'failed'; error: string | null }
  | { type: 'send-failed-link'; id: string }
  | { type: 'add-task'; task: DeskTask }
  | { type: 'complete-task'; id: string }
  | { type: 'send-review-requests' }
  | { type: 'reply-reviews' }
  | { type: 'save-draft' }
  | { type: 'resume-draft'; id: string }
  | { type: 'signup-patch'; patch: Partial<SignupForm> }
  | { type: 'signup-reset'; customerMode?: 'new' | 'existing'; keepPlan?: boolean }
  | { type: 'create-member'; memberId: string; familyId?: string | null; kidId?: string | null; membershipId?: string | null; receipt?: EnrollmentReceipt | null;
    /** Money taken (or knowingly deferred) without a portal receipt. */
    confirmed?: { amountCents: number | null; paymentMethod: string } | null }
  | { type: 'close-book-prompt' }
  | { type: 'close-payment-confirmation'; next?: 'book' }
  | { type: 'purge-e2e' };

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function withMoney(state: OwnerState, update: (money: MoneyDesk) => void): OwnerState {
  const next = clone(state);
  update(next.money);
  return next;
}

export function reduceMoney(state: OwnerState, action: MoneyAction): OwnerState {
  switch (action.type) {
    case 'checkout-patch': {
      const merged = { ...state.money.checkout, ...action.patch, error: action.patch.error ?? null };
      if (action.patch.method || action.patch.splitOn != null || action.patch.itemId || action.patch.cart) {
        merged.status = 'editing';
        merged.receipt = null;
      }
      if (JSON.stringify(merged) === JSON.stringify(state.money.checkout)) return state;
      return withMoney(state, (money) => {
        money.checkout = merged;
      });
    }
    case 'remember-promo':
      return withMoney(state, (money) => {
        money.promos = [
          action.promo,
          ...money.promos.filter((promo) => promo.code.toLowerCase() !== action.promo.code.toLowerCase()),
        ];
        money.checkout.promoCode = action.promo.code;
        money.checkout.promoError = null;
      });
    case 'pos-catalog':
      return withMoney(state, (money) => {
        money.catalog = [...money.catalog.filter((item) => item.category === 'membership'), ...action.items];
      });
    case 'apply-promo': {
      const promo = findPromo(state.money.promos, action.code);
      return withMoney(state, (money) => {
        if (!action.code.trim()) {
          money.checkout.promoCode = null;
          money.checkout.promoError = null;
          return;
        }
        if (!promo) {
          money.checkout.promoError = 'That promo code is not valid.';
          return;
        }
        money.checkout.promoCode = promo.code;
        money.checkout.promoError = null;
      });
    }
    case 'fail-charge':
      return withMoney(state, (money) => {
        money.checkout.status = 'failed';
        money.checkout.error = action.message;
        money.checkout.receipt = null;
      });
    case 'complete-charge':
      return withMoney(state, (money) => {
        money.checkout.status = action.status;
        money.checkout.error = null;
        money.checkout.receipt = action.receipt;
        money.checkout.last4 = action.last4;
        if (action.status === 'paid') {
          // A finished sale leaves nothing behind that could be charged again.
          money.checkout = {
            ...blankCheckout('', ''),
            category: money.checkout.category,
            receiptOn: money.checkout.receiptOn,
            status: 'paid',
            receipt: action.receipt,
            last4: action.last4,
          };
          const book = money.books.find((row) => row.locationId === state.locationId);
          if (book) {
            book.todayCents += action.totalCents;
            book.paidCount += 1;
          }
        }
      });
    case 'retry-failed':
      return withMoney(state, (money) => {
        for (const book of money.books) {
          const charge = book.failed.find((row) => row.id === action.id);
          if (!charge) continue;
          charge.state = action.outcome;
          charge.error = action.error;
        }
      });
    case 'send-failed-link':
      return withMoney(state, (money) => {
        for (const book of money.books) {
          const charge = book.failed.find((row) => row.id === action.id);
          if (charge) charge.state = 'link-sent';
        }
      });
    case 'add-task':
      return withMoney(state, (money) => {
        money.tasks = [action.task, ...money.tasks];
      });
    case 'complete-task':
      return withMoney(state, (money) => {
        const task = money.tasks.find((row) => row.id === action.id);
        if (task) task.done = true;
      });
    case 'send-review-requests':
      return withMoney(state, (money) => {
        money.reviews.requestsSent = true;
      });
    case 'reply-reviews':
      return withMoney(state, (money) => {
        money.reviews.replied = true;
        money.reviews.unrepliedCount = 0;
      });
    case 'save-draft':
      return withMoney(state, (money) => {
        const form = money.signup;
        const fullName = signupFullName(form);
        if (!fullName) return;
        const draft = {
          id: isE2eLabel(fullName) ? `e2e-draft-${fullName.trim().toLowerCase()}` : `draft-${fullName.trim().toLowerCase().replace(/\s+/g, '-')}`,
          name: fullName,
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          phone: form.phone.trim(),
          email: form.email.trim(),
          athlete: form.athlete.trim() || `${form.athleteFirstName} ${form.athleteLastName}`.trim(),
          athleteFirstName: form.athleteFirstName.trim(),
          athleteLastName: form.athleteLastName.trim(),
          birthday: form.birthday.trim(),
          ageGroup: form.ageGroup.trim(),
          sportType: form.sportType.trim(),
          planId: form.planId,
          waiver: form.waiver,
          signed: form.signed,
        };
        money.drafts = [draft, ...money.drafts.filter((row) => row.id !== draft.id)];
      });
    case 'resume-draft':
      return withMoney(state, (money) => {
        const draft = money.drafts.find((row) => row.id === action.id);
        if (!draft) return;
        const split = splitPersonName(draft.name);
        money.signup = {
          ...money.signup,
          name: draft.name,
          firstName: draft.firstName ?? split.firstName,
          lastName: draft.lastName ?? split.lastName,
          phone: draft.phone,
          email: draft.email,
          athlete: draft.athlete,
          athleteFirstName: draft.athleteFirstName ?? splitPersonName((draft.athlete.split('·')[0] ?? '').trim()).firstName,
          athleteLastName: draft.athleteLastName ?? splitPersonName((draft.athlete.split('·')[0] ?? '').trim()).lastName,
          birthday: draft.birthday ?? '',
          ageGroup: draft.ageGroup ?? '',
          sportType: draft.sportType ?? '',
          planId: draft.planId,
          waiver: draft.waiver,
          signed: draft.signed,
          signaturePaths: draft.signed ? money.signup.signaturePaths : [],
          signatureImageData: draft.signed ? money.signup.signatureImageData : null,
          status: 'editing',
          error: null,
          memberId: null,
          bookOpen: false,
          confirmation: null,
          enrollmentRequestId: null,
          enrollmentMembershipId: null,
          enrollmentFamilyId: null,
          enrollmentKidId: null,
        };
      });
    case 'signup-patch':
      return withMoney(state, (money) => {
        const prev = money.signup;
        const next = { ...prev, ...action.patch };
        if (action.patch.firstName != null || action.patch.lastName != null) {
          next.name = `${next.firstName} ${next.lastName}`.trim();
        } else if (action.patch.name != null && action.patch.firstName == null && action.patch.lastName == null) {
          const split = splitPersonName(action.patch.name);
          next.firstName = split.firstName;
          next.lastName = split.lastName;
        }
        const identityKeys: Array<keyof SignupForm> = [
          'name', 'firstName', 'lastName', 'phone', 'email',
          'athlete', 'athleteFirstName', 'athleteLastName', 'birthday', 'ageGroup', 'sportType',
          'customerMode', 'crmContactId', 'existingFamilyId', 'existingKidId',
          'planId', 'waiver', 'signatureImageData',
        ];
        const identityChanged = identityKeys.some(
          (key) => Object.prototype.hasOwnProperty.call(action.patch, key) && prev[key] !== next[key],
        );
        if (identityChanged && !Object.prototype.hasOwnProperty.call(action.patch, 'enrollmentRequestId')) {
          next.enrollmentRequestId = null;
          next.enrollmentMembershipId = null;
          next.enrollmentFamilyId = null;
          next.enrollmentKidId = null;
        }
        if (action.patch.status && action.patch.status !== 'created') next.confirmation = null;
        money.signup = next;
      });
    case 'signup-reset':
      return withMoney(state, (money) => {
        const defaultPlanId =
          (action.keepPlan !== false ? money.signup.planId : '')
          || money.catalog.find((item) => item.category === 'membership')?.id
          || '';
        money.signup = {
          ...blankSignup(defaultPlanId),
          customerMode: action.customerMode ?? 'new',
        };
        money.checkout.splitOn = false;
        money.checkout.splitFirst = null;
        money.checkout.splitSecond = null;
        money.checkout.splitFirstCents = null;
      });
    case 'create-member': {
      const next = clone(state);
      const form = next.money.signup;
      const plan = next.money.catalog.find((item) => item.id === form.planId);
      const resolvedKidId = action.kidId ?? `kid-${action.memberId}`;
      const resolvedFamilyId = action.familyId ?? action.memberId;
      const resolvedMembershipId = action.membershipId ?? `mem-${action.memberId}`;
      const member: MemberProfile = {
        id: action.memberId,
        kidId: resolvedKidId,
        familyId: resolvedFamilyId,
        name: form.name.trim(),
        initials: initials(form.name),
        status: 'active',
        waiverSigned: form.waiver === 'phone' && form.signed,
        parentName: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        points: 0,
        packName: plan?.name ?? 'Membership',
        credits: null,
        autoRenews: true,
        membershipId: resolvedMembershipId,
        atRisk: false,
        cancelling: false,
        expiringPack: false,
        lowCredits: false,
        locationId: next.locationId,
        cardLabel: next.money.checkout.last4 ? `Visa •• ${next.money.checkout.last4}` : null,
        lifetimeCents: 0,
        visits: [],
        purchases: [],
      };
      const receipt = action.receipt ?? null;
      if (receipt) {
        member.autoRenews = receipt.plan_type === 'eft';
        member.cardLabel = receiptCardLabel(receipt);
        member.lifetimeCents = receipt.amount_cents;
        member.purchases = [{
          id: receipt.payment_event_id,
          title: receipt.plan_name,
          when: receiptDate(receipt.paid_at),
          amount: moneyExact(receipt.amount_cents),
          reference: receipt.receipt_id,
        }];
      }
      next.members = [member, ...next.members.filter((row) => row.id !== member.id)];
      const book = next.money.books.find((row) => row.locationId === next.locationId);
      if (book) book.newMembers += 1;
      next.money.signup.status = 'created';
      next.money.signup.error = null;
      next.money.signup.memberId = member.id;
      // A confirmed enrollment shows its pop-up first; booking is its next step.
      const summary = receipt
        ? { amountCents: receipt.amount_cents, paymentMethod: receiptCardLabel(receipt) ?? 'Card' }
        : action.confirmed ?? null;
      next.money.signup.confirmation = summary
        ? { memberName: member.name, planName: receipt?.plan_name ?? member.packName, ...summary, receipt }
        : null;
      next.money.signup.bookOpen = !summary;
      if (summary) next.money.checkout.receipt = null;
      next.money.signup.enrollmentRequestId = null;
      next.money.signup.enrollmentMembershipId = null;
      next.money.signup.enrollmentFamilyId = null;
      next.money.signup.enrollmentKidId = null;
      return next;
    }
    case 'close-book-prompt':
      return withMoney(state, (money) => {
        money.signup.bookOpen = false;
      });
    case 'close-payment-confirmation':
      return withMoney(state, (money) => {
        money.signup.confirmation = null;
        if (action.next === 'book') money.signup.bookOpen = true;
      });
    case 'purge-e2e': {
      const next = clone(state);
      next.members = next.members.filter((member) => !isE2eLabel(member.name) && !isE2eLabel(member.id));
      next.money.drafts = next.money.drafts.filter((draft) => !isE2eLabel(draft.name) && !isE2eLabel(draft.id));
      next.money.tasks = next.money.tasks.filter((task) => !isE2eLabel(task.title) && !isE2eLabel(task.id));
      if (next.money.signup.memberId && isE2eLabel(next.money.signup.memberId)) {
        next.money.signup.memberId = null;
        next.money.signup.bookOpen = false;
        next.money.signup.confirmation = null;
      }
      return next;
    }
    default:
      return state;
  }
}
