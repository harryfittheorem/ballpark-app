import '@/app/glass-dashboard.css';
import '@/app/glass-owner.css';
import { ownerPage } from '@/lib/owner/scope';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import { readAppRole, readTenantId } from '@/lib/auth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { pickPortalLocation, PORTAL_LOCATION_COOKIE } from '@/lib/portalLocation';
import {
  ENROLLMENT_CATALOG,
  getOfferingById,
  isOfferingType,
  type OfferingBillingType,
  type OfferingType,
} from '@/lib/enrollmentCatalog';
import { EnrollContent } from './EnrollContent';
import type { EnrollFormData, PaymentSummaryItem } from './KioskStripePayment';

export const metadata = {
  title: 'Enroll New Member — Clubhouse',
};

type ResumeRow = {
  id: string;
  family_id: string;
  kid_id: string;
  plan_name: string;
  plan_type: string;
  amount_cents: number;
  status: string;
  offering_type?: string | null;
  offering_id?: string | null;
  billing_type?: string | null;
  kids: {
    first_name: string;
    last_name: string | null;
    age_group: string | null;
    birthday: string | null;
    sport_type: string | null;
  };
  families: {
    parent_first_name: string;
    parent_last_name: string | null;
    parent_email: string;
    parent_phone: string | null;
    primary_location_id: string | null;
  };
};

