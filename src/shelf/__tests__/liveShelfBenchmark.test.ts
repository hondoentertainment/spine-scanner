import { describe, expect, it } from 'vitest';
import { parseShelfBenchmarkInput, scoreLiveShelf } from '../liveShelfBenchmark.ts';

const first = { title: 'Harbor Field Notes', author: 'Avery North', isbn: '9780306406157' };
const other = { title: 'Maps of Winter', author: 'Mira Vale', isbn: '9780807083697' };

describe('live shelf benchmark', () => {
  it('counts correct suggestions, misses, and excess copies without inflating recall', () => {
    const score = scoreLiveShelf({
      expected: [first, first, other],
      observed: [first, first, first, { title: 'Unknown Title' }, { title: 'Wrong', author: 'Person' }],
    });
    expect(score.titleAuthor).toMatchObject({
      matched: 2, missed: 1, unmatched: 3, duplicateSuggestions: 1, precision: 0.4, recall: 2 / 3,
    });
    expect(score.edition).toMatchObject({ matched: 2, missed: 1, duplicateSuggestions: 1 });
    expect(score.observedMissingIsbn).toBe(2);
  });

  it('keeps title recognition independent from edition accuracy and normalizes ISBN-10', () => {
    const score = scoreLiveShelf({
      expected: [first, other],
      observed: [
        { title: ' HARBOR  FIELD NOTES ', author: 'avery north', isbn: '0-306-40615-2' },
        { ...other, isbn: '9780807083698' },
      ],
    });
    expect(score.titleAuthor).toMatchObject({ matched: 2, precision: 1, recall: 1 });
    expect(score.edition).toMatchObject({ matched: 1, missed: 1, precision: 1, recall: 0.5 });
    expect(score.observedInvalidIsbn).toBe(1);
  });

  it('does not invent precision or recall when a denominator is zero', () => {
    const empty = scoreLiveShelf({ expected: [], observed: [] });
    expect(empty.titleAuthor.precision).toBeNull();
    expect(empty.titleAuthor.recall).toBeNull();
    const missed = scoreLiveShelf({ expected: [first], observed: [] });
    expect(missed.titleAuthor.recall).toBe(0);
    expect(missed.titleAuthor.precision).toBeNull();
  });

  it('distinguishes repeated unrecognized identities from excess true copies', () => {
    const wrong = { title: 'Incorrect', author: 'Person' };
    const score = scoreLiveShelf({ expected: [first], observed: [wrong, wrong] });
    expect(score.titleAuthor).toMatchObject({ matched: 0, duplicateSuggestions: 0, repeatedUnknownSuggestions: 1 });
  });

  it('rejects malformed benchmark data and invalid ground truth', () => {
    expect(() => parseShelfBenchmarkInput({ expected: [], observed: [{ isbn: 9780306406157 }] })).toThrow('must be a string');
    expect(() => parseShelfBenchmarkInput({ expected: [] })).toThrow('must be arrays');
    expect(() => parseShelfBenchmarkInput({ expected: [null], observed: [] })).toThrow('must be an object');
    expect(() => scoreLiveShelf({ expected: [{ title: 'Unknown Title' }], observed: [] })).toThrow('known title and author');
    expect(() => scoreLiveShelf({ expected: [{ ...first, isbn: 'invalid' }], observed: [] })).toThrow('checksum-valid');
    expect(parseShelfBenchmarkInput({ expected: [first], observed: [{}] })).toEqual({ expected: [first], observed: [{}] });
  });
});
