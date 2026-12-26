import { ownerPage } from '@/lib/owner/scope';
import { requireOwnerContext } from '@/lib/ownerAccess';
import { createServiceClient } from '@/lib/supabase/serviceClient';
import { AppointmentsContent } from './AppointmentsContent';
import { redirectLegacyCalendar } from '@/lib/calendar/go';

async function AppointmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirectLegacyCalendar('/owner/appointments', await searchParams, 'owner');
  const { tenantId } = await requireOwnerContext();
  const supabase = createServiceClient();

  // Prospect appointments = bookings linked to CRM leads (lead_appointment_id IS NOT NULL)
  // Also include any bookings with session_types that have type_category not in lesson/cage
  const { data: rows } = await supabase
    .from('bookings')
    .select(`
      id, scheduled_start, scheduled_end, status, notes,
      session_types(name, type_category),
      kids(first_name, last_name),
      locations(name)
    `)
    .eq('tenant_id', tenantId)
    .not('lead_appointment_id', 'is', null)
    .gte('scheduled_start', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
    .order('scheduled_start', { ascending: true })
    .limit(100);

  type Row = {
    id: string;
    scheduled_start: string | null;
    scheduled_end: string | null;
    status: string;
    notes: string | null;
    session_types: { name: string; type_category: string } | null;
    kids: { first_name: string; last_name: string | null } | null;
    locations: { name: string } | null;
  };

  const appointments = ((rows ?? []) as unknown as Row[]).map(r => ({
    id: r.id,
    start: r.scheduled_start,
    end: r.scheduled_end,
    status: r.status,
    notes: r.notes,
    sessionType: r.session_types?.name ?? 'Appointment',
    kidName: r.kids ? [r.kids.first_name, r.kids.last_name].filter(Boolean).join(' ') : 'Prospect',
    location: r.locations?.name ?? '—',
  }));

  return <AppointmentsContent appointments={appointments} />;
}

export default ownerPage(AppointmentsPage);
