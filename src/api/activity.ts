import { supabase } from '@/lib/supabase';

/**
 * Updates families.last_active_at for the signed-in parent.
 * Called on app foreground and after sign-in.
 * Fire-and-forget — never throws, never blocks UI.
 */
export function updateLastActive(): void {
  supabase.auth.getUser().then(({ data }) => {
    const userId = data.user?.id;
    if (!userId) return;
    supabase
      .from('families')
      .update({ last_active_at: new Date().toISOString() })
      .eq('parent_user_id', userId)
      .then(() => {});
  });
}
