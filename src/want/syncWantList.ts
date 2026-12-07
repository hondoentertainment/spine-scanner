import { supabase } from '../lib/supabase.ts';
import { e2eHooksEnabled } from '../lib/e2eHooks.ts';
import { useAuthStore } from '../store/useAuthStore.ts';
import { supabaseShareDirectory } from '../sharing/shareClient.ts';
import type { WantedBook } from './wantList.ts';

/** Push the device list when a signed-in reader changes it. Failures stay quiet; sharing reports them. */
export function queueWantSync(items: WantedBook[]): void {
  if (e2eHooksEnabled() || !supabase) return;
  const userId = useAuthStore.getState().user?.id;
  if (!userId) return;
  void supabaseShareDirectory(supabase).replaceWanted(userId, items).catch(() => undefined);
}
