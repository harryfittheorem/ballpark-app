import { Link } from './PreviewRouter';
import type { CoachLessonDetail } from './ownerTypes';
import { MemberDetailContent } from './MemberDetailContent';
import { playerHref } from './playerLinks';
import { DEMO_MEMBER_DETAILS } from './demoMemberDetails';

export const metadata = { title: 'Player profile — Clubhouse by Infinite Hitting' };

export default function PlayerPage() {
  // Server access, queries and pagination are static fixtures in this reference.
  // Everything below the data boundary preserves the real page's rendered JSX.
  const id = 'k02';
  const detail = DEMO_MEMBER_DETAILS.d02;
  const player = {
    kid: { first_name: 'Tyler', last_name: 'Johnson', family_id: 'johnson-family' },
    memberships: [{
      id: detail.id, plan_name: detail.program, status: detail.status,
      started_at: '2024-03-05', plan_type: 'eft',
      sessions_remaining: null, sessions_total: null,
    }],
  };
  const selected = player.memberships[0];
  const paymentsPage = 1;
  const lessonsPage = 1;
  const pageSize = 50;
  const bookingOptions = {
    coaches: [{ id: 'alex', name: 'Coach Alex' }],
    sessionTypes: [{ id: 'team', name: 'Team Training', category: 'private', durationMinutes: 60 }],
    locations: [{ id: 'frisco', name: 'Infinite Hitting · Frisco' }],
  };
  const lessonHistory: { total: number; rows: CoachLessonDetail[] } = {
    total: 41,
    rows: [
      { id: 'lesson-1', kid_name: 'Tyler Johnson', scheduled_start: '2026-05-05T17:00:00', scheduled_end: '2026-05-05T18:00:00', actual_coach_name: 'Coach Alex', type_name: 'Team Training', status: 'completed', rating: 4 },
      { id: 'lesson-2', kid_name: 'Tyler Johnson', scheduled_start: '2026-04-28T17:00:00', scheduled_end: '2026-04-28T18:00:00', actual_coach_name: 'Coach Alex', type_name: 'Team Training', status: 'completed', rating: 5 },
      { id: 'lesson-3', kid_name: 'Tyler Johnson', scheduled_start: '2026-04-21T17:00:00', scheduled_end: '2026-04-21T18:00:00', actual_coach_name: 'Coach Alex', type_name: 'Team Training', status: 'completed', rating: 4 },
    ],
  };
  const payments = {
    count: 2,
    data: [
      { id: 'payment-1', membership_id: detail.id, created_at: '2026-05-05', amount_cents: 45000, payment_method: 'MC ·5555', status: 'paid' },
      { id: 'payment-2', membership_id: detail.id, created_at: '2026-04-05', amount_cents: 45000, payment_method: 'MC ·5555', status: 'paid' },
    ],
  };
  const paymentPageHref = (page: number) =>
    `/owner/players/${id}?${new URLSearchParams({ ...(selected ? { membership: selected.id } : {}), paymentsPage: String(page), lessonsPage: String(lessonsPage) })}#payment-history`;
  const lessonPageHref = (page: number) =>
    `/owner/players/${id}?${new URLSearchParams({ ...(selected ? { membership: selected.id } : {}), paymentsPage: String(paymentsPage), lessonsPage: String(page) })}#lesson-history`;

  const waiverStatus = 'signed' as const;
  const waiverSignedAt = '2024-03-05T15:00:00Z';

  return (
    <>
      <nav aria-label="Player history" className="owner-profile-nav">
        <strong style={{ alignSelf: 'center' }}>{[player.kid.first_name, player.kid.last_name].filter(Boolean).join(' ')}</strong>
        <Link href="/owner/members">All members</Link>
        <a href="#player-details">Profile</a>
        <a href="#lesson-history">Lesson history</a>
        <a href="#payment-history">Payment history</a>
        <a href="#package-history">Package history</a>
      </nav>
      <section id="player-details">
        {detail ? <MemberDetailContent key={detail.id} member={detail} bookingOptions={bookingOptions}
          waiverStatus={waiverStatus} waiverSignedAt={waiverSignedAt} /> :
          <h1>{[player.kid.first_name, player.kid.last_name].filter(Boolean).join(' ')} — no linked memberships</h1>}
      </section>
      <section id="lesson-history" className="owner-history-section">
        <h2>Session history</h2>
        <p>Completed, no-show, and cancelled training sessions recorded for this player. Instructor names reflect the actual recorded instructor.</p>
        {!lessonHistory.rows.length ? <p>{lessonsPage > 1 ? 'No sessions on this page.' : 'No session history recorded for this player.'}</p> :
          <div role="region" aria-label="Player session history" tabIndex={0} style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', textAlign: 'left' }}>
              <thead><tr><th>Player</th><th>Date &amp; time</th><th>Actual instructor</th><th>Session type</th><th>Status</th><th>Rating</th></tr></thead>
              <tbody>{lessonHistory.rows.map((lesson: CoachLessonDetail) => <tr key={lesson.id}>
                <td>{lesson.kid_name || 'Not recorded'}</td>
                <td>{formatLessonDateTime(lesson.scheduled_start, lesson.scheduled_end)}</td>
                <td>{lesson.actual_coach_name || 'Not recorded'}</td>
                <td>{lesson.type_name || 'Not recorded'}</td>
                <td>{lessonStatusLabel(lesson.status)}</td>
                <td>{lesson.rating == null ? 'Not rated' : `${lesson.rating}/5`}</td>
              </tr>)}</tbody>
            </table>
          </div>}
        <nav aria-label="Lesson history pages" className="owner-payment-tools">
          {lessonsPage > 1 && <Link href={lessonPageHref(lessonsPage - 1)}>Previous sessions</Link>}
          <span style={{ alignSelf: 'center' }}>Page {lessonsPage} · {lessonHistory.total} sessions</span>
          {lessonHistory.total > lessonsPage * pageSize && <Link href={lessonPageHref(lessonsPage + 1)}>Next sessions</Link>}
        </nav>
      </section>
      <section id="package-history" className="owner-history-section">
        <h2>Package history</h2>
        <p>All recorded memberships and packages for this player. Choose one to view its details.</p>
        {player.memberships.length === 0 ? <p>No package history recorded.</p> :
          <ul>{player.memberships.map(m => <li key={m.id}>
            <Link href={playerHref({ kidId: id, membershipId: m.id })!} aria-current={selected?.id === m.id ? 'true' : undefined}>
              {m.plan_name} — {m.status} — {m.started_at ? new Date(m.started_at).toLocaleDateString('en-US') : 'Start date unavailable'}
            </Link>
            {m.plan_type === 'otc' && <span> · Sessions remaining: {m.sessions_remaining ?? 'unavailable'} / {m.sessions_total ?? 'unavailable'}</span>}
          </li>)}</ul>}
      </section>
      <section id="payment-history" className="owner-history-section">
        <h2>Payment history</h2>
        <p>Recorded payment events across this player’s linked memberships. Currency is not supplied by these legacy records. No new charges are initiated here.
          {' '}Store-order failures are listed separately in <Link href="/owner/failed-payments">Failed Payments</Link>; they are not included in this membership history.
        </p>
        {!payments.data?.length ? <p>{paymentsPage > 1 ? 'No payments on this page.' : 'No recorded payments for this player.'}</p> :
          <div role="region" aria-label="Player payment history" tabIndex={0} style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', textAlign: 'left' }}>
              <thead><tr><th>Date</th><th>Package</th><th>Recorded amount</th><th>Method</th><th>Status</th></tr></thead>
              <tbody>{payments.data.map(p => <tr key={p.id}>
                <td>{new Date(p.created_at).toLocaleDateString('en-US')}</td>
                <td>{player.memberships.find(m => m.id === p.membership_id)?.plan_name ?? 'Unavailable'}</td>
                <td>{(p.amount_cents / 100).toFixed(2)}</td><td>{p.payment_method ?? 'Unavailable'}</td><td>{p.status}</td>
              </tr>)}</tbody>
            </table>
          </div>}
        <nav aria-label="Payment history pages" className="owner-payment-tools">
          {paymentsPage > 1 && <Link href={paymentPageHref(paymentsPage - 1)}>Previous payments</Link>}
          <span style={{ alignSelf: 'center' }}>Page {paymentsPage} · {payments.count ?? 0} recorded payments</span>
          {(payments.count ?? 0) > paymentsPage * pageSize && <Link href={paymentPageHref(paymentsPage + 1)}>Next payments</Link>}
        </nav>
      </section>
    </>
  );
}

function formatLessonDateTime(start: string, end: string): string {
  const startsAt = new Date(start);
  if (Number.isNaN(startsAt.getTime())) return 'Date and time unavailable';
  const startText = startsAt.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const endsAt = new Date(end);
  const endText = Number.isNaN(endsAt.getTime())
    ? ''
    : endsAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return endText ? `${startText} – ${endText}` : startText;
}

function lessonStatusLabel(status: string): string {
  if (status === 'completed') return 'Completed';
  if (status === 'no_show') return 'No-show';
  if (status === 'cancelled') return 'Cancelled';
  return status || 'Not recorded';
}
