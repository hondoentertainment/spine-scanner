import type { ReadingPersona } from './readingPersona.ts';
import {
  loadDrawableCover,
  YEAR_CARD_HEIGHT,
  YEAR_CARD_WIDTH,
} from './yearInBooksImage.ts';

/** Same portrait share size as the Year in Books card. */
export const PERSONA_CARD_WIDTH = YEAR_CARD_WIDTH;
export const PERSONA_CARD_HEIGHT = YEAR_CARD_HEIGHT;

const FONT = 'Inter, system-ui, sans-serif';
const PAD = 72;

export interface PersonaCardBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PersonaCardStat extends PersonaCardBox {
  value: string;
  label: string;
}

export interface PersonaCardLayout {
  width: number;
  height: number;
  brand: string;
  eyebrow: string;
  label: string;
  portrait: string;
  traits: string[];
  stats: PersonaCardStat[];
  covers: PersonaCardBox[];
  footer: string;
}

export interface PersonaCardImage {
  blob: Blob;
  width: number;
  height: number;
  coversDrawn: number;
  coversOmitted: number;
}

type DrawableImage = CanvasImageSource & {
  naturalWidth?: number;
  naturalHeight?: number;
  width?: number;
  height?: number;
};

export interface RenderPersonaCardOptions {
  loadCover?: (src: string) => Promise<DrawableImage | null>;
}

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

function wrapPortrait(text: string, maxChars = 42): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length > maxChars && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

/** Positions for the persona PNG. Cover boxes are centered in the card. */
export function layoutPersonaCard(
  persona: Pick<ReadingPersona, 'label' | 'portrait' | 'traits' | 'bookCount' | 'finishedCount'>,
  coverCount: number,
): PersonaCardLayout {
  const inner = PERSONA_CARD_WIDTH - PAD * 2;
  const statItems: Array<{ value: string; label: string }> = [
    { value: formatCount(persona.bookCount), label: persona.bookCount === 1 ? 'BOOK ON THE SHELF' : 'BOOKS ON THE SHELF' },
    { value: formatCount(persona.finishedCount), label: persona.finishedCount === 1 ? 'BOOK FINISHED' : 'BOOKS FINISHED' },
  ];
  const statGap = 18;
  const statWidths = splitWidths(statItems.length, inner, statGap);
  const statY = 760;
  const statH = 150;
  let statX = PAD;
  const stats: PersonaCardStat[] = statItems.map((item, index) => {
    const box: PersonaCardStat = { ...item, x: statX, y: statY, w: statWidths[index] ?? 0, h: statH };
    statX += box.w + statGap;
    return box;
  });

  const safeCovers = Math.max(0, Math.min(PERSONA_CARD_COVERS, Math.trunc(coverCount)));
  const covers: PersonaCardBox[] = [];
  if (safeCovers > 0) {
    const gap = 16;
    const maxH = 260;
    let coverW = Math.floor((inner - gap * (safeCovers - 1)) / safeCovers);
    let coverH = Math.round(coverW * 1.5);
    if (coverH > maxH) {
      coverH = maxH;
      coverW = Math.round(coverH / 1.5);
    }
    const total = safeCovers * coverW + (safeCovers - 1) * gap;
    let x = PAD + Math.round((inner - total) / 2);
    for (let index = 0; index < safeCovers; index += 1) {
      covers.push({ x, y: 960, w: coverW, h: coverH });
      x += coverW + gap;
    }
  }

  return {
    width: PERSONA_CARD_WIDTH,
    height: PERSONA_CARD_HEIGHT,
    brand: 'SPINE SCANNER',
    eyebrow: 'reading persona',
    label: persona.label,
    portrait: persona.portrait,
    traits: persona.traits.slice(0, 3),
    stats,
    covers,
    footer: 'Spine Scanner · on this device',
  };
}

const PERSONA_CARD_COVERS = 4;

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
  context.fillRect(0, 0, PERSONA_CARD_WIDTH, PERSONA_CARD_HEIGHT);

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
    context.fillRect(0, 0, PERSONA_CARD_WIDTH, PERSONA_CARD_HEIGHT);
  }

  traceRoundRect(context, 36, 36, PERSONA_CARD_WIDTH - 72, PERSONA_CARD_HEIGHT - 72, 48);
  context.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  context.lineWidth = 2;
  context.stroke();
}

