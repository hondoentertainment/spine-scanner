import { describe, expect, it } from 'vitest';
import { UTF8_BOM, buildCsv, csvField, parseCsv } from '../csv';

describe('RFC 4180 CSV', () => {
  it('quotes only fields that contain a comma, quote, or newline', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('a\nb')).toBe('"a\nb"');
    expect(csvField('a\r\nb')).toBe('"a\r\nb"');
    expect(csvField(0)).toBe('0');
    expect(csvField(null)).toBe('');
  });

  it('writes a UTF-8 BOM and CRLF, then parses the cells back', () => {
    const csv = buildCsv(
      ['Title', 'Notes'],
      [
        ['Kindred, the "novel"', 'line one\r\nline two'],
        ['ノルウェイの森', 'plain'],
      ],
    );
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv.replace(UTF8_BOM, '')).toBe(
      'Title,Notes\r\n"Kindred, the ""novel""","line one\r\nline two"\r\nノルウェイの森,plain',
    );
    expect(parseCsv(csv)).toEqual([
      ['Title', 'Notes'],
      ['Kindred, the "novel"', 'line one\r\nline two'],
      ['ノルウェイの森', 'plain'],
    ]);
  });

  it('keeps an unquoted Goodreads ISBN formula', () => {
    expect(parseCsv('ISBN\r\n="9780441478125"\r\n')).toEqual([
      ['ISBN'],
      ['="9780441478125"'],
    ]);
  });

  it('drops a trailing blank record and ignores an empty file', () => {
    expect(parseCsv('A,B\r\n1,2\r\n')).toEqual([
      ['A', 'B'],
      ['1', '2'],
    ]);
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv(UTF8_BOM)).toEqual([]);
  });
});
