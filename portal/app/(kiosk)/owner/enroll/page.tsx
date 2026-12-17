import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { readAppRole, readTenantId } from '@/lib/auth';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { EnrollContent } from './EnrollContent';

export const metadata = {
  title: 'Enroll New Member — Ballpark',
};

export default async function EnrollPage({
  searchParams,
}: {
  searchParams?: Promise<{ resume?: string }>;
}) {
  const supabase = await createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) redirect('/login?reason=unauthenticated');

  const role = readAppRole(session);
  if (role !== 'owner' && role !== 'admin') redirect('/owner/members');

  const tenantId = readTenantId(session) ?? '';
  const resolvedSearch = searchParams ? await searchParams : {};
  const resumeMembershipId = resolvedSearch.resume?.trim() || null;

  const serviceClient = createServiceClient();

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
    resumeMembershipId
      ? serviceClient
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
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  let initialResume: {
    enrollmentIds: { familyId: string; kidId: string; membershipId: string };
    form: {
      parentFirstName: string;
      parentLastName: string;
      parentEmail: string;
      parentPhone: string;
      kidFirstName: string;
      kidLastName: string;
      kidBirthday: string;
      kidSport: string;
      ageGroup: string;
      planId: string;
      locationId: string;
    };
  } | null = null;

  if (resumeRes.data) {
    const row = resumeRes.data;
    const kid = row.kids as unknown as {
      first_name: string;
      last_name: string | null;
      age_group: string | null;
      birthday: string | null;
      sport_type: string | null;
    };
    const fam = row.families as unknown as {
      parent_first_name: string;
      parent_last_name: string | null;
      parent_email: string;
      parent_phone: string | null;
      primary_location_id: string | null;
    };
    const { data: planMatch } = await serviceClient
      .from('membership_plans')
      .select('id')
      .eq('tenant_id', tenantId)
      .eq('name', row.plan_name)
      .limit(1)
      .maybeSingle();

    initialResume = {
      enrollmentIds: {
        familyId: row.family_id as string,
        kidId: row.kid_id as string,
        membershipId: row.id as string,
      },
      form: {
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
      },
    };
  }

  const stripePublishableKey = process.env.STRIPE_PUBLISHABLE_KEY ?? null;

  const locationList = (locations ?? []) as Array<{
    id: string;
    name: string;
    stripe_onboarding_status: string | null;
  }>;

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
    />
  );
}
