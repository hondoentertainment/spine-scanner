import { FALLBACK_COVER_DATA_URL } from '../utils/bookPresentation.ts';
import { pluralize } from '../utils/plural.ts';
import type { YearInBooksStats } from './yearInBooks.ts';

/** Share graphic. 4:5 reads clearly on a phone and in a social post. */
export const YEAR_CARD_WIDTH = 1080;
export const YEAR_CARD_HEIGHT = 1350;

/** Remote covers that never answer should not block an offline share. */
export const COVER_LOAD_TIMEOUT_MS = 4000;

const FONT = 'Inter, system-ui, sans-serif';
const PAD = 72;

export interface YearCardBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface YearCardStat extends YearCardBox {
  value: string;
  label: string;
}

export interface YearCardLayout {
  width: number;
  height: number;
  brand: string;
  yearLabel: string;
  subtitle: string;
  heroValue: string;
  heroLabel: string;
  hero: YearCardBox;
  stats: YearCardStat[];
  covers: YearCardBox[];
  footer: string;
}

export interface YearCardImage {
  blob: Blob;
  width: number;
  height: number;
  coversDrawn: number;
  coversOmitted: number;
}

export interface YearCardShareDetails {
  title: string;
  text: string;
  filename: string;
}

type DrawableImage = CanvasImageSource & {
  naturalWidth?: number;
  naturalHeight?: number;
  width?: number;
  height?: number;
};

export interface RenderYearCardOptions {
  loadCover?: (src: string) => Promise<DrawableImage | null>;
}

export type YearCardShareOutcome = 'shared' | 'downloaded' | 'cancelled' | 'needs-gesture';

function formatCount(value: number): string {
  const safe = Number.isFinite(value) ? Math.round(value) : 0;
  return safe.toLocaleString();
}

function splitWidths(count: number, inner: number, gap: number): number[] {
  const raw = (inner - gap * (count - 1)) / count;
  const widths = Array.from({ length: count }, () => Math.floor(raw));
  let used = widths.reduce((sum, width) => sum + width, 0) + gap * (count - 1);
  let index = 0;
  while (used < inner && count > 0) {
    widths[index % count] += 1;
    used += 1;
    index += 1;
  }
  return widths;
}

/** Positions for the PNG. Cover boxes are centered in the card. */
export function layoutYearCard(
  stats: Pick<YearInBooksStats, 'currentYear' | 'booksRead' | 'totalPages' | 'avgPages' | 'busiestMonth'>,
  coverCount: number,
): YearCardLayout {
  const inner = YEAR_CARD_WIDTH - PAD * 2;
  const statItems: Array<{ value: string; label: string }> = [
    { value: formatCount(stats.totalPages), label: 'PAGES READ' },
    { value: formatCount(stats.avgPages), label: 'AVG PAGES' },
  ];
  if (stats.booksRead >= 2 && stats.busiestMonth.trim()) {
    statItems.push({ value: stats.busiestMonth.trim(), label: 'BUSIEST MONTH' });
  }

  const statGap = 18;
  const statWidths = splitWidths(statItems.length, inner, statGap);
  const statY = 676;
  const statH = 168;
  let statX = PAD;
  const statsLayout: YearCardStat[] = statItems.map((item, index) => {
    const box: YearCardStat = { ...item, x: statX, y: statY, w: statWidths[index] ?? 0, h: statH };
    statX += box.w + statGap;
    return box;
  });

  const safeCovers = Math.max(0, Math.min(5, Math.trunc(coverCount)));
  const covers: YearCardBox[] = [];
  if (safeCovers > 0) {
    const gap = 16;
    const maxH = 300;
    let coverW = Math.floor((inner - gap * (safeCovers - 1)) / safeCovers);
    let coverH = Math.round(coverW * 1.5);
    if (coverH > maxH) {
      coverH = maxH;
      coverW = Math.round(coverH / 1.5);
    }
    const total = safeCovers * coverW + (safeCovers - 1) * gap;
    let x = PAD + Math.round((inner - total) / 2);
    for (let index = 0; index < safeCovers; index += 1) {
      covers.push({ x, y: 880, w: coverW, h: coverH });
      x += coverW + gap;
    }
  }

  return {
    width: YEAR_CARD_WIDTH,
    height: YEAR_CARD_HEIGHT,
    brand: 'SPINE SCANNER',
    yearLabel: String(stats.currentYear),
    subtitle: 'in books',
    heroValue: formatCount(stats.booksRead),
    heroLabel: stats.booksRead === 1 ? 'BOOK FINISHED' : 'BOOKS FINISHED',
    hero: { x: PAD, y: 430, w: inner, h: 214 },
    stats: statsLayout,
    covers,
    footer: 'Spine Scanner · on this device',
  };
}

