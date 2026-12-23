import { supabase } from './supabase.ts';
import { addBreadcrumb, captureException } from './errorMonitoring.ts';
import { pauseWantSync, resumeWantSync, wantSyncIdle } from '../want/syncWantList.ts';

export type DeleteOwnAccountResult =
  | { ok: true }
  | { ok: false; code: 'signed_out' | 'unavailable' | 'failed'; message: string };

function missingDeleteFunction(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const message = (error.message ?? '').toLowerCase();
  return error.code === 'PGRST202'
    || error.code === '42883'
    || message.includes('could not find the function')
    || (message.includes('delete_own_account') && message.includes('does not exist'));
}

/**
 * Deletes the signed-in user's auth account and cloud rows.
 * The server uses the session user only. This client never sends a user id,
 * so another account cannot be targeted from the browser.
 * If the database function is missing, this returns unavailable and does not
 * pretend the account was removed.
 */
export async function deleteOwnAccount(): Promise<DeleteOwnAccountResult> {
  if (!supabase) {
    return {
      ok: false,
      code: 'unavailable',
      message: 'Cloud sign-in is not set up for this install.',
    };
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (sessionError || !userId) {
    return {
      ok: false,
      code: 'signed_out',
      message: 'Sign in to delete this account.',
    };
  }

  addBreadcrumb('auth', 'Deleting own account', { userId });
  pauseWantSync();
  await wantSyncIdle();

  try {
    const { error } = await supabase.rpc('delete_own_account');
    if (error) {
      resumeWantSync();
      if (missingDeleteFunction(error)) {
        return {
          ok: false,
          code: 'unavailable',
          message: 'Account deletion is not available on this server yet. Your account was not deleted.',
        };
      }
      captureException(error, { area: 'deleteOwnAccount', userId });
      return {
        ok: false,
        code: 'failed',
        message: 'Could not delete this account. Your account was not deleted.',
      };
    }
    return { ok: true };
  } catch (err) {
    resumeWantSync();
    const error = err instanceof Error ? err : new Error('Could not delete this account.');
    captureException(error, { area: 'deleteOwnAccount', userId });
    return {
      ok: false,
      code: 'failed',
      message: 'Could not delete this account. Your account was not deleted.',
    };
  }
}
