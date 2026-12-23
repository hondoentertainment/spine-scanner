/** Marker stored in generated cloth-cover SVGs so they are never treated as real art. */
export const CLOTH_COVER_MARKER = 'data-cloth-cover="1"';

export interface ClothCoverPalette {
  cloth: string;
  clothDeep: string;
  spine: string;
  ink: string;
  inkMuted: string;
  rule: string;
}

const CLOTH_PALETTES: ClothCoverPalette[] = [
  { cloth: '#6b2d3c', clothDeep: '#4a1d29', spine: '#3b1620', ink: '#f6efe4', inkMuted: '#e4d3c4', rule: '#d4b483' },
  { cloth: '#1f4d45', clothDeep: '#163830', spine: '#102820', ink: '#f3efe4', inkMuted: '#d5e4dc', rule: '#c9b27a' },
  { cloth: '#243656', clothDeep: '#18243c', spine: '#121a2c', ink: '#f4f0e6', inkMuted: '#d5dbe8', rule: '#c4b48a' },
  { cloth: '#6a4a22', clothDeep: '#4a3216', spine: '#3a2710', ink: '#f7f0e2', inkMuted: '#eadcc4', rule: '#e0c48a' },
  { cloth: '#4a2d5c', clothDeep: '#341f42', spine: '#281832', ink: '#f6eef6', inkMuted: '#e0d0e4', rule: '#d4b8c8' },
  { cloth: '#3d4a38', clothDeep: '#2a3326', spine: '#1f261c', ink: '#f3f0e4', inkMuted: '#d8dcc8', rule: '#c9b98a' },
  { cloth: '#7a3b28', clothDeep: '#562818', spine: '#431e12', ink: '#f8efe6', inkMuted: '#ead4c6', rule: '#e0c090' },
  { cloth: '#2c4454', clothDeep: '#1d2e3a', spine: '#16242e', ink: '#f2f5f6', inkMuted: '#d0dbe0', rule: '#c5b48a' },
];

