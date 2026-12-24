import type { CRMContext } from './http';
import type { SuiteCommand, SuiteSnapshot } from './suite-types';
import { assertUUID, literal, localSQL } from './local';
import { advanceWorkflowsAcrossLocations } from './workflow-runner';

const LEGACY_WORKFLOW_TRIGGERS = new Set([
  'lead_created',
  'stage_changed',
  'tag_changed',
  'booking',
  'attendance',
  'enrollment',
]);

const lastAutoAdvanceByLocation = new Map<string, number>();
const AUTO_ADVANCE_MIN_INTERVAL_MS = 15_000;

const devTestWatchers = new Map<string, { timer: ReturnType<typeof setInterval>; expiresAt: number; busy: boolean }>();
const DEV_TEST_POLL_MS = 5_000;
const DEV_TEST_WINDOW_MS = 5 * 60_000;

/**
 * In non-production dev previews, poll due workflow runs every 5s for 5 minutes after
 * `workflow_test_enroll` so Wait-gated test steps (1-minute compressed waits) are claimed
 * and executed by this dev server before production's 1-minute pg_cron intercepts them.
 * Completely disabled in production.
 */
function scheduleDevTestAdvance(location: string, preview: boolean) {
  if (process.env.NODE_ENV === 'production') return;
  const key = `${preview ? 'preview' : 'live'}:${location}`;
  const expiresAt = Date.now() + DEV_TEST_WINDOW_MS;
  const existing = devTestWatchers.get(key);
  if (existing) {
    existing.expiresAt = expiresAt;
    return;
  }
  const entry = {
    expiresAt,
    busy: false,
    timer: setInterval(() => {
      if (Date.now() > entry.expiresAt) {
        clearInterval(entry.timer);
        devTestWatchers.delete(key);
        return;
      }
      if (entry.busy) return;
      entry.busy = true;
      void advanceWorkflowsAcrossLocations({ locationId: location, preview })
        .catch(() => undefined)
        .finally(() => { entry.busy = false; });
    }, DEV_TEST_POLL_MS),
  };
  if (typeof entry.timer.unref === 'function') entry.timer.unref();
  devTestWatchers.set(key, entry);
}

function hasDispatchableWorkflowRuns(snap: SuiteSnapshot | null | undefined): boolean {
  const records = snap?.records;
  if (!Array.isArray(records)) return false;
  const now = Date.now();
  return records.some(r => {
    if (r.kind !== 'run') return false;
    const status = String(r.data?.status || '');
    if (status === 'pending_sms' || status === 'pending_email') return true;
    if (status === 'active' || status === 'waiting') {
      const nextAt = typeof r.data?.next_at === 'string' ? Date.parse(r.data.next_at) : NaN;
      return Number.isFinite(nextAt) && nextAt <= now;
    }
    return false;
  });
}

function toLegacySafeWorkflowSave(command: SuiteCommand): SuiteCommand {
  const trigger = typeof command.trigger === 'string' && LEGACY_WORKFLOW_TRIGGERS.has(command.trigger)
    ? command.trigger
    : 'tag_changed';
  const rawFilters = command.filters && typeof command.filters === 'object' && !Array.isArray(command.filters)
    ? (command.filters as Record<string, unknown>)
    : undefined;
  const filters = rawFilters
    ? Object.fromEntries(Object.entries(rawFilters).filter(([k]) => ['source', 'program', 'stage'].includes(k)))
    : undefined;
  return {
    ...command,
    trigger,
    ...(filters ? { filters } : {}),
  };
}

// crm_suite_snapshot_json returns the same snapshot without rebuilding the run
// history as jsonb. It needs a separately approved database install, so a
// missing function is remembered for a while and the original is used.
const JSON_SNAPSHOT_RETRY_MS = 10 * 60_000;
let jsonSnapshotRetryAt = 0;

async function readSnapshot(client: NonNullable<CRMContext['client']>, location: string, filter: Record<string, string>) {
  const args = { p_location: location, p_filter: filter };
  if (Date.now() >= jsonSnapshotRetryAt) {
    const result = await client.rpc('crm_suite_snapshot_json', args);
    if (result.error?.code !== 'PGRST202') return result;
    jsonSnapshotRetryAt = Date.now() + JSON_SNAPSHOT_RETRY_MS;
  }
  return client.rpc('crm_suite_snapshot', args);
}