export function yearCardShareDetails(
  stats: Pick<YearInBooksStats, 'currentYear' | 'booksRead'>,
): YearCardShareDetails {
  return {
    title: `${stats.currentYear} in books`,
    text: `${pluralize(stats.booksRead, 'book')} finished in ${stats.currentYear}`,
    filename: `${stats.currentYear}-in-books.png`,
  };
}

function readPageOrigin(): string {
  try {
    return globalThis.location?.origin ?? '';
  } catch {
    return '';
  }
}

/**
 * Cross-origin pixels taint a canvas and make `toBlob` throw.
 * `data:` and `blob:` covers, and images from this origin, can be drawn directly.
 * Everything else has to opt into CORS or be left off the card.
 */
export function coverNeedsAnonymousCors(src: string, pageOrigin = readPageOrigin()): boolean {
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return false;
  try {
    const url = new URL(trimmed, pageOrigin || 'http://localhost');
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (pageOrigin && url.origin === pageOrigin) return false;
    return true;
  } catch {
    return true;
  }
}

function loadImageElement(src: string, anonymous: boolean, timeoutMs: number): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    let settled = false;
    const finish = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      resolve(value);
    };
    const timer = globalThis.setTimeout(() => finish(null), timeoutMs);
    image.onload = () => finish((image.naturalWidth || image.width) > 0 ? image : null);
    image.onerror = () => finish(null);
    if (anonymous) image.crossOrigin = 'anonymous';
    try {
      image.src = src;
    } catch {
      finish(null);
      return;
    }
    if (image.complete && (image.naturalWidth || image.width) > 0) finish(image);
  });
}

/** Draw on a throwaway canvas. A SecurityError means the pixels are not safe to export. */
export function imageIsCanvasSafe(image: CanvasImageSource): boolean {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d');
    if (!context) return false;
    context.drawImage(image, 0, 0, 1, 1);
    context.getImageData(0, 0, 1, 1);
    return true;
  } catch {
    return false;
  }
}

/**
 * Load a cover that is safe to paint into an exported canvas.
 * A cross-origin miss, a hang, or a tainted image falls back to the app placeholder.
 * If that is also unsafe, the cover is omitted.
 */
export async function loadDrawableCover(src: string, timeoutMs = COVER_LOAD_TIMEOUT_MS): Promise<HTMLImageElement | null> {
  const trimmed = src.trim();
  const candidates: string[] = [];
  if (trimmed) candidates.push(trimmed);
  if (trimmed !== FALLBACK_COVER_DATA_URL) candidates.push(FALLBACK_COVER_DATA_URL);

  for (const candidate of candidates) {
    const image = await loadImageElement(candidate, coverNeedsAnonymousCors(candidate), timeoutMs);
    if (image && imageIsCanvasSafe(image)) return image;
  }
  return null;
}

function errorName(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('name' in error)) return '';
  return String(error.name);
}

function isAbortError(error: unknown): boolean {
  return errorName(error) === 'AbortError';
}

/** The share call happened after the tap's user activation expired. */
function isShareActivationError(error: unknown): boolean {
  return errorName(error) === 'NotAllowedError';
}

function canShareData(data: ShareData): boolean {
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare(data) === true;
  } catch {
    return false;
  }
}

