-- Drop the coaching_message_boundary trigger that blocks all coach→family messages.
-- The trigger raised 'instructor_messaging_requires_adult_policy_approval' whenever
-- recipient_coach_user_id IS NULL — which is always true for outgoing coach messages
-- (coach is sender, not recipient). The policy gate is now handled at the RLS layer.
DROP TRIGGER IF EXISTS coaching_message_boundary ON public.coach_messages;
DROP FUNCTION IF EXISTS public.guard_coaching_message_boundary();