function hashSeed(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function clothCoverPalette(title?: string, author?: string): ClothCoverPalette {
  const titlePart = title?.trim() ?? '';
  const authorPart = author?.trim() ?? '';
  const seed = titlePart || authorPart ? `${titlePart}|${authorPart}` : 'untitled';
  return CLOTH_PALETTES[hashSeed(seed) % CLOTH_PALETTES.length];
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function codePoints(value: string): string[] {
  return Array.from(value);
}

function codePointLength(value: string): number {
  return codePoints(value).length;
}

function sliceCodePoints(value: string, end: number): string {
  return codePoints(value).slice(0, Math.max(0, end)).join('');
}

function chunkCodePoints(value: string, size: number): string[] {
  const points = codePoints(value);
  const chunks: string[] = [];
  for (let index = 0; index < points.length; index += size) {
    chunks.push(points.slice(index, index + size).join(''));
  }
  return chunks;
}

/** Drop unpaired UTF-16 surrogates so a cover data URL can always be encoded. */
export function replaceUnpairedSurrogates(value: string): string {
  return value.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '\uFFFD');
}

/** Break a cover line into short rows that fit a 2:3 cloth board. */
export function wrapCoverText(value: string, maxChars: number, maxLines: number): string[] {
  const words = value.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let current = '';

  const pushCurrent = () => {
    if (!current) return;
    lines.push(current);
    current = '';
  };

  for (const word of words) {
    if (lines.length >= maxLines) break;
    const pieces = codePointLength(word) > maxChars
      ? chunkCodePoints(word, maxChars)
      : [word];
    for (const piece of pieces) {
      if (lines.length >= maxLines) break;
      const next = current ? `${current} ${piece}` : piece;
      if (codePointLength(next) <= maxChars) {
        current = next;
      } else {
        pushCurrent();
        current = piece;
      }
    }
  }
  if (lines.length < maxLines) pushCurrent();

  if (codePointLength(words.join(' ')) > codePointLength(lines.join(' ')) && lines.length > 0) {
    const last = lines[lines.length - 1];
    lines[lines.length - 1] = `${sliceCodePoints(last, Math.max(1, maxChars - 1)).trimEnd()}…`;
  }
  return lines;
}

export function isClothCoverDataUrl(value?: string | null): boolean {
  const trimmed = value?.trim() ?? '';
  if (!trimmed.startsWith('data:image/svg+xml')) return false;
  try {
    return decodeURIComponent(trimmed).includes(CLOTH_COVER_MARKER)
      || trimmed.includes(encodeURIComponent(CLOTH_COVER_MARKER))
      || trimmed.includes('data-cloth-cover');
  } catch {
    return trimmed.includes('data-cloth-cover');
  }
}

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(replaceUnpairedSurrogates(svg))}`;
}

/**
 * Cloth-bound placeholder with the title and author printed on the board.
 * Used as an image source wherever a book has no cover art.
 */
export function buildClothCoverDataUrl(title?: string, author?: string): string {
  const palette = clothCoverPalette(title, author);
  const safeTitle = title?.trim() || 'Untitled';
  const safeAuthor = author?.trim() || 'Unknown author';
  const titleLines = wrapCoverText(safeTitle, 11, 4);
  const authorLines = wrapCoverText(safeAuthor, 14, 2);
  const titleStart = 86;
  const titleTspans = titleLines
    .map((line, index) => `<tspan x="88" dy="${index === 0 ? 0 : 24}">${escapeXml(line)}</tspan>`)
    .join('');
  const authorStart = titleStart + Math.max(titleLines.length, 1) * 24 + 26;
  const authorTspans = authorLines
    .map((line, index) => `<tspan x="88" dy="${index === 0 ? 0 : 16}">${escapeXml(line)}</tspan>`)
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 240" ${CLOTH_COVER_MARKER} role="img" aria-label="${escapeXml(`${safeTitle} by ${safeAuthor}`)}">
  <defs>
    <pattern id="weave" width="7" height="7" patternUnits="userSpaceOnUse">
      <path d="M0 3.5h7M3.5 0v7" stroke="${palette.ink}" stroke-opacity=".11" stroke-width="0.7"/>
      <path d="M0 0l7 7M7 0L0 7" stroke="${palette.clothDeep}" stroke-opacity=".18" stroke-width="0.5"/>
    </pattern>
    <linearGradient id="board" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${palette.cloth}"/>
      <stop offset="1" stop-color="${palette.clothDeep}"/>
    </linearGradient>
  </defs>
  <rect width="160" height="240" rx="7" fill="url(#board)"/>
  <rect width="160" height="240" rx="7" fill="url(#weave)"/>
  <rect x="0" y="0" width="16" height="240" fill="${palette.spine}"/>
  <rect x="16" y="0" width="3" height="240" fill="#000" fill-opacity=".22"/>
  <rect x="28" y="28" width="112" height="184" rx="2" fill="none" stroke="${palette.rule}" stroke-opacity=".55" stroke-width="1.2"/>
  <rect x="32" y="32" width="104" height="176" rx="1" fill="none" stroke="${palette.rule}" stroke-opacity=".28" stroke-width="0.7"/>
  <text x="88" y="${titleStart}" text-anchor="middle" fill="${palette.ink}" font-family="Georgia, 'Times New Roman', serif" font-size="22" font-weight="700">${titleTspans}</text>
  <line x1="52" y1="${authorStart - 14}" x2="124" y2="${authorStart - 14}" stroke="${palette.rule}" stroke-opacity=".7" stroke-width="0.8"/>
  <text x="88" y="${authorStart}" text-anchor="middle" fill="${palette.inkMuted}" font-family="Georgia, 'Times New Roman', serif" font-size="13" font-style="italic">${authorTspans}</text>
</svg>`;

  return svgDataUrl(svg);
}

/** Generic cloth board used when a title is not available. */
export const GENERIC_CLOTH_COVER_DATA_URL = buildClothCoverDataUrl('Untitled', 'Unknown author');
