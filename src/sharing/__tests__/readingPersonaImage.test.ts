import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReadingPersona } from '../readingPersona.ts';
import {
  layoutPersonaCard,
  PERSONA_CARD_HEIGHT,
  PERSONA_CARD_WIDTH,
  renderReadingPersonaPng,
} from '../readingPersonaImage.ts';

type Call = { op: string; args: unknown[] };

let includeRoundRect = true;
let contexts: Array<{ calls: Call[]; fonts: string[] }> = [];

function createMockContext() {
  const calls: Call[] = [];
  const fonts: string[] = [];
  const track = (op: string) => (...args: unknown[]) => {
    calls.push({ op, args });
  };
  let fontValue = '';
  const gradient = { addColorStop: track('addColorStop') };
  const ctx: Record<string, unknown> = {
    fillStyle: '',
    strokeStyle: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    lineWidth: 1,
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'low',
    letterSpacing: '0px',
    save: track('save'),
    restore: track('restore'),
    beginPath: track('beginPath'),
    closePath: track('closePath'),
    fill: track('fill'),
    stroke: track('stroke'),
    clip: track('clip'),
    fillRect: track('fillRect'),
    fillText: track('fillText'),
    moveTo: track('moveTo'),
    arcTo: track('arcTo'),
    measureText: (text: string) => ({ width: String(text).length * 8 }),
    drawImage: (...args: unknown[]) => {
      calls.push({ op: 'drawImage', args });
    },
    getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }),
    createRadialGradient: () => gradient,
    createLinearGradient: () => gradient,
  };
  Object.defineProperty(ctx, 'font', {
    configurable: true,
    get: () => fontValue,
    set: (value: string) => {
      fontValue = value;
      fonts.push(value);
    },
  });
  if (includeRoundRect) ctx.roundRect = track('roundRect');
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, fonts };
}

function installCanvas() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
    const created = createMockContext();
    contexts.push(created);
    return created.ctx;
  });
}

const persona = (overrides: Partial<ReadingPersona> = {}): ReadingPersona => ({
  kind: 'ready',
  label: 'The Curious Humanist',
  portrait: 'Your shelf leans toward history, ideas, and the lives behind them.',
  traits: ['history', 'philosophy'],
  bookCount: 6,
  finishedCount: 4,
  coverSrcs: [],
  note: '',
  shareable: true,
  ...overrides,
});

const fakeCover = (id: string) => ({
  id,
  naturalWidth: 160,
  naturalHeight: 240,
  width: 160,
  height: 240,
}) as unknown as HTMLImageElement;

function textsOf(calls: Call[]): string[] {
  return calls.filter((call) => call.op === 'fillText').map((call) => String(call.args[0]));
}

describe('persona card layout', () => {
  it('places the label, stats, and covers inside the share card', () => {
    const layout = layoutPersonaCard(persona(), 3);
    expect(layout.width).toBe(PERSONA_CARD_WIDTH);
    expect(layout.height).toBe(PERSONA_CARD_HEIGHT);
    expect(layout.label).toBe('The Curious Humanist');
    expect(layout.stats.map((stat) => stat.label)).toEqual(['BOOKS ON THE SHELF', 'BOOKS FINISHED']);
    expect(layout.covers).toHaveLength(3);
    for (const box of [...layout.stats, ...layout.covers]) {
      expect(box.x + box.w).toBeLessThanOrEqual(layout.width);
      expect(box.y + box.h).toBeLessThanOrEqual(layout.height);
    }
  });
});

describe('renderReadingPersonaPng', () => {
  let toBlob: typeof HTMLCanvasElement.prototype.toBlob | undefined;

  beforeEach(() => {
    includeRoundRect = true;
    contexts = [];
    installCanvas();
    toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback) {
      callback?.(new Blob(['png'], { type: 'image/png' }));
    };
  });

  afterEach(() => {
    if (toBlob) HTMLCanvasElement.prototype.toBlob = toBlob;
    else delete (HTMLCanvasElement.prototype as { toBlob?: typeof toBlob }).toBlob;
    vi.restoreAllMocks();
  });

  it('draws the persona label and only the covers that loaded', async () => {
    const image = await renderReadingPersonaPng(
      persona({ coverSrcs: ['https://cdn.example/a.jpg', 'https://cdn.example/missing.jpg'] }),
      { loadCover: async (src) => (src.includes('missing') ? null : fakeCover(src)) },
    );
    expect(image.width).toBe(PERSONA_CARD_WIDTH);
    expect(image.height).toBe(PERSONA_CARD_HEIGHT);
    expect(image.blob.type).toBe('image/png');
    expect(image.coversDrawn).toBe(1);
    expect(image.coversOmitted).toBe(1);
    const drawn = textsOf(contexts[0]?.calls ?? []);
    expect(drawn).toContain('SPINE SCANNER');
    expect(drawn).toContain('The Curious Humanist');
    expect(drawn).toContain('reading persona');
    expect(drawn).toContain('Spine Scanner · on this device');
  });

  it('redraws without covers when the export is tainted', async () => {
    let encodes = 0;
    HTMLCanvasElement.prototype.toBlob = function (callback) {
      encodes += 1;
      if (encodes === 1) throw new DOMException('tainted', 'SecurityError');
      callback?.(new Blob(['ok'], { type: 'image/png' }));
    };
    const image = await renderReadingPersonaPng(
      persona({ coverSrcs: ['https://cdn.example/a.jpg'] }),
      { loadCover: async () => fakeCover('a') },
    );
    expect(image.coversDrawn).toBe(0);
    expect(image.coversOmitted).toBe(1);
  });
});
