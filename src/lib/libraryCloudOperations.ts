// Serialize scanner writes and full reconciliations for the same account.
// Hold the slot through applying the merge locally, so the next scan write
// sees the reconciled library, not the snapshot from before the merge.
const tails = new Map<string, Promise<void>>();

export function runLibraryCloudOperation<T>(userId: string, operation: () => Promise<T>): Promise<T> {
  const previous = tails.get(userId);
  const work = previous ? previous.then(operation) : operation();
  const tail = work.then(() => undefined, () => undefined);
  tails.set(userId, tail);
  void tail.then(() => {
    if (tails.get(userId) === tail) tails.delete(userId);
  });
  return work;
}
