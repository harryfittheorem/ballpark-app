import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ENROLLMENT_CATALOG,
  getRevenueCategoryForOfferingType,
  isOfferingType,
  type EnrollmentOffering,
} from '@/lib/enrollmentCatalog';

// One atomic tenant setting. Only a missing row means first use; an empty list is intentional.
const KEY = 'web_enrollment_offerings_v1';
export type ManagedOffering = EnrollmentOffering & { active: boolean; sortOrder: number };
export type Catalog = { revision: string; plans: ManagedOffering[] };
export class CatalogError extends Error {}

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new CatalogError(message);
}

function validate(plan: ManagedOffering) {
  check(isOfferingType(plan.offeringType), 'Choose an offering type.');
  check(
    typeof plan.id === 'string' && plan.id.length > 0 && typeof plan.active === 'boolean',
    'Invalid plan.',
  );
  check(
    typeof plan.name === 'string' && plan.name.trim() && plan.name.length <= 100,
    'Enter a plan name (up to 100 characters).',
  );
  check(
    typeof plan.description === 'string' && plan.description.length <= 2000,
    'Description must be 2,000 characters or fewer.',
  );
  check(
    Array.isArray(plan.benefits) &&
      plan.benefits.length <= 30 &&
      plan.benefits.every((b) => typeof b === 'string' && b.length <= 300),
    'Use up to 30 benefits, 300 characters each.',
  );
  check(
    Number.isInteger(plan.sortOrder) && plan.sortOrder >= 0 && plan.sortOrder <= 99999,
    'Choose a display order from 0 to 99999.',
  );
  const monthly = ['membership', 'individual_membership'].includes(plan.offeringType);
  check(
    Number.isInteger(plan.amountCents) &&
      plan.amountCents >= 0 &&
      plan.amountCents <= 99999999 &&
      (plan.amountCents >= 50 || (plan.amountCents === 0 && plan.offeringType === 'package')),
    'Paid plans must cost $0.50 to $999,999.99. Only packages can be free.',
  );
  check(
    plan.billingType === (monthly ? 'recurring' : plan.amountCents ? 'one_time' : 'free') &&
      plan.planType === (monthly ? 'eft' : 'otc'),
    'Invalid billing terms.',
  );
  const validCount = (value: number | null) =>
    value !== null && Number.isInteger(value) && value > 0 && value <= 9999;
  check(
    plan.offeringType === 'package' ? validCount(plan.lessonCount) : plan.lessonCount === null,
    'Enter a package lesson count from 1 to 9999.',
  );
  check(
    plan.lessonsPerMonth === null || (monthly && validCount(plan.lessonsPerMonth)),
    'Monthly lessons must be blank or between 1 and 9999.',
  );
  if (plan.offeringType === 'cage_rental')
    check(
      (plan.rentalType === 'team' || plan.rentalType === 'individual') &&
        (plan.durationMinutes === 30 || plan.durationMinutes === 60),
      'Choose a valid cage type and duration.',
    );
}

function validateCatalog(catalog: Catalog) {
  check(
    typeof catalog.revision === 'string' && catalog.revision && Array.isArray(catalog.plans),
    'Invalid catalog.',
  );
  const ids = new Set<string>(),
    rentals = new Set<string>(),
    names = new Set<string>();
  for (const plan of catalog.plans) {
    validate(plan);
    check(!ids.has(plan.id), 'Duplicate plan ID.');
    ids.add(plan.id);
    if (!plan.active) continue;
    const name = plan.offeringType + ':' + plan.name.trim().toLowerCase();
    check(!names.has(name), 'An active plan already uses that name. Choose a different name.');
    names.add(name);
    if (plan.offeringType === 'cage_rental') {
      const key = `${plan.rentalType}-${plan.durationMinutes}`;
      check(
        !rentals.has(key),
        'An active rate already exists for this rental type and duration. Edit or hide it first.',
      );
      rentals.add(key);
    }
  }
  catalog.plans.sort((a, b) => a.sortOrder - b.sortOrder);
  return catalog;
}

