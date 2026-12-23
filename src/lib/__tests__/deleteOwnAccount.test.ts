import { beforeEach, describe, expect, it, vi } from 'vitest';

const supabaseState = vi.hoisted(() => ({
  configured: true,
  sessionUserId: 'user-self' as string | null,
  sessionError: null as { message: string } | null,
  rpc: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock('../supabase', () => ({
  get supabase() {
    if (!supabaseState.configured) return null;
    return {
      auth: {
        getSession: (...args: unknown[]) => supabaseState.getSession(...args),
      },
      rpc: (...args: unknown[]) => supabaseState.rpc(...args),
    };
  },
}));

vi.mock('../errorMonitoring', () => ({
  addBreadcrumb: vi.fn(),
  captureException: vi.fn(),
}));

vi.mock('../../want/syncWantList', () => ({
  pauseWantSync: vi.fn(),
  resumeWantSync: vi.fn(),
  wantSyncIdle: vi.fn().mockResolvedValue(undefined),
}));

import { deleteOwnAccount } from '../deleteOwnAccount';
import { captureException } from '../errorMonitoring';
import { pauseWantSync, resumeWantSync, wantSyncIdle } from '../../want/syncWantList';

describe('deleteOwnAccount', () => {
  beforeEach(() => {
    supabaseState.configured = true;
    supabaseState.sessionUserId = 'user-self';
    supabaseState.sessionError = null;
    supabaseState.rpc.mockReset();
    supabaseState.getSession.mockReset();
    supabaseState.getSession.mockImplementation(async () => ({
      data: {
        session: supabaseState.sessionUserId
          ? { user: { id: supabaseState.sessionUserId } }
          : null,
      },
      error: supabaseState.sessionError,
    }));
    supabaseState.rpc.mockResolvedValue({ error: null });
    vi.mocked(captureException).mockClear();
    vi.mocked(pauseWantSync).mockClear();
    vi.mocked(resumeWantSync).mockClear();
    vi.mocked(wantSyncIdle).mockReset();
    vi.mocked(wantSyncIdle).mockResolvedValue(undefined);
  });

  it('calls the self-only RPC with no user id', async () => {
    await expect(deleteOwnAccount('user-self')).resolves.toEqual({ ok: true });
    expect(supabaseState.rpc).toHaveBeenCalledTimes(1);
    expect(supabaseState.rpc).toHaveBeenCalledWith('delete_own_account');
    expect(supabaseState.rpc.mock.calls[0]).toHaveLength(1);
    expect(pauseWantSync).toHaveBeenCalledOnce();
    expect(resumeWantSync).not.toHaveBeenCalled();
  });

  it('refuses to delete when nobody is signed in', async () => {
    supabaseState.sessionUserId = null;
    await expect(deleteOwnAccount('user-self')).resolves.toMatchObject({
      ok: false,
      code: 'signed_out',
    });
    expect(supabaseState.rpc).not.toHaveBeenCalled();
  });

  it('does not pretend success when the deletion function is missing', async () => {
    supabaseState.rpc.mockResolvedValue({
      error: {
        code: 'PGRST202',
        message: 'Could not find the function public.delete_own_account without parameters in the schema cache',
      },
    });

    await expect(deleteOwnAccount('user-self')).resolves.toEqual({
      ok: false,
      code: 'unavailable',
      message: 'Account deletion is not available on this server yet. Your account was not deleted.',
    });
    expect(resumeWantSync).toHaveBeenCalledOnce();
    expect(captureException).not.toHaveBeenCalled();
  });

  it('returns failed when the server rejects deletion', async () => {
    supabaseState.rpc.mockResolvedValue({
      error: { code: '42501', message: 'permission denied' },
    });

    await expect(deleteOwnAccount('user-self')).resolves.toMatchObject({
      ok: false,
      code: 'failed',
    });
    expect(resumeWantSync).toHaveBeenCalledOnce();
    expect(captureException).toHaveBeenCalledOnce();
  });

  it('returns failed when the RPC throws', async () => {
    supabaseState.rpc.mockRejectedValue(new Error('network down'));
    await expect(deleteOwnAccount('user-self')).resolves.toMatchObject({
      ok: false,
      code: 'failed',
    });
    expect(resumeWantSync).toHaveBeenCalledOnce();
  });

  it('returns unavailable when cloud sign-in is not configured', async () => {
    supabaseState.configured = false;
    await expect(deleteOwnAccount('user-self')).resolves.toMatchObject({
      ok: false,
      code: 'unavailable',
    });
    expect(supabaseState.rpc).not.toHaveBeenCalled();
  });

  it('does not delete a different account than the one that was confirmed', async () => {
    supabaseState.sessionUserId = 'user-other';
    await expect(deleteOwnAccount('user-self')).resolves.toMatchObject({
      ok: false,
      code: 'account_changed',
    });
    expect(supabaseState.rpc).not.toHaveBeenCalled();
    expect(pauseWantSync).not.toHaveBeenCalled();
  });

  it('aborts if the session changes while waiting to delete', async () => {
    vi.mocked(wantSyncIdle).mockImplementation(async () => {
      supabaseState.sessionUserId = 'user-other';
    });
    await expect(deleteOwnAccount('user-self')).resolves.toMatchObject({
      ok: false,
      code: 'account_changed',
    });
    expect(supabaseState.rpc).not.toHaveBeenCalled();
    expect(resumeWantSync).toHaveBeenCalledOnce();
  });
});
