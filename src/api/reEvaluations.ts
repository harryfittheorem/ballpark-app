import { supabaseExt as supabase } from '@/lib/supabase';

export interface ReEvaluation {
  id: string;
  tenant_id: string;
  kid_id: string;
  location_id: string;
  evaluated_by: string;
  evaluated_on: string;        // ISO date YYYY-MM-DD
  avg_exit_velocity: number | null;
  peak_exit_velocity: number | null;
  notes: string | null;
  next_evaluation_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateReEvaluationInput {
  tenant_id: string;
  kid_id: string;
  location_id: string;
  evaluated_on: string;
  avg_exit_velocity?: number | null;
  peak_exit_velocity?: number | null;
  notes?: string | null;
  next_evaluation_date?: string | null;
}

export async function listReEvaluationsForKid(kidId: string): Promise<ReEvaluation[]> {
  const { data, error } = await supabase
    .from('re_evaluations')
    .select('*')
    .eq('kid_id', kidId)
    .order('evaluated_on', { ascending: false });
  if (error) throw error;
  return (data ?? []) as ReEvaluation[];
}

export async function getLatestReEvaluation(kidId: string): Promise<ReEvaluation | null> {
  const { data, error } = await supabase
    .from('re_evaluations')
    .select('*')
    .eq('kid_id', kidId)
    .order('evaluated_on', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data as ReEvaluation | null;
}

export async function createReEvaluation(input: CreateReEvaluationInput): Promise<ReEvaluation> {
  const { data: authData } = await supabase.auth.getUser();
  const userId = authData.user?.id;
  if (!userId) throw new Error('Not authenticated');
  const { data, error } = await supabase
    .from('re_evaluations')
    .insert({ ...input, evaluated_by: userId })
    .select()
    .single();
  if (error) throw error;
  return data as ReEvaluation;
}