async function EnrollPage({
  searchParams,
}: {
  searchParams?: Promise<{ resume?: string; contact_id?: string; location_id?: string }>;
}) {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) redirect('/login?reason=unauthenticated');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') redirect('/owner/members');

  const tenantId = readTenantId(session) ?? '';
  const resolvedSearch = searchParams ? await searchParams : {};
  const resumeMembershipId = resolvedSearch.resume?.trim() || null;
  const initialContactId = resolvedSearch.contact_id?.trim() || null;
  const initialLocationId = resolvedSearch.location_id?.trim() || null;

  const serviceClient = createServiceClient();

  const loadResume = async (): Promise<{ data: ResumeRow | null }> => {
    if (!resumeMembershipId) return { data: null };
    const extended = await serviceClient
      .from('memberships')
      .select(`
        id,
        family_id,
        kid_id,
        plan_name,
        plan_type,
        amount_cents,
        status,
        offering_type,
        offering_id,
        billing_type,
        kids!inner(first_name, last_name, age_group, birthday, sport_type),
        families!inner(parent_first_name, parent_last_name, parent_email, parent_phone, primary_location_id)
      `)
      .eq('id', resumeMembershipId)
      .eq('tenant_id', tenantId)
      .eq('status', 'pending_enrollment')
      .maybeSingle();

    if (!extended.error) {
      return { data: extended.data as unknown as ResumeRow | null };
    }

    // Fallback when additive offering metadata columns are not yet pushed
    const fallback = await serviceClient
      .from('memberships')
      .select(`
        id,
        family_id,
        kid_id,
        plan_name,
        plan_type,
        amount_cents,
        status,
        kids!inner(first_name, last_name, age_group, birthday, sport_type),
        families!inner(parent_first_name, parent_last_name, parent_email, parent_phone, primary_location_id)
      `)
      .eq('id', resumeMembershipId)
      .eq('tenant_id', tenantId)
      .eq('status', 'pending_enrollment')
      .maybeSingle();

    return { data: fallback.data as unknown as ResumeRow | null };
  };

  // Load waiver + locations (+ optional pending_enrollment membership to resume) in parallel
  const [{ data: waiver }, { data: locations }, resumeRes] = await Promise.all([
    serviceClient
      .from('waivers')
      .select('id, version, effective_date, body_text')
      .eq('tenant_id', tenantId)
      .eq('is_active', true)
      .maybeSingle(),
    serviceClient
      .from('locations')
      .select('id, name, stripe_onboarding_status')
      .eq('tenant_id', tenantId)
      .order('name'),
    loadResume(),
  ]);

  let initialResume: {
    enrollmentIds: { familyId: string; kidId: string; membershipId: string };
    form: EnrollFormData;
    summary: PaymentSummaryItem;
  } | null = null;

  if (resumeRes.data) {
    const row = resumeRes.data;
    const kid = row.kids;
    const fam = row.families;

    const matchedCatalog =
      getOfferingById(row.offering_id) ??
      ENROLLMENT_CATALOG.find(
        (item) => item.name === row.plan_name && item.amountCents === row.amount_cents,
      ) ??
      null;

    const { data: planMatch } = matchedCatalog
      ? { data: null }
      : await serviceClient
          .from('membership_plans')
          .select('id')
          .eq('tenant_id', tenantId)
          .eq('name', row.plan_name)
          .limit(1)
          .maybeSingle();

    const resolvedOfferingType: OfferingType | '' = isOfferingType(row.offering_type)
      ? row.offering_type
      : (matchedCatalog?.offeringType ?? (row.plan_type === 'eft' ? 'membership' : ''));
    const resolvedBillingType: OfferingBillingType =
      row.billing_type === 'recurring' || row.billing_type === 'one_time' || row.billing_type === 'free'
        ? row.billing_type
        : row.plan_type === 'eft'
        ? 'recurring'
        : row.amount_cents === 0
        ? 'free'
        : 'one_time';

    initialResume = {
      enrollmentIds: {
        familyId: row.family_id,
        kidId: row.kid_id,
        membershipId: row.id,
      },
      form: {
        offeringType: resolvedOfferingType,
        offeringId: matchedCatalog?.id ?? (row.offering_id ?? ''),
        cageRentalType: matchedCatalog?.rentalType ?? '',
        cageDuration: matchedCatalog?.durationMinutes ?? '',
        campSessionId: '',
        parentFirstName: fam.parent_first_name ?? '',
        parentLastName: fam.parent_last_name ?? '',
        parentEmail: fam.parent_email ?? '',
        parentPhone: fam.parent_phone ?? '',
        kidFirstName: kid.first_name ?? '',
        kidLastName: kid.last_name ?? '',
        kidBirthday: kid.birthday ?? '',
        kidSport: kid.sport_type ?? '',
        ageGroup: kid.age_group ?? '',
        planId: (planMatch?.id as string | undefined) ?? '',
        locationId: fam.primary_location_id ?? '',
        existingFamilyId: row.family_id,
        existingKidId: row.kid_id,
        crmContactId: `family:${row.family_id}`,
      },
      summary: {
        name: row.plan_name,
        amountCents: row.amount_cents,
        planType: row.plan_type === 'eft' ? 'eft' : 'otc',
        billingType: resolvedBillingType,
      },
    };
  }

  const stripePublishableKey = process.env.STRIPE_PUBLISHABLE_KEY ?? null;

  const locationList = (locations ?? []) as Array<{
    id: string;
    name: string;
    stripe_onboarding_status: string | null;
  }>;

  // Single application-wide location resolution order:
  // 1. Explicit location_id handoff from Contacts ("Enroll Contact") if authorized
  // 2. Active application-wide location cookie (`portal-location`)
  // 3. First active location fallback via pickPortalLocation
  const cookieLocationId = (await cookies()).get(PORTAL_LOCATION_COOKIE)?.value ?? null;
  const resolvedLocationId =
    initialLocationId && locationList.some((l) => l.id === initialLocationId)
      ? initialLocationId
      : pickPortalLocation(locationList, cookieLocationId);

  return (
    <EnrollContent
      waiver={waiver ? {
        id: waiver.id as string,
        version: waiver.version as number,
        effective_date: waiver.effective_date as string,
        body_text: waiver.body_text as string,
      } : null}
      stripePublishableKey={stripePublishableKey}
      locations={locationList}
      initialResume={initialResume}
      initialContactId={initialContactId}
      initialLocationId={resolvedLocationId || null}
    />
  );
}

export default ownerPage(EnrollPage);
