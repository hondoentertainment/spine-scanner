/**
 * RFC 4180 CSV.
 * Records end with CRLF. A field is quoted only when it contains a quote,
 * comma, CR, or LF, and quotes inside a field are doubled. A leading U+FEFF
 * is the UTF-8 BOM Excel uses to recognize Unicode.
 */

export const UTF8_BOM = '\uFEFF';

const CRLF = '\r\n';

export function csvField(value: string | number | null | undefined): string {
  if (value == null) return '';
  const text = String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function buildCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const lines = [
    headers.map((header) => csvField(header)).join(','),
    ...rows.map((row) => row.map((cell) => csvField(cell)).join(',')),
  ];
  return UTF8_BOM + lines.join(CRLF);
}

/**
 * Parses an RFC 4180 document. A leading BOM is removed. Quotes that do not
 * open a field are kept, so a Goodreads formula cell such as `="978..."`
 * still round-trips when it was written unquoted.
 */
export function parseCsv(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    rows.push(row);
    row = [];
  };

  for (let index = 0; index < source.length; index += 1) {
    const ch = source[index];
    if (inQuotes) {
      if (ch === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
          continue;
        }
        inQuotes = false;
        continue;
      }
      field += ch;
      continue;
    }

    if (ch === '"') {
      if (field === '') {
        inQuotes = true;
        continue;
      }
      field += ch;
      continue;
    }
    if (ch === ',') {
      endField();
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[index + 1] === '\n') index += 1;
      endField();
      endRow();
      continue;
    }
    field += ch;
  }

  if (inQuotes || field !== '' || row.length > 0) {
    endField();
    endRow();
  }

  while (rows.length > 0) {
    const last = rows[rows.length - 1];
    if (last.length === 1 && last[0] === '') rows.pop();
    else break;
  }

  return rows;
}