export async function readCatalog(db: SupabaseClient, tenantId: string) {
  const { data, error } = await db
    .from('tenant_settings')
    .select('value,updated_at')
    .eq('tenant_id', tenantId)
    .eq('key', KEY)
    .maybeSingle();
  if (error) throw new Error('Unable to load enrollment plans.');
  const catalog: Catalog = data
    ? JSON.parse(data.value)
    : {
        revision: 'defaults-v1',
        plans: ENROLLMENT_CATALOG.map((plan, i) => ({ ...plan, active: true, sortOrder: (i + 1) * 10 })),
      };
  return { catalog: validateCatalog(catalog), updatedAt: data?.updated_at ?? null };
}

function fromForm(form: FormData, existing?: ManagedOffering): ManagedOffering {
  const text = (field: string) => String(form.get(field) ?? '').trim();
  const type = text('offeringType');
  check(
    isOfferingType(type) && (!existing || existing.offeringType === type),
    'Choose a valid offering type.',
  );
  const monthly = type === 'membership' || type === 'individual_membership';
  check(/^\d{1,6}(\.\d{1,2})?$/.test(text('price')), 'Enter a price with up to two decimal places.');
  const amountCents = Math.round(Number(text('price')) * 100);
  const name = text('name');
  const count = text('lessons') ? Number(text('lessons')) : null;
  return {
    id: existing?.id ?? crypto.randomUUID(),
    offeringType: type,
    active: existing?.active ?? true,
    name,
    shortLabel: name,
    amountCents,
    sortOrder: Number(text('sortOrder')),
    description: text('description'),
    benefits: text('benefits')
      .split(/\r?\n/)
      .map((b) => b.trim())
      .filter(Boolean),
    billingType: monthly ? 'recurring' : amountCents ? 'one_time' : 'free',
    planType: monthly ? 'eft' : 'otc',
    revenueCategory: getRevenueCategoryForOfferingType(type),
    lessonCount: type === 'package' ? count : null,
    lessonsPerMonth: monthly ? count : null,
    ...(type === 'cage_rental'
      ? {
          rentalType: text('rentalType') as ManagedOffering['rentalType'],
          durationMinutes: Number(text('duration')) as 30 | 60,
        }
      : {}),
  };
}

const conflict = 'Another user changed the offerings. Reload this page before saving.';
export async function changeCatalog(db: SupabaseClient, tenantId: string, form: FormData) {
  const { catalog, updatedAt } = await readCatalog(db, tenantId);
  check(catalog.revision === form.get('revision'), conflict);
  const action = form.get('action');
  const plan = catalog.plans.find((p) => p.id === form.get('id'));
  if (action === 'create') catalog.plans.push(fromForm(form));
  else {
    check(plan, 'Offering not found. Reload this page.');
    if (action === 'edit') catalog.plans[catalog.plans.indexOf(plan)] = fromForm(form, plan);
    else if (action === 'delete') catalog.plans = catalog.plans.filter((p) => p.id !== plan.id);
    else if (action === 'hide' || action === 'show') plan.active = action === 'show';
    else throw new CatalogError('Unknown action.');
  }
  catalog.revision = crypto.randomUUID();
  const value = JSON.stringify(validateCatalog(catalog));
  // The unique tenant/key constraint protects first writes. Later edits compare the trigger timestamp.
  const table = db.from('tenant_settings');
  const write =
    updatedAt === null
      ? table.insert({ tenant_id: tenantId, key: KEY, value })
      : table.update({ value }).eq('tenant_id', tenantId).eq('key', KEY).eq('updated_at', updatedAt);
  const { data, error } = await write.select('id').maybeSingle();
  if (error && error.code !== '23505') throw new Error('Unable to save enrollment plans.');
  check(data && !error, conflict);
  return catalog;
}