export async function suiteRPC(ctx: CRMContext, location: string, command?: SuiteCommand, filter: Record<string, string> = {}) {
  const rpc = command ? 'crm_suite_execute' : 'crm_suite_snapshot';
  if (ctx.preview) {
    if (command?.kind === 'workflow_test_enroll') {
      const wfId = assertUUID(String(command.id || ''));
      const threadId = assertUUID(String(command.thread_id || ''));
      const snap = await localSQL(
        `SELECT crm_suite_test_enroll('${assertUUID(location)}','${wfId}','${threadId}',${literal(command.key)});`,
        ctx,
      ) as SuiteSnapshot;
      scheduleDevTestAdvance(location, true);
      try {
        await advanceWorkflowsAcrossLocations({ locationId: location, preview: true });
        return await localSQL(`SELECT crm_suite_snapshot('${assertUUID(location)}',${literal(filter)});`, ctx) as SuiteSnapshot;
      } catch {
        // Best-effort immediate advancement; background worker will retry.
      }
      return snap;
    }
    const baseCommand = command?.kind === 'workflow_save' ? toLegacySafeWorkflowSave(command) : command;
    const snap = await localSQL(`SELECT ${rpc}('${assertUUID(location)}',${literal(baseCommand || filter)});`, ctx) as SuiteSnapshot;
    if (command?.kind === 'workflow_save' && ('time_window' in command || 'stop_on_response' in command || 'triggers' in command)) {
      const targetId = typeof command.id === 'string' && command.id
        ? command.id
        : snap.workflows.find(w => w.name === command.name)?.id;
      if (targetId) {
        try {
          await localSQL(
            `SELECT crm_workflow_save_settings('${assertUUID(location)}','${assertUUID(targetId)}',${literal(command.time_window ?? null)},${Boolean(command.stop_on_response)},${literal(command.triggers ?? null)});`,
            ctx,
          );
          return await localSQL(`SELECT crm_suite_snapshot('${assertUUID(location)}',${literal(filter)});`, ctx) as SuiteSnapshot;
        } catch {
          // Migration not applied in local preview; return base snapshot.
        }
      }
    }
    if (command?.kind === 'workflow_enroll') {
      try {
        await advanceWorkflowsAcrossLocations({ locationId: location, preview: true });
        return await localSQL(`SELECT crm_suite_snapshot('${assertUUID(location)}',${literal(filter)});`, ctx) as SuiteSnapshot;
      } catch {
        // Best-effort immediate advancement; background worker will retry.
      }
    }
    return snap;
  }
  if (!ctx.client) throw new Error('Authenticated staff client required');
  if (command?.kind === 'workflow_test_enroll') {
    const wfId = assertUUID(String(command.id || ''));
    const threadId = assertUUID(String(command.thread_id || ''));
    const { data, error } = await ctx.client.rpc('crm_suite_test_enroll', {
      p_location: location,
      p_workflow: wfId,
      p_thread: threadId,
      p_key: command.key,
    });
    if (error) {
      throw new Error(
        error.code === 'PGRST202'
          ? 'Test workflow migration is not applied to this database yet.'
          : error.message,
      );
    }
    let snap = data as SuiteSnapshot;
    scheduleDevTestAdvance(location, false);
    try {
      await advanceWorkflowsAcrossLocations({ locationId: location, preview: false });
      const refreshed = await readSnapshot(ctx.client, location, filter);
      if (!refreshed.error && refreshed.data) snap = refreshed.data as SuiteSnapshot;
    } catch {
      // Best-effort immediate advancement; pg_cron worker will retry.
    }
    return snap;
  }
  const baseCommand = command?.kind === 'workflow_save' ? toLegacySafeWorkflowSave(command) : command;
  const { data, error } = command
    ? await ctx.client.rpc(rpc, { p_location: location, p_command: baseCommand })
    : await readSnapshot(ctx.client, location, filter);
  if (error) throw new Error(error.code === 'PGRST202' ? 'CRM expansion migration is not applied to this target. Use the isolated staging release.' : error.message);
  let snap = data as SuiteSnapshot;
  if (!command && hasDispatchableWorkflowRuns(snap)) {
    const last = lastAutoAdvanceByLocation.get(location) ?? 0;
    if (Date.now() - last >= AUTO_ADVANCE_MIN_INTERVAL_MS) {
      lastAutoAdvanceByLocation.set(location, Date.now());
      try {
        await advanceWorkflowsAcrossLocations({ locationId: location, preview: false });
        const refreshed = await readSnapshot(ctx.client, location, filter);
        if (!refreshed.error && refreshed.data) snap = refreshed.data as SuiteSnapshot;
      } catch {
        // Best-effort dispatch; pg_cron worker will retry.
      }
    }
  }
  if (command?.kind === 'workflow_enroll') {
    try {
      await advanceWorkflowsAcrossLocations({ locationId: location, preview: false });
      const refreshed = await readSnapshot(ctx.client, location, filter);
      if (!refreshed.error && refreshed.data) snap = refreshed.data as SuiteSnapshot;
    } catch {
      // Best-effort immediate advancement; pg_cron worker will retry.
    }
  }
  if (command?.kind === 'workflow_save' && ('time_window' in command || 'stop_on_response' in command || 'triggers' in command)) {
    const targetId = typeof command.id === 'string' && command.id
      ? command.id
      : snap.workflows.find(w => w.name === command.name)?.id;
    if (targetId) {
      const settingsRes = await ctx.client.rpc('crm_workflow_save_settings', {
        p_location: location,
        p_workflow_id: targetId,
        p_time_window: command.time_window ?? null,
        p_stop_on_response: Boolean(command.stop_on_response),
        ...(Array.isArray(command.triggers) ? { p_triggers: command.triggers } : {}),
      });
      if (!settingsRes.error) {
        const refreshed = await readSnapshot(ctx.client, location, filter);
        if (!refreshed.error && refreshed.data) snap = refreshed.data as SuiteSnapshot;
      } else if (settingsRes.error.code !== 'PGRST202') {
        throw new Error(settingsRes.error.message);
      }
    }
  }
  return snap;
}
// The same database function the snapshot reports as capabilities.manage. It
// covers location access itself, so no access reads as false.
async function suiteManager(ctx: CRMContext, location: string): Promise<boolean> {
  if (ctx.preview) return await localSQL(`SELECT crm_suite_manager('${assertUUID(location)}');`, ctx) === true;
  if (!ctx.client) throw new Error('Authenticated staff client required');
  const { data, error } = await ctx.client.rpc('crm_suite_manager', { p_location: location });
  if (error) throw new Error(error.message);
  return data === true;
}

