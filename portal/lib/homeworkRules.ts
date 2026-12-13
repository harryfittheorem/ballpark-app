import type { SupabaseClient } from '@supabase/supabase-js';
import { getRequestAuth } from '@/lib/supabase/requestAuth';
import { readAppRole, readTenantId, type AppRole } from '@/lib/auth';

export type HomeworkPromptType = 'worked_on' | 'struggling_with';

export type HomeworkSessionRule = {
  id: string;
  tenant_id: string;
  session_number: number;
  title: string;
  description: string | null;
  training_video_id: string | null;
  duration_estimate_minutes: number | null;
  point_reward: number;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type HomeworkPromptDrill = {
  id: string;
  tenant_id: string;
  option_id: string;
  title: string;
  description: string | null;
  training_video_id: string | null;
  duration_estimate_minutes: number | null;
  point_reward: number;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type HomeworkPromptOption = {
  id: string;
  tenant_id: string;
  prompt_type: HomeworkPromptType;
  label: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  drills: HomeworkPromptDrill[];
};

export type HomeworkTrainingVideoOption = {
  id: string;
  title: string;
  category: string;
  duration_sec: number | null;
};

export type HomeworkRulesPayload = {
  sessionRules: HomeworkSessionRule[];
  promptOptions: HomeworkPromptOption[];
  trainingVideos: HomeworkTrainingVideoOption[];
};

const STAFF_ROLES: AppRole[] = ['owner', 'admin', 'super_admin'];

export async function resolveHomeworkStaffContext(): Promise<
  | { ok: true; userId: string; role: AppRole; tenantId: string }
  | { ok: false; status: 401 | 403; error: string }
> {
  const { user, session } = await getRequestAuth();
  if (!user) return { ok: false, status: 401, error: 'Authentication required' };

  let role = readAppRole(session);
  if (role === 'parent' && typeof user.app_metadata?.app_role === 'string') {
    const meta = user.app_metadata.app_role as AppRole;
    if (STAFF_ROLES.includes(meta)) role = meta;
  }

  if (!STAFF_ROLES.includes(role)) {
    return { ok: false, status: 403, error: 'Owner or admin access required' };
  }

  const tenantId = readTenantId(session);
  if (!tenantId) {
    return { ok: false, status: 403, error: 'Missing tenant scope' };
  }

  return { ok: true, userId: user.id, role, tenantId };
}

export async function loadHomeworkRulesForTenant(
  service: SupabaseClient,
  tenantId: string,
): Promise<HomeworkRulesPayload> {
  const fetchAll = async () => {
    const [rulesRes, optionsRes, drillsRes, videosRes] = await Promise.all([
      service
        .from('homework_session_rules')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('session_number', { ascending: true })
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true }),
      service
        .from('homework_prompt_options')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('prompt_type', { ascending: true })
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true }),
      service
        .from('homework_prompt_drills')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true }),
      service
        .from('training_videos')
        .select('id, title, category, duration_sec')
        .eq('tenant_id', tenantId)
        .not('published_at', 'is', null)
        .order('title', { ascending: true }),
    ]);

    if (rulesRes.error) throw new Error(rulesRes.error.message);
    if (optionsRes.error) throw new Error(optionsRes.error.message);
    if (drillsRes.error) throw new Error(drillsRes.error.message);

    return {
      rules: (rulesRes.data ?? []) as HomeworkSessionRule[],
      options: (optionsRes.data ?? []) as Omit<HomeworkPromptOption, 'drills'>[],
      drills: (drillsRes.data ?? []) as HomeworkPromptDrill[],
      videos: (videosRes.data ?? []) as HomeworkTrainingVideoOption[],
    };
  };

  let raw = await fetchAll();

  if (raw.rules.length === 0 && raw.options.length === 0) {
    const { error: seedErr } = await service.rpc('seed_default_homework_rules', {
      p_tenant_id: tenantId,
    });
    if (!seedErr) {
      raw = await fetchAll();
    }
  }

  const drillsByOption = new Map<string, HomeworkPromptDrill[]>();
  for (const drill of raw.drills) {
    const list = drillsByOption.get(drill.option_id) ?? [];
    list.push(drill);
    drillsByOption.set(drill.option_id, list);
  }

  const promptOptions: HomeworkPromptOption[] = raw.options.map((opt) => ({
    ...opt,
    drills: drillsByOption.get(opt.id) ?? [],
  }));

  return {
    sessionRules: raw.rules,
    promptOptions,
    trainingVideos: raw.videos,
  };
}

export function cleanTrimmedText(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

export function parseBoundedInt(
  value: unknown,
  min: number,
  max: number,
  fallback: number | null,
): number | null {
  if (value === null || value === undefined || value === '') return fallback;
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.round(n);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

export function isValidPromptType(value: unknown): value is HomeworkPromptType {
  return value === 'worked_on' || value === 'struggling_with';
}