/** True when this browser can share a PNG file. Text-only share does not count. */
export function canShareImageFiles(): boolean {
  if (typeof navigator === 'undefined' || typeof File === 'undefined') return false;
  try {
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'year-in-books.png', { type: 'image/png' });
    return canShareData({ files: [file] });
  } catch {
    return false;
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/**
 * Share a PNG when the platform can share files. Otherwise download it.
 * Cancelling the share sheet does not also download.
 * `navigator.share` is called synchronously so a click handler can still
 * count as the user gesture. Call this with a blob that is already ready.
 * A `needs-gesture` result means the tap expired: keep the blob and ask for another tap.
 */
export async function shareOrDownloadYearCard(
  blob: Blob,
  filename: string,
  details: { title: string; text: string },
): Promise<YearCardShareOutcome> {
  const file = new File([blob], filename, { type: blob.type || 'image/png' });
  const withText: ShareData = { files: [file], title: details.title, text: details.text };
  const filesOnly: ShareData = { files: [file] };
  let payload: ShareData | null = null;
  if (canShareData(withText)) payload = withText;
  else if (canShareData(filesOnly)) payload = filesOnly;
  if (payload && typeof navigator.share === 'function') {
    try {
      await navigator.share(payload);
      return 'shared';
    } catch (error) {
      if (isAbortError(error)) return 'cancelled';
      if (isShareActivationError(error)) return 'needs-gesture';
    }
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}

function traceRoundRect(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  context.beginPath();
  if (typeof context.roundRect === 'function') {
    context.roundRect(x, y, w, h, r);
    return;
  }
  context.moveTo(x + r, y);
  context.arcTo(x + w, y, x + w, y + h, r);
  context.arcTo(x + w, y + h, x, y + h, r);
  context.arcTo(x, y + h, x, y, r);
  context.arcTo(x, y, x + w, y, r);
  context.closePath();
}

function setLetterSpacing(context: CanvasRenderingContext2D, value: string) {
  (context as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = value;
}

function fitFont(
  context: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  start: number,
  min: number,
  weight: number,
) {
  let size = start;
  while (size > min) {
    context.font = `${weight} ${size}px ${FONT}`;
    if (context.measureText(text).width <= maxWidth) return;
    size -= 4;
  }
  context.font = `${weight} ${min}px ${FONT}`;
}

function fillCentered(
  context: CanvasRenderingContext2D,
  text: string,
  centerX: number,
  baseline: number,
  maxWidth: number,
) {
  context.textAlign = 'center';
  context.textBaseline = 'alphabetic';
  context.fillText(text, centerX, baseline, maxWidth);
  context.textAlign = 'left';
}

function paintBackground(context: CanvasRenderingContext2D) {
  context.fillStyle = '#0b1220';
  context.fillRect(0, 0, YEAR_CARD_WIDTH, YEAR_CARD_HEIGHT);

  const glows: Array<[number, number, number, string]> = [
    [180, 80, 760, 'rgba(56, 189, 248, 0.42)'],
    [940, 260, 700, 'rgba(168, 85, 247, 0.36)'],
    [540, 1240, 640, 'rgba(99, 102, 241, 0.32)'],
  ];
  for (const [x, y, radius, color] of glows) {
    const glow = context.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, color);
    glow.addColorStop(1, 'rgba(11, 18, 32, 0)');
    context.fillStyle = glow;
    context.fillRect(0, 0, YEAR_CARD_WIDTH, YEAR_CARD_HEIGHT);
  }

  traceRoundRect(context, 36, 36, YEAR_CARD_WIDTH - 72, YEAR_CARD_HEIGHT - 72, 48);
  context.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  context.lineWidth = 2;
  context.stroke();
}

function paintPanel(context: CanvasRenderingContext2D, box: YearCardBox, radius: number) {
  traceRoundRect(context, box.x, box.y, box.w, box.h, radius);
  context.fillStyle = 'rgba(255, 255, 255, 0.06)';
  context.fill();
  context.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  context.lineWidth = 2;
  context.stroke();
}

function imageSize(image: DrawableImage): { width: number; height: number } {
  return {
    width: Math.max(1, image.naturalWidth || image.width || 1),
    height: Math.max(1, image.naturalHeight || image.height || 1),
  };
}

function paintCover(context: CanvasRenderingContext2D, image: DrawableImage, box: YearCardBox) {
  context.save();
  context.shadowColor = 'rgba(0, 0, 0, 0.45)';
  context.shadowBlur = 28;
  context.shadowOffsetY = 16;
  traceRoundRect(context, box.x, box.y, box.w, box.h, 18);
  context.fillStyle = '#111827';
  context.fill();
  context.restore();

  context.save();
  traceRoundRect(context, box.x, box.y, box.w, box.h, 18);
  context.clip();
  const size = imageSize(image);
  const scale = Math.max(box.w / size.width, box.h / size.height);
  const dw = size.width * scale;
  const dh = size.height * scale;
  context.drawImage(image, box.x + (box.w - dw) / 2, box.y + (box.h - dh) / 2, dw, dh);
  context.restore();

  traceRoundRect(context, box.x, box.y, box.w, box.h, 18);
  context.strokeStyle = 'rgba(255, 255, 255, 0.2)';
  context.lineWidth = 2;
  context.stroke();
}

function paintYearCard(
  context: CanvasRenderingContext2D,
  layout: YearCardLayout,
  images: DrawableImage[],
) {
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  paintBackground(context);

  setLetterSpacing(context, '0.22em');
  context.fillStyle = '#7dd3fc';
  context.font = `700 22px ${FONT}`;
  fillCentered(context, layout.brand, YEAR_CARD_WIDTH / 2, 156, layout.hero.w);
  setLetterSpacing(context, '0px');

  context.fillStyle = '#f8fafc';
  fitFont(context, layout.yearLabel, layout.hero.w - 48, 120, 72, 800);
  fillCentered(context, layout.yearLabel, YEAR_CARD_WIDTH / 2, 318, layout.hero.w - 48);

  context.fillStyle = '#cbd5e1';
  context.font = `600 40px ${FONT}`;
  fillCentered(context, layout.subtitle, YEAR_CARD_WIDTH / 2, 378, layout.hero.w);

  const accent = context.createLinearGradient(YEAR_CARD_WIDTH / 2 - 48, 0, YEAR_CARD_WIDTH / 2 + 48, 0);
  accent.addColorStop(0, '#38bdf8');
  accent.addColorStop(1, '#a855f7');
  context.fillStyle = accent;
  context.fillRect(YEAR_CARD_WIDTH / 2 - 48, 404, 96, 4);

  paintPanel(context, layout.hero, 32);
  context.fillStyle = '#f8fafc';
  fitFont(context, layout.heroValue, layout.hero.w - 64, 88, 48, 800);
  fillCentered(context, layout.heroValue, YEAR_CARD_WIDTH / 2, layout.hero.y + 118, layout.hero.w - 64);
  setLetterSpacing(context, '0.16em');
  context.fillStyle = '#94a3b8';
  context.font = `700 22px ${FONT}`;
  fillCentered(context, layout.heroLabel, YEAR_CARD_WIDTH / 2, layout.hero.y + 168, layout.hero.w - 48);
  setLetterSpacing(context, '0px');

  for (const stat of layout.stats) {
    paintPanel(context, stat, 24);
    context.fillStyle = '#f8fafc';
    fitFont(context, stat.value, stat.w - 28, 40, 22, 800);
    fillCentered(context, stat.value, stat.x + stat.w / 2, stat.y + 78, stat.w - 28);
    setLetterSpacing(context, '0.08em');
    context.fillStyle = '#94a3b8';
    context.font = `700 15px ${FONT}`;
    fillCentered(context, stat.label, stat.x + stat.w / 2, stat.y + 118, stat.w - 24);
    setLetterSpacing(context, '0px');
  }

  if (layout.covers.length > 0) {
    const first = layout.covers[0];
    const last = layout.covers[layout.covers.length - 1];
    paintPanel(
      context,
      {
        x: first.x - 18,
        y: first.y - 18,
        w: last.x + last.w - first.x + 36,
        h: first.h + 36,
      },
      28,
    );
    layout.covers.forEach((box, index) => {
      const image = images[index];
      if (image) paintCover(context, image, box);
    });
  }

  context.fillStyle = '#94a3b8';
  context.font = `600 22px ${FONT}`;
  fillCentered(context, layout.footer, YEAR_CARD_WIDTH / 2, 1296, layout.hero.w);
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, data = ''] = dataUrl.split(',');
  const mime = /data:(.*?);/.exec(header)?.[1] || 'image/png';
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mime });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  if (typeof canvas.toBlob !== 'function') {
    return Promise.resolve(dataUrlToBlob(canvas.toDataURL('image/png')));
  }
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new DOMException('Could not encode the year image', 'SecurityError'));
      }, 'image/png');
    } catch (error) {
      reject(error);
    }
  });
}

