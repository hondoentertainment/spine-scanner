import { describe, expect, it } from 'vitest';
import { runOrderedReplacements, wantedFromRemoteRow } from '../syncWantList';
import type { WantedBook } from '../wantList';

function book(title: string): WantedBook {
  return {
    id: title,
    isbn: '',
    title,
    author: 'Ada',
    coverImg: '',
    pageCount: 0,
    seriesName: '',
    source: 'search',
    addedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('want list sync', () => {
  it('reads a cloud row and ignores private fields that are not on the list', () => {
    const parsed = wantedFromRemoteRow({
      id: 'want-1',
      title: 'Dune',
      author: 'Frank Herbert',
      isbn: '9780441172719',
      cover_img: 'https://covers.example/dune.jpg',
      page_count: 412,
      series_name: '',
      source: 'isbn',
      added_at: '2026-05-01T00:00:00.000Z',
      notes: 'E2E_PRIVATE_NOTE',
    });
    expect(parsed?.title).toBe('Dune');
    expect(parsed && 'notes' in parsed).toBe(false);
    expect(wantedFromRemoteRow({ title: 'Dune' })).toBeNull();
  });

  it('finishes an older replacement before sending the newer list', async () => {
    const sent: string[][] = [];
    let releaseFirst: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let startedFirst: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      startedFirst = resolve;
    });
    let items = [book('A')];
    const dirty = { value: true };
    const done = runOrderedReplacements(
      'ada',
      () => dirty.value,
      () => { dirty.value = false; },
      () => items,
      async (_userId, next) => {
        sent.push(next.map((item) => item.title));
        if (sent.length === 1) {
          startedFirst();
          await gate;
        }
      },
    );

    await started;
    items = [book('A'), book('B')];
    dirty.value = true;
    releaseFirst();
    await done;

    expect(sent).toEqual([['A'], ['A', 'B']]);
  });

  it('does not replace the cloud list when the cloud copy could not be loaded', async () => {
    const sent: string[][] = [];
    const dirty = { value: true };
    await runOrderedReplacements(
      'ada',
      () => dirty.value,
      () => { dirty.value = false; },
      () => [book('Only local')],
      async (_userId, next) => {
        sent.push(next.map((item) => item.title));
      },
      async () => false,
    );
    expect(sent).toEqual([]);
  });
});
