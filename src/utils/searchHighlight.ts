export interface HighlightPart {
  text: string;
  match: boolean;
}

interface TextSpan {
  start: number;
  end: number;
}

const DEFAULT_SNIPPET_RADIUS = 36;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Case-insensitive match ranges in the original string.
 * `toLowerCase()` keeps indexes aligned for ordinary book text. A length-changing
 * case fold falls back to a literal regex so the highlight still lands on the
 * characters the reader typed.
 */
function matchSpans(text: string, query: string): TextSpan[] {
  const trimmed = query.trim();
  if (!trimmed || !text) return [];
  const foldedText = text.toLowerCase();
  const foldedQuery = trimmed.toLowerCase();
  if (foldedText.length === text.length && foldedQuery.length === trimmed.length) {
    const spans: TextSpan[] = [];
    let from = 0;
    while (from < text.length) {
      const start = foldedText.indexOf(foldedQuery, from);
      if (start < 0) break;
      const end = start + foldedQuery.length;
      spans.push({ start, end });
      from = end;
    }
    return spans;
  }

  const expression = new RegExp(escapeRegExp(trimmed), 'giu');
  const spans: TextSpan[] = [];
  for (const match of text.matchAll(expression)) {
    const start = match.index ?? 0;
    if (match[0].length === 0) break;
    spans.push({ start, end: start + match[0].length });
  }
  return spans;
}

/** Split `text` into runs, marking every case-insensitive hit of `query`. */
export function highlightSearchParts(text: string, query: string): HighlightPart[] {
  if (!text) return [];
  const spans = matchSpans(text, query);
  if (spans.length === 0) return [{ text, match: false }];
  const parts: HighlightPart[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) continue;
    if (span.start > cursor) parts.push({ text: text.slice(cursor, span.start), match: false });
    parts.push({ text: text.slice(span.start, span.end), match: true });
    cursor = span.end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), match: false });
  return parts;
}

function snapToWord(text: string, from: number, to: number, span: TextSpan): { from: number; to: number } {
  if (from > 0) {
    const slack = Math.max(0, from - 12);
    for (let index = from; index >= slack; index -= 1) {
      if (/\s/.test(text[index] ?? '')) {
        from = index + 1;
        break;
      }
    }
  }
  if (to < text.length) {
    const slack = Math.min(text.length, to + 12);
    for (let index = to; index <= slack; index += 1) {
      if (/\s/.test(text[index] ?? '')) {
        to = index;
        break;
      }
    }
  }
  return { from: Math.min(from, span.start), to: Math.max(to, span.end) };
}

/**
 * A short window around the first match. The matched word is kept intact,
 * and an ellipsis marks text that was cut off.
 */
export function searchSnippet(text: string, query: string, radius = DEFAULT_SNIPPET_RADIUS): string | null {
  const span = matchSpans(text, query)[0];
  if (!span) return null;
  const snapped = snapToWord(
    text,
    Math.max(0, span.start - radius),
    Math.min(text.length, span.end + radius),
    span,
  );
  const body = text.slice(snapped.from, snapped.to).replace(/\s+/g, ' ').trim();
  if (!body) return null;
  const lead = snapped.from > 0 ? '…' : '';
  const tail = snapped.to < text.length ? '…' : '';
  return `${lead}${body}${tail}`;
}

/** The first highlight line that contains `query`, shortened the same way as notes. */
export function firstHighlightSnippet(
  highlights: readonly string[] | undefined,
  query: string,
  radius = DEFAULT_SNIPPET_RADIUS,
): string | null {
  if (!highlights || !query.trim()) return null;
  for (const line of highlights) {
    if (typeof line !== 'string' || !line) continue;
    const snippet = searchSnippet(line, query, radius);
    if (snippet) return snippet;
  }
  return null;
}