async function paintAndEncode(stats: YearInBooksStats, images: DrawableImage[]): Promise<YearCardImage> {
  const canvas = document.createElement('canvas');
  canvas.width = YEAR_CARD_WIDTH;
  canvas.height = YEAR_CARD_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not draw the year image.');
  const layout = layoutYearCard(stats, images.length);
  paintYearCard(context, layout, images);
  const blob = await canvasToPngBlob(canvas);
  return {
    blob,
    width: YEAR_CARD_WIDTH,
    height: YEAR_CARD_HEIGHT,
    coversDrawn: images.length,
    coversOmitted: Math.max(0, stats.coverSrcs.length - images.length),
  };
}

/**
 * Render the year card to a PNG blob from local stats.
 * If a cover still taints the export, the card is drawn again without covers.
 */
export async function renderYearInBooksPng(
  stats: YearInBooksStats,
  options: RenderYearCardOptions = {},
): Promise<YearCardImage> {
  const loadCover = options.loadCover ?? loadDrawableCover;
  const loaded = await Promise.all(stats.coverSrcs.map((src) => loadCover(src)));
  const images = loaded.filter((image): image is DrawableImage => image != null);
  try {
    return await paintAndEncode(stats, images);
  } catch (error) {
    if (images.length === 0) throw error;
    const bare = await paintAndEncode(stats, []);
    return { ...bare, coversDrawn: 0, coversOmitted: stats.coverSrcs.length };
  }
}