export function suiteHandlers(resolve: (request: Request) => Promise<CRMContext>) {
  async function handle(request: Request, write: boolean) {
    try {
      if (write && !request.headers.get('content-type')?.includes('application/json')) return Response.json({ error: 'JSON action required' }, { status: 415 });
      if (write && Number(request.headers.get('content-length') || 0) > 600000) return Response.json({ error: 'Payload too large' }, { status: 413 });
      const ctx = await resolve(request), url = new URL(request.url);
      const text = write ? await request.text() : '';
      if (text.length > 600000) return Response.json({ error: 'Payload too large' }, { status: 413 });
      const body = write ? JSON.parse(text) : null;
      const location = body?.location_id || url.searchParams.get('location_id') || ctx.locations[0]?.id;
      if (!ctx.locations.some(l => l.id === location)) return Response.json({ code: 'permission_denied', error: 'Location not authorized. Ask the administrator to verify this account’s explicit location grant; opening the portal shell is not that grant.' }, { status: 403 });
      const command = body?.command as SuiteCommand | undefined;
      if (write && (!command || typeof command.kind !== 'string' || typeof command.key !== 'string')) return Response.json({ error: 'A typed action and stable key are required' }, { status: 400 });
      // Callers that need only part of the suite say so. Location checks above
      // apply to every part.
      const part = url.searchParams.get('part');
      if (!write && part === 'manage') return Response.json({ suite: { capabilities: { manage: await suiteManager(ctx, location) } }, actor_id: ctx.userId }, { headers: { 'Cache-Control': 'no-store' } });
      const filter = Object.fromEntries(['date_from','date_to','source'].map(key => [key, url.searchParams.get(key) || '']));
      for (const key of ['date_from','date_to']) if (filter[key] && !/^\d{4}-\d{2}-\d{2}$/.test(filter[key])) throw new Error('Use facility calendar dates YYYY-MM-DD');
      if (filter.date_from && filter.date_to && filter.date_from > filter.date_to) throw new Error('Start date must not follow end date');
      const suite = await suiteRPC(ctx, location, command, filter);
      if (url.searchParams.get('export') === '1') {
        if (!suite.capabilities.export) return Response.json({ error: 'Separate export permission required' }, { status: 403 });
        return Response.json({ generated_at: suite.generated_at, timezone: suite.timezone, reports: suite.reports }, { headers: { 'Content-Disposition': 'attachment; filename="crm-cohort-report.json"', 'Cache-Control': 'no-store' } });
      }
      // Run history is most of the payload and only Workflows, Recovery and a
      // contact's workflow list read it.
      const visible = part === 'no-runs' && Array.isArray(suite.records) ? { ...suite, records: suite.records.filter(r => r.kind !== 'run') } : suite;
      return Response.json({ suite: visible, actor_id: ctx.userId }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (failure) {
      const raw = failure instanceof Error ? failure.message : 'CRM request failed';
      const message = raw.includes('ERROR:') ? raw.split('ERROR:')[1].split('\n')[0].trim() : raw;
      return Response.json({ error: message.slice(0, 320) }, { status: /sign-in|permission|authorized|denied/i.test(message) ? 403 : 409, headers: { 'Cache-Control': 'no-store' } });
    }
  }
  return { GET: (r: Request) => handle(r, false), POST: (r: Request) => handle(r, true) };
}
