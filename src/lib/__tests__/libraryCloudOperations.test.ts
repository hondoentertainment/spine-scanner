import { describe, expect, it, vi } from 'vitest';
import { runLibraryCloudOperation } from '../libraryCloudOperations';

describe('same-account cloud operation ordering', () => {
  it('does not let another operation start until the first settles, even after a rejection', async () => {
    let reject!: (reason: Error) => void;
    const first = runLibraryCloudOperation('account', () => new Promise<void>((_, fail) => { reject = fail; }));
    const nextTask = vi.fn(async () => 'done');
    const next = runLibraryCloudOperation('account', nextTask);
    expect(nextTask).not.toHaveBeenCalled();

    reject(new Error('network failure'));
    await expect(first).rejects.toThrow('network failure');
    await expect(next).resolves.toBe('done');
    expect(nextTask).toHaveBeenCalledOnce();
  });

  it('lets a different signed-in account proceed without waiting on a previous account', async () => {
    let finish!: () => void;
    const first = runLibraryCloudOperation('account-a', () => new Promise<void>((resolve) => { finish = resolve; }));
    await expect(runLibraryCloudOperation('account-b', async () => 'account-b')).resolves.toBe('account-b');
    finish();
    await first;
  });
});
