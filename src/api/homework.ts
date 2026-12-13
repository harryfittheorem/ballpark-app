import type { SupabaseClient } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

const sb = supabase as unknown as SupabaseClient;

export type HomeworkPromptType = 'worked_on' | 'struggling_with';

export type HomeworkPromptDrill = {
  id: string;
  optionId: string;
  title: string;
  description: string | null;
  trainingVideoId: string | null;
  durationEstimateMinutes: number | null;
  pointReward: number;
  sortOrder: number;
};

export type HomeworkPromptOption = {
  id: string;
  promptType: HomeworkPromptType;
  label: string;
  sortOrder: number;
  drills: HomeworkPromptDrill[];
};

export type KidHomeworkCheckin = {
  id: string;
  workedOnOptionId: string | null;
  strugglingWithOptionId: string | null;
  createdAt: string;
};

export type SessionHomeworkSyncResult = {
  completedSessions: number;
  newlyAssignedCount: number;
  nextMilestoneSession: number | null;
};

export type SelfCheckHomeworkResult = {
  newlyAssignedCount: number;
  matchedDrillsCount: number;
  assignmentIds: string[];
};

type OptionRow = {
  id: string;
  prompt_type: HomeworkPromptType;
  label: string;
  sort_order: number;
};

type DrillRow = {
  id: string;
  option_id: string;
  title: string;
  description: string | null;
  training_video_id: string | null;
  duration_estimate_minutes: number | null;
  point_reward: number;
  sort_order: number;
};

type CheckinRow = {
  id: string;
  worked_on_option_id: string | null;
  struggling_with_option_id: string | null;
  created_at: string;
};

export async function listHomeworkPromptOptions(): Promise<HomeworkPromptOption[]> {
  const [optionsRes, drillsRes] = await Promise.all([
    sb
      .from('homework_prompt_options')
      .select('id, prompt_type, label, sort_order')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    sb
      .from('homework_prompt_drills')
      .select('id, option_id, title, description, training_video_id, duration_estimate_minutes, point_reward, sort_order')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
  ]);

  if (optionsRes.error) throw optionsRes.error;
  if (drillsRes.error) throw drillsRes.error;

  const drillsByOption = new Map<string, HomeworkPromptDrill[]>();
  for (const row of (drillsRes.data ?? []) as unknown as DrillRow[]) {
    const list = drillsByOption.get(row.option_id) ?? [];
    list.push({
      id: row.id,
      optionId: row.option_id,
      title: row.title,
      description: row.description,
      trainingVideoId: row.training_video_id,
      durationEstimateMinutes: row.duration_estimate_minutes,
      pointReward: row.point_reward,
      sortOrder: row.sort_order,
    });
    drillsByOption.set(row.option_id, list);
  }

  return ((optionsRes.data ?? []) as unknown as OptionRow[]).map((opt) => ({
    id: opt.id,
    promptType: opt.prompt_type,
    label: opt.label,
    sortOrder: opt.sort_order,
    drills: drillsByOption.get(opt.id) ?? [],
  }));
}

export async function getLatestHomeworkCheckin(kidId: string): Promise<KidHomeworkCheckin | null> {
  const { data, error } = await sb
    .from('kid_homework_checkins')
    .select('id, worked_on_option_id, struggling_with_option_id, created_at')
    .eq('kid_id', kidId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;
  const row = data as unknown as CheckinRow;
  return {
    id: row.id,
    workedOnOptionId: row.worked_on_option_id,
    strugglingWithOptionId: row.struggling_with_option_id,
    createdAt: row.created_at,
  };
}

export async function syncSessionHomeworkForKid(kidId: string): Promise<SessionHomeworkSyncResult> {
  const { data, error } = await sb.rpc('sync_session_homework_for_kid', {
    p_kid_id: kidId,
  });
  if (error) throw error;
  const row = (data ?? {}) as Record<string, unknown>;
  return {
    completedSessions: typeof row.completed_sessions === 'number' ? row.completed_sessions : 0,
    newlyAssignedCount: typeof row.newly_assigned_count === 'number' ? row.newly_assigned_count : 0,
    nextMilestoneSession:
      typeof row.next_milestone_session === 'number' ? row.next_milestone_session : null,
  };
}

export async function applySelfCheckHomework(input: {
  kidId: string;
  workedOnOptionId: string | null;
  strugglingWithOptionId: string | null;
}): Promise<SelfCheckHomeworkResult> {
  const { data, error } = await sb.rpc('apply_self_check_homework', {
    p_kid_id: input.kidId,
    p_worked_on_option_id: input.workedOnOptionId,
    p_struggling_with_option_id: input.strugglingWithOptionId,
  });
  if (error) throw error;
  const row = (data ?? {}) as Record<string, unknown>;
  const rawIds = Array.isArray(row.assignment_ids) ? row.assignment_ids : [];
  return {
    newlyAssignedCount: typeof row.newly_assigned_count === 'number' ? row.newly_assigned_count : 0,
    matchedDrillsCount: typeof row.matched_drills_count === 'number' ? row.matched_drills_count : 0,
    assignmentIds: rawIds.filter((v): v is string => typeof v === 'string'),
  };
}
