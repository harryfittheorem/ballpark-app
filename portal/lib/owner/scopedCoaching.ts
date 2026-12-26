import { createServiceClient } from '@/lib/supabase/serviceClient';
import type { CoachHoursRow, CoachLessonDetail } from '@/lib/supabase/ownerQueries';
import { activeOwnerScope } from './scopeStore';

/**
 * The history function answers for the whole business. For a location-scoped
 * owner, read the same lessons from their own locations' bookings instead, so
 * the total and pages match the rows. The kid was already verified. Null for
 * everyone else, who use the history function.
 */
export async function scopedCoachingHistory(kidId: string, page: number): Promise<{ rows: CoachLessonDetail[]; total: number } | null> {
  if (!activeOwnerScope()) return null;
  const from = (page - 1) * 50;
  const { data, error, count } = await createServiceClient().from('bookings')
    .select('id, scheduled_start, scheduled_end, status, actual_coach_id, kids(first_name, last_name), coaches!bookings_coach_id_fkey(first_name, last_name), session_types(name), lesson_ratings(score)', { count: 'exact' })
    .eq('kid_id', kidId).in('status', ['completed', 'no_show', 'cancelled'])
    .order('scheduled_start', { ascending: false }).order('id').range(from, from + 49);
  if (error && error.code !== 'PGRST103') throw new Error('Unable to load lesson history. Please retry.');
  type Named = { first_name: string | null; last_name: string | null };
  type Row = {
    id: string; scheduled_start: string; scheduled_end: string; status: string; actual_coach_id: string | null;
    kids: Named | null; coaches: Named | null; session_types: { name: string } | null; lesson_ratings: { score: number } | { score: number }[] | null;
  };
  const rows = (data ?? []) as unknown as Row[];
  const name = (person?: Named | null) => [person?.first_name, person?.last_name].filter(Boolean).join(' ') || null;
  const actualIds = [...new Set(rows.flatMap((row) => row.actual_coach_id ? [row.actual_coach_id] : []))];
  const actual = actualIds.length
    ? await createServiceClient().from('coaches').select('id, first_name, last_name').in('id', actualIds)
    : { data: [] };
  const coachNames = new Map((actual.data ?? []).map((coach) => [coach.id as string, name(coach as Named)]));
  return {
    total: count ?? 0,
    rows: rows.map((row) => ({
      id: row.id, kid_name: name(row.kids) ?? '', scheduled_start: row.scheduled_start, scheduled_end: row.scheduled_end,
      actual_coach_name: row.actual_coach_id ? coachNames.get(row.actual_coach_id) ?? null : null,
      scheduled_coach_name: name(row.coaches), type_name: row.session_types?.name ?? '', status: row.status,
      rating: (Array.isArray(row.lesson_ratings) ? row.lesson_ratings[0] : row.lesson_ratings)?.score ?? null,
    })),
  };
}

/** For a location-scoped owner, keeps the report's lessons at the owner's own locations and recounts from them. */
export async function limitCoachHours(rows: CoachHoursRow[]): Promise<CoachHoursRow[] | null> {
  if (!activeOwnerScope()) return rows;
  const ids = rows.flatMap((row) => row.lessons.map((lesson) => lesson.id));
  const allowed = new Set<string>();
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await createServiceClient().from('bookings').select('id').in('id', ids.slice(i, i + 150));
    if (error) return null;
    for (const row of data ?? []) allowed.add(row.id as string);
  }
  return rows.flatMap((row) => {
    const lessons = row.lessons.filter((lesson) => allowed.has(lesson.id));
    if (!lessons.length) return [];
    const completed = lessons.filter((lesson) => lesson.status === 'completed');
    // Same eligibility rule as get_coaching_report.
    const eligible = completed.filter((lesson) => row.coach_id !== 'unattributed'
      && Date.parse(lesson.scheduled_end) <= Date.now() && lesson.type_name.trim().toLowerCase() === 'hitting lesson');
    const ratings = eligible.flatMap((lesson) => lesson.rating == null ? [] : [Number(lesson.rating)]);
    return [{
      ...row, lessons,
      completed_count: completed.length,
      no_show_count: lessons.filter((lesson) => lesson.status === 'no_show').length,
      cancelled_count: lessons.filter((lesson) => lesson.status === 'cancelled').length,
      total_hours: completed.reduce((sum, lesson) => sum + (Date.parse(lesson.scheduled_end) - Date.parse(lesson.scheduled_start)) / 3_600_000, 0),
      avg_rating: ratings.length ? ratings.reduce((sum, value) => sum + value, 0) / ratings.length : null,
      rated_count: ratings.length,
      eligible_count: eligible.length,
    }];
  });
}
