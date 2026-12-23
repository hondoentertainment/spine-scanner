import { supabase } from '../lib/supabase.ts';
import { e2eHooksEnabled } from '../lib/e2eHooks.ts';
import { useAuthStore } from '../store/useAuthStore.ts';
import { supabaseShareDirectory } from '../sharing/shareClient.ts';
import { mergeWantLists, type WantedBook, type WantSource } from './wantList.ts';

type WantReader = () => WantedBook[];
type WantWriter = (items: WantedBook[]) => void;

let readItems: WantReader = () => [];
let writeItems: WantWriter = () => undefined;

const dirtyUsers = new Set<string>();
let draining = false;
let drainPromise: Promise<void> = Promise.resolve();
let paused = false;
let reconcileChain: Promise<boolean> = Promise.resolve(true);

/** The store registers itself so this module does not import the store. */
export function bindWantSync(reader: WantReader, writer: WantWriter): void {
  readItems = reader;
  writeItems = writer;
}

function isWantSource(value: string): value is WantSource {
  return value === 'search' || value === 'isbn' || value === 'recommendation';
}

export function wantedFromRemoteRow(row: unknown): WantedBook | null {
  if (!row || typeof row !== 'object') return null;
  const record = row as Record<string, unknown>;
  const id = typeof record.id === 'string' ? record.id : '';
  const title = typeof record.title === 'string' ? record.title.trim() : '';
  const author = typeof record.author === 'string' ? record.author.trim() : '';
  if (!id || !title || !author) return null;
  const source = typeof record.source === 'string' && isWantSource(record.source) ? record.source : 'search';
  const pageCount = typeof record.page_count === 'number' && record.page_count > 0 ? Math.round(record.page_count) : 0;
  return {
    id,
    isbn: typeof record.isbn === 'string' ? record.isbn : '',
    title,
    author,
    coverImg: typeof record.cover_img === 'string' ? record.cover_img : '',
    pageCount,
    seriesName: typeof record.series_name === 'string' ? record.series_name : '',
    source,
    addedAt: typeof record.added_at === 'string' && record.added_at ? record.added_at : new Date(0).toISOString(),
    ...(record.hide_from_share === true ? { hideFromShare: true } : {}),
  };
}

async function pullWanted(userId: string): Promise<WantedBook[]> {
  if (!supabase) return [];
  const selected = await supabase
    .from('want_to_read')
    .select('id, isbn, title, author, cover_img, page_count, series_name, source, added_at, hide_from_share')
    .eq('user_id', userId)
    .order('added_at', { ascending: false });
  const fallback = selected.error && /hide_from_share/i.test(selected.error.message ?? '')
    ? await supabase
      .from('want_to_read')
      .select('id, isbn, title, author, cover_img, page_count, series_name, source, added_at')
      .eq('user_id', userId)
      .order('added_at', { ascending: false })
    : selected;
  const { data, error } = fallback;
  if (error) throw error;
  return (Array.isArray(data) ? data : []).flatMap((row) => {
    const book = wantedFromRemoteRow(row);
    return book ? [book] : [];
  });
}

async function pullAndMerge(userId: string): Promise<boolean> {
  if (paused || e2eHooksEnabled() || !supabase) return !paused;
  try {
    const remote = await pullWanted(userId);
    if (paused || useAuthStore.getState().user?.id !== userId) return false;
    writeItems(mergeWantLists(readItems(), remote));
    return true;
  } catch {
    return false;
  }
}

/**
 * Load the account's cloud list into the device list. Replacements wait for
 * this, so a new browser cannot upload a one-book list over the saved one.
 * A failed load returns false and the replacement is skipped.
 */
export function reconcileWantCloud(userId: string): Promise<boolean> {
  const run = reconcileChain.then(() => pullAndMerge(userId), () => pullAndMerge(userId));
  reconcileChain = run;
  return run;
}

/**
 * One replacement at a time. Each pass sends the list as it is when that
 * pass starts, so a slow older request cannot delete a newer book.
 */
export async function runOrderedReplacements(
  userId: string,
  isDirty: () => boolean,
  clearDirty: () => void,
  read: () => WantedBook[],
  replace: (userId: string, items: WantedBook[]) => Promise<void>,
  ready: () => Promise<boolean> = async () => true,
): Promise<void> {
  while (isDirty()) {
    clearDirty();
    const loaded = await ready();
    if (!loaded) return;
    if (isDirty()) continue;
    await replace(userId, read());
  }
}

async function drain(userId: string): Promise<void> {
  if (draining || paused || !supabase) return;
  draining = true;
  try {
    await runOrderedReplacements(
      userId,
      () => dirtyUsers.has(userId) && !paused,
      () => { dirtyUsers.delete(userId); },
      readItems,
      async (id, items) => {
        if (!supabase || paused) return;
        await supabaseShareDirectory(supabase).replaceWanted(id, items);
      },
      () => reconcileWantCloud(userId),
    );
  } catch {
    // The next edit tries again. Sharing reports a hard failure itself.
  } finally {
    draining = false;
    if (dirtyUsers.has(userId) && !paused) {
      drainPromise = drain(userId);
    }
  }
}

/** Push the device list when a signed-in reader changes it. */
export function queueWantSync(): void {
  if (e2eHooksEnabled() || !supabase || paused) return;
  const userId = useAuthStore.getState().user?.id;
  if (!userId) return;
  dirtyUsers.add(userId);
  if (!draining) drainPromise = drain(userId);
}

/** Drop queued replacements before cloud rows are deleted. */
export function pauseWantSync(): void {
  paused = true;
  dirtyUsers.clear();
}

/** Resume want-list sync after a deletion attempt that did not remove the account. */
export function resumeWantSync(): void {
  paused = false;
}

/** Resolves when the current replacement, if any, has finished. */
export function wantSyncIdle(): Promise<void> {
  return drainPromise;
}
