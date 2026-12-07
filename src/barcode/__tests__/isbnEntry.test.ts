import { describe, expect, it } from 'vitest';
import {
  cleanIsbnInput,
  isbnEntryIssue,
  isbnEntryMessage,
  isbnFromBarcodeText,
  parseIsbnEntry,
} from '../isbnEntry.ts';

describe('ISBN-10 validation', () => {
  it('accepts a checksum-valid ISBN-10', () => {
    expect(parseIsbnEntry('0306406152')).toBe('0306406152');
    expect(isbnEntryIssue('0306406152')).toBeNull();
  });

  it('accepts a trailing X and a lowercase x', () => {
    expect(parseIsbnEntry('080442957X')).toBe('080442957X');
    expect(parseIsbnEntry('0-8044-2957-x')).toBe('080442957X');
  });

  it('rejects a bad ISBN-10 checksum', () => {
    expect(parseIsbnEntry('0306406153')).toBeNull();
    expect(isbnEntryIssue('0306406153')).toBe('checksum');
    expect(isbnEntryMessage('checksum')).toMatch(/checksum/i);
  });

  it('rejects an X that is not the check digit', () => {
    expect(isbnEntryIssue('0X06406152')).toBe('checksum');
  });
});

describe('ISBN-13 validation', () => {
  it('accepts a checksum-valid ISBN-13, including hyphens and a 979 prefix', () => {
    expect(parseIsbnEntry('9780306406157')).toBe('9780306406157');
    expect(parseIsbnEntry('978-0-306-40615-7')).toBe('9780306406157');
    expect(parseIsbnEntry('9791032305690')).toBe('9791032305690');
  });

  it('rejects a bad ISBN-13 checksum', () => {
    expect(parseIsbnEntry('9780306406158')).toBeNull();
    expect(isbnEntryIssue('9780306406158')).toBe('checksum');
  });

  it('rejects the wrong length before it checks the checksum', () => {
    expect(isbnEntryIssue('978030640615')).toBe('length');
    expect(isbnEntryIssue('12345')).toBe('length');
    expect(isbnEntryIssue('')).toBe('empty');
    expect(isbnEntryMessage('length')).toMatch(/10 or 13/);
    expect(isbnEntryMessage('empty')).toMatch(/Enter an ISBN/);
  });
});

describe('isbnFromBarcodeText', () => {
  it('reads an EAN-13 and an ISBN buried in text', () => {
    expect(isbnFromBarcodeText('9780306406157')).toBe('9780306406157');
    expect(isbnFromBarcodeText('https://isbn.org/9780306406157')).toBe('9780306406157');
  });

  it('drops a barcode whose checksum is wrong', () => {
    expect(isbnFromBarcodeText('9780306406158')).toBeNull();
    expect(isbnFromBarcodeText('not a barcode')).toBeNull();
  });

  it('does not treat the first ten digits of a bad EAN-13 as an ISBN-10', () => {
    expect(isbnFromBarcodeText('9780140328722')).toBeNull();
    expect(isbnFromBarcodeText('9780140328')).toBe('9780140328');
  });
});

describe('cleanIsbnInput', () => {
  it('strips separators and uppercases the check digit', () => {
    expect(cleanIsbnInput(' 0-8044-2957-x ')).toBe('080442957X');
  });
});
