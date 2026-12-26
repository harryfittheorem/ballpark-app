/**
 * Local augmentation of the generated Supabase Database types for the
 * `public.coach_messages` columns added by migration
 * `20260509000000_v07_parent_to_coach_messages.sql` (label, sender_display,
 * recipient_coach_user_id) and the `public.videos.purpose` value
 * `'parent_to_coach'`.
 *
 * This file is the SINGLE place that bridges the gap until
 * `src/types/database.ts` is regenerated against the dev DB. Use
 * `supabaseExt` from `@/lib/supabase` (re-exported below) wherever you
 * need to insert/select these columns with full type safety — no `any`
 * casts, no per-call workarounds.
 */

import type { Database } from './database';

type CoachMessagesTable = Database['public']['Tables']['coach_messages'];
type CoachMessagesExtRow = CoachMessagesTable['Row'] & {
  label: string | null;
  sender_display: string | null;
  recipient_coach_user_id: string | null;
};
type CoachMessagesExtInsert = CoachMessagesTable['Insert'] & {
  label?: string | null;
  sender_display?: string | null;
  recipient_coach_user_id?: string | null;
};
type CoachMessagesExtUpdate = CoachMessagesTable['Update'] & {
  label?: string | null;
  sender_display?: string | null;
  recipient_coach_user_id?: string | null;
};

/** `public.re_evaluations` (migration 20261210001100), missing from the generated file. */
type ReEvaluationRow = {
  id: string;
  tenant_id: string;
  kid_id: string;
  location_id: string;
  evaluated_by: string;
  evaluated_on: string;
  avg_exit_velocity: number | null;
  peak_exit_velocity: number | null;
  notes: string | null;
  next_evaluation_date: string | null;
  created_at: string;
  updated_at: string;
};
type ReEvaluationsTable = {
  Row: ReEvaluationRow;
  Insert: Partial<ReEvaluationRow> & Pick<ReEvaluationRow, 'tenant_id' | 'kid_id' | 'location_id' | 'evaluated_by'>;
  Update: Partial<ReEvaluationRow>;
  Relationships: [];
};

export type DatabaseExt = Omit<Database, 'public'> & {
  public: Omit<Database['public'], 'Tables'> & {
    Tables: Omit<Database['public']['Tables'], 'coach_messages'> & {
      re_evaluations: ReEvaluationsTable;
      coach_messages: Omit<CoachMessagesTable, 'Row' | 'Insert' | 'Update'> & {
        Row: CoachMessagesExtRow;
        Insert: CoachMessagesExtInsert;
        Update: CoachMessagesExtUpdate;
      };
    };
  };
};