function paintPanel(context: CanvasRenderingContext2D, box: PersonaCardBox, radius: number) {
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

function paintCover(context: CanvasRenderingContext2D, image: DrawableImage, box: PersonaCardBox) {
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

function paintPersonaCard(
  context: CanvasRenderingContext2D,
  layout: PersonaCardLayout,
  images: DrawableImage[],
) {
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  paintBackground(context);

  setLetterSpacing(context, '0.22em');
  context.fillStyle = '#7dd3fc';
  context.font = `700 22px ${FONT}`;
  fillCentered(context, layout.brand, PERSONA_CARD_WIDTH / 2, 140, PERSONA_CARD_WIDTH - PAD * 2);
  setLetterSpacing(context, '0px');

  context.fillStyle = '#cbd5e1';
  context.font = `600 32px ${FONT}`;
  fillCentered(context, layout.eyebrow, PERSONA_CARD_WIDTH / 2, 196, PERSONA_CARD_WIDTH - PAD * 2);

  context.fillStyle = '#f8fafc';
  fitFont(context, layout.label, PERSONA_CARD_WIDTH - PAD * 2 - 24, 64, 36, 800);
  fillCentered(context, layout.label, PERSONA_CARD_WIDTH / 2, 290, PERSONA_CARD_WIDTH - PAD * 2 - 24);

  const accent = context.createLinearGradient(PERSONA_CARD_WIDTH / 2 - 48, 0, PERSONA_CARD_WIDTH / 2 + 48, 0);
  accent.addColorStop(0, '#38bdf8');
  accent.addColorStop(1, '#a855f7');
  context.fillStyle = accent;
  context.fillRect(PERSONA_CARD_WIDTH / 2 - 48, 318, 96, 4);

  const portraitBox = { x: PAD, y: 360, w: PERSONA_CARD_WIDTH - PAD * 2, h: 200 };
  paintPanel(context, portraitBox, 32);
  context.fillStyle = '#e2e8f0';
  context.font = `600 28px ${FONT}`;
  wrapPortrait(layout.portrait).forEach((line, index) => {
    fillCentered(context, line, PERSONA_CARD_WIDTH / 2, 430 + index * 40, portraitBox.w - 48);
  });

  if (layout.traits.length > 0) {
    context.fillStyle = '#94a3b8';
    context.font = `700 20px ${FONT}`;
    fillCentered(
      context,
      layout.traits.join('  ·  '),
      PERSONA_CARD_WIDTH / 2,
      610,
      PERSONA_CARD_WIDTH - PAD * 2,
    );
  }

  for (const stat of layout.stats) {
    paintPanel(context, stat, 24);
    context.fillStyle = '#f8fafc';
    fitFont(context, stat.value, stat.w - 28, 44, 24, 800);
    fillCentered(context, stat.value, stat.x + stat.w / 2, stat.y + 70, stat.w - 28);
    setLetterSpacing(context, '0.08em');
    context.fillStyle = '#94a3b8';
    context.font = `700 15px ${FONT}`;
    fillCentered(context, stat.label, stat.x + stat.w / 2, stat.y + 112, stat.w - 24);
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
  fillCentered(context, layout.footer, PERSONA_CARD_WIDTH / 2, 1296, PERSONA_CARD_WIDTH - PAD * 2);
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
        else reject(new DOMException('Could not encode the persona image', 'SecurityError'));
      }, 'image/png');
    } catch (error) {
      reject(error);
    }
  });
}

async function paintAndEncode(persona: ReadingPersona, images: DrawableImage[]): Promise<PersonaCardImage> {
  const canvas = document.createElement('canvas');
  canvas.width = PERSONA_CARD_WIDTH;
  canvas.height = PERSONA_CARD_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not draw the persona image.');
  const layout = layoutPersonaCard(persona, images.length);
  paintPersonaCard(context, layout, images);
  const blob = await canvasToPngBlob(canvas);
  return {
    blob,
    width: PERSONA_CARD_WIDTH,
    height: PERSONA_CARD_HEIGHT,
    coversDrawn: images.length,
    coversOmitted: Math.max(0, persona.coverSrcs.length - images.length),
  };
}

/**
 * Render the persona card to a PNG blob from local library data.
 * If a cover still taints the export, the card is drawn again without covers.
 */
export async function renderReadingPersonaPng(
  persona: ReadingPersona,
  options: RenderPersonaCardOptions = {},
): Promise<PersonaCardImage> {
  const loadCover = options.loadCover ?? loadDrawableCover;
  const loaded = await Promise.all(persona.coverSrcs.map((src) => loadCover(src)));
  const images = loaded.filter((image): image is DrawableImage => image != null);
  try {
    return await paintAndEncode(persona, images);
  } catch (error) {
    if (images.length === 0) throw error;
    const bare = await paintAndEncode(persona, []);
    return { ...bare, coversDrawn: 0, coversOmitted: persona.coverSrcs.length };
  }
}
