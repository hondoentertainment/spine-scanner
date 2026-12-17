import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FALLBACK_COVER_DATA_URL } from '../../utils/bookPresentation.ts';
import type { YearInBooksStats } from '../yearInBooks.ts';
import {
  canShareImageFiles,
  coverNeedsAnonymousCors,
  layoutYearCard,
  loadDrawableCover,
  renderYearInBooksPng,
  shareOrDownloadYearCard,
  YEAR_CARD_HEIGHT,
  YEAR_CARD_WIDTH,
  yearCardShareDetails,
} from '../yearInBooksImage.ts';

type Call = { op: string; args: unknown[] };

const taintedImages = new WeakSet<object>();
let includeRoundRect = true;
let measureScale = 8;
let contexts: Array<{ calls: Call[]; fonts: string[] }> = [];

function createMockContext() {
  const calls: Call[] = [];
  const fonts: string[] = [];
  const track = (op: string) => (...args: unknown[]) => {
    calls.push({ op, args });
  };
  let drawn: object | null = null;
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
    measureText: (text: string) => ({ width: String(text).length * measureScale }),
    drawImage: (...args: unknown[]) => {
      drawn = args[0] as object;
      calls.push({ op: 'drawImage', args });
    },
    getImageData: () => {
      if (drawn && taintedImages.has(drawn)) throw new DOMException('tainted', 'SecurityError');
      return { data: new Uint8ClampedArray(4), width: 1, height: 1 };
    },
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

const stats = (overrides: Partial<YearInBooksStats> = {}): YearInBooksStats => ({
  currentYear: 2026,
  booksRead: 4,
  totalPages: 1280,
  avgPages: 320,
  busiestMonth: 'March',
  busiestMonthCount: 2,
  busiestMonthLabel: 'March (2 books)',
  coverSrcs: [],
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

describe('year card layout', () => {
  it('places three stats and a centered cover row inside the card', () => {
    const layout = layoutYearCard(stats(), 5);
    expect(layout.width).toBe(YEAR_CARD_WIDTH);
    expect(layout.height).toBe(YEAR_CARD_HEIGHT);
    expect(layout.yearLabel).toBe('2026');
    expect(layout.heroLabel).toBe('BOOKS FINISHED');
    expect(layout.stats.map((stat) => stat.label)).toEqual(['PAGES READ', 'AVG PAGES', 'BUSIEST MONTH']);
    expect(layout.covers).toHaveLength(5);

    const boxes = [layout.hero, ...layout.stats, ...layout.covers];
    for (const box of boxes) {
      expect(box.w).toBeGreaterThan(0);
      expect(box.h).toBeGreaterThan(0);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.w).toBeLessThanOrEqual(layout.width);
      expect(box.y + box.h).toBeLessThanOrEqual(layout.height);
    }
    for (let index = 1; index < layout.covers.length; index += 1) {
      expect(layout.covers[index - 1].x + layout.covers[index - 1].w).toBeLessThanOrEqual(layout.covers[index].x);
    }
    const first = layout.stats[0];
    const last = layout.stats[layout.stats.length - 1];
    expect(first.x).toBe(layout.hero.x);
    expect(last.x + last.w).toBe(layout.hero.x + layout.hero.w);
  });

  it('hides the busiest month until two books are finished and skips an empty cover row', () => {
    const layout = layoutYearCard(stats({ booksRead: 1, busiestMonth: 'March' }), 0);
    expect(layout.heroLabel).toBe('BOOK FINISHED');
    expect(layout.stats).toHaveLength(2);
    expect(layout.covers).toEqual([]);
  });

  it('builds the share filename and caption from the year', () => {
    expect(yearCardShareDetails(stats({ booksRead: 1 }))).toEqual({
      title: '2026 in books',
      text: '1 book finished in 2026',
      filename: '2026-in-books.png',
    });
  });
});

describe('cover loading', () => {
  const OriginalImage = globalThis.Image;
  let loads: Array<{ src: string; crossOrigin: string | null }> = [];
  const taintedSrcs = new Set<string>();

  class FakeImage {
    crossOrigin: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    naturalWidth = 0;
    naturalHeight = 0;
    width = 0;
    height = 0;
    complete = false;
    srcValue = '';

    set src(value: string) {
      this.srcValue = value;
      loads.push({ src: value, crossOrigin: this.crossOrigin });
      if (value.startsWith('https://slow.example/')) return;
      queueMicrotask(() => {
        if (value.includes('missing')) {
          this.onerror?.();
          return;
        }
        this.complete = true;
        this.naturalWidth = 80;
        this.naturalHeight = 120;
        this.width = 80;
        this.height = 120;
        if (taintedSrcs.has(value)) taintedImages.add(this);
        this.onload?.();
      });
    }

    get src() {
      return this.srcValue;
    }
  }

  beforeEach(() => {
    loads = [];
    taintedSrcs.clear();
    includeRoundRect = true;
    measureScale = 8;
    contexts = [];
    installCanvas();
    globalThis.Image = FakeImage as unknown as typeof Image;
  });

  afterEach(() => {
    globalThis.Image = OriginalImage;
    vi.restoreAllMocks();
  });

  it('knows which cover URLs would taint a canvas', () => {
    const origin = 'https://app.example';
    expect(coverNeedsAnonymousCors('data:image/png;base64,abc', origin)).toBe(false);
    expect(coverNeedsAnonymousCors('blob:https://app.example/id', origin)).toBe(false);
    expect(coverNeedsAnonymousCors('/covers/local.png', origin)).toBe(false);
    expect(coverNeedsAnonymousCors('https://app.example/covers/local.png', origin)).toBe(false);
    expect(coverNeedsAnonymousCors('https://cdn.example/cover.jpg', origin)).toBe(true);
    expect(coverNeedsAnonymousCors('//cdn.example/cover.jpg', origin)).toBe(true);
    expect(coverNeedsAnonymousCors('http://[', origin)).toBe(true);
  });

  it('draws a same-origin cover without a CORS request', async () => {
    const origin = location.origin;
    const image = await loadDrawableCover(`${origin}/covers/local.png`);
    expect(image).toBeInstanceOf(FakeImage);
    expect(loads).toEqual([{ src: `${origin}/covers/local.png`, crossOrigin: null }]);
  });

  it('falls back to the placeholder when a remote cover fails', async () => {
    const image = await loadDrawableCover('https://cdn.example/missing.jpg');
    expect(image).toBeInstanceOf(FakeImage);
    expect(loads.map((load) => load.src)).toEqual([
      'https://cdn.example/missing.jpg',
      FALLBACK_COVER_DATA_URL,
    ]);
    expect(loads[0].crossOrigin).toBe('anonymous');
    expect(loads[1].crossOrigin).toBeNull();
  });

  it('does not paint a tainted remote cover, and uses the placeholder instead', async () => {
    taintedSrcs.add('https://cdn.example/tainted.jpg');
    const image = await loadDrawableCover('https://cdn.example/tainted.jpg');
    expect((image as FakeImage).srcValue).toBe(FALLBACK_COVER_DATA_URL);
  });

  it('omits the cover when the placeholder would taint the canvas too', async () => {
    taintedSrcs.add('https://cdn.example/tainted.jpg');
    taintedSrcs.add(FALLBACK_COVER_DATA_URL);
    await expect(loadDrawableCover('https://cdn.example/tainted.jpg')).resolves.toBeNull();
  });

  it('gives up on a cover that never loads so offline share can finish', async () => {
    const image = await loadDrawableCover('https://slow.example/hang.jpg', 20);
    expect((image as FakeImage).srcValue).toBe(FALLBACK_COVER_DATA_URL);
  });
});

describe('renderYearInBooksPng', () => {
  let toBlob: typeof HTMLCanvasElement.prototype.toBlob | undefined;

  beforeEach(() => {
    includeRoundRect = true;
    measureScale = 8;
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

  it('draws the year, the stats, and only the covers that loaded', async () => {
    const image = await renderYearInBooksPng(
      stats({ coverSrcs: ['https://cdn.example/a.jpg', 'https://cdn.example/missing.jpg', 'data:image/png;base64,ok'] }),
      {
        loadCover: async (src) => (src.includes('missing') ? null : fakeCover(src)),
      },
    );

    expect(image.width).toBe(YEAR_CARD_WIDTH);
    expect(image.height).toBe(YEAR_CARD_HEIGHT);
    expect(image.blob.type).toBe('image/png');
    expect(image.coversDrawn).toBe(2);
    expect(image.coversOmitted).toBe(1);
    const calls = contexts[0]?.calls ?? [];
    const drawn = textsOf(calls);
    expect(drawn).toContain('SPINE SCANNER');
    expect(drawn).toContain('2026');
    expect(drawn).toContain('in books');
    expect(drawn).toContain('4');
    expect(drawn).toContain('BOOKS FINISHED');
    expect(drawn).toContain((1280).toLocaleString());
    expect(drawn).toContain('320');
    expect(drawn).toContain('March');
    expect(drawn).toContain('BUSIEST MONTH');
    expect(drawn).toContain('Spine Scanner · on this device');
    expect(calls.filter((call) => call.op === 'drawImage')).toHaveLength(2);
    expect(calls.some((call) => call.op === 'roundRect')).toBe(true);
  });

  it('draws rounded panels without roundRect', async () => {
    includeRoundRect = false;
    await renderYearInBooksPng(stats({ booksRead: 1, coverSrcs: [] }), { loadCover: async () => null });
    const calls = contexts[0]?.calls ?? [];
    expect(calls.some((call) => call.op === 'arcTo')).toBe(true);
    expect(textsOf(calls)).toContain('BOOK FINISHED');
  });

  it('shrinks a long month name until it fits the tile', async () => {
    measureScale = 40;
    await renderYearInBooksPng(stats({ busiestMonth: 'September' }), { loadCover: async () => null });
    expect(contexts[0]?.fonts.some((font) => font.startsWith('800 22px'))).toBe(true);
  });

  it('encodes through toDataURL when toBlob is missing', async () => {
    delete (HTMLCanvasElement.prototype as { toBlob?: unknown }).toBlob;
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,QQ==');
    const image = await renderYearInBooksPng(stats(), { loadCover: async () => null });
    expect(image.blob.type).toBe('image/png');
    expect(image.blob.size).toBe(1);
  });

  it('redraws without covers when the export is tainted', async () => {
    let encodes = 0;
    HTMLCanvasElement.prototype.toBlob = function (callback) {
      encodes += 1;
      if (encodes === 1) throw new DOMException('tainted', 'SecurityError');
      callback?.(new Blob(['ok'], { type: 'image/png' }));
    };
    const image = await renderYearInBooksPng(
      stats({ coverSrcs: ['https://cdn.example/a.jpg'] }),
      { loadCover: async () => fakeCover('a') },
    );
    expect(image.coversDrawn).toBe(0);
    expect(image.coversOmitted).toBe(1);
    expect(contexts.length).toBeGreaterThanOrEqual(2);
    const retry = contexts[contexts.length - 1];
    expect(retry?.calls.some((call) => call.op === 'drawImage')).toBe(false);
    expect(textsOf(retry?.calls ?? [])).toContain('2026');
  });

  it('reports a canvas that cannot be created', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    await expect(renderYearInBooksPng(stats(), { loadCover: async () => null })).rejects.toThrow(/could not draw/i);
  });
});

describe('shareOrDownloadYearCard', () => {
  const originalShare = navigator.share;
  const originalCanShare = navigator.canShare;
  const blob = new Blob(['png'], { type: 'image/png' });
  const details = { title: '2026 in books', text: '2 books finished in 2026' };
  let downloadName = '';
  let downloadHref = '';

  beforeEach(() => {
    downloadName = '';
    downloadHref = '';
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:year');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function mockClick(this: HTMLAnchorElement) {
      downloadName = this.download;
      downloadHref = this.href;
    });
  });

  afterEach(() => {
    Object.assign(navigator, { share: originalShare, canShare: originalCanShare });
    vi.restoreAllMocks();
  });

  it('is false when the browser cannot share files', () => {
    Object.assign(navigator, { share: undefined, canShare: undefined });
    expect(canShareImageFiles()).toBe(false);
    Object.assign(navigator, {
      share: vi.fn(),
      canShare: () => {
        throw new Error('unsupported');
      },
    });
    expect(canShareImageFiles()).toBe(false);
  });

  it('shares the PNG file when the platform accepts files and text', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      share,
      canShare: (data: ShareData) => Boolean(data.files?.length),
    });
    await expect(shareOrDownloadYearCard(blob, '2026-in-books.png', details)).resolves.toBe('shared');
    const payload = share.mock.calls[0][0] as ShareData;
    expect(payload.title).toBe(details.title);
    expect(payload.text).toBe(details.text);
    const file = payload.files?.[0];
    expect(file).toBeInstanceOf(File);
    expect(file?.name).toBe('2026-in-books.png');
    expect(file?.type).toBe('image/png');
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it('shares the file alone when the platform rejects a caption', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      share,
      canShare: (data: ShareData) => Boolean(data.files?.length) && !data.title,
    });
    await expect(shareOrDownloadYearCard(blob, '2026-in-books.png', details)).resolves.toBe('shared');
    const payload = share.mock.calls[0][0] as ShareData;
    expect(payload.files).toHaveLength(1);
    expect(payload.title).toBeUndefined();
  });

  it('keeps the image when the share tap has expired', async () => {
    Object.assign(navigator, {
      share: vi.fn().mockRejectedValue(new DOMException('gesture expired', 'NotAllowedError')),
      canShare: () => true,
    });
    await expect(shareOrDownloadYearCard(blob, '2026-in-books.png', details)).resolves.toBe('needs-gesture');
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it('does not download when the share sheet is cancelled', async () => {
    Object.assign(navigator, {
      share: vi.fn().mockRejectedValue(Object.assign(new Error('nope'), { name: 'AbortError' })),
      canShare: () => true,
    });
    await expect(shareOrDownloadYearCard(blob, '2026-in-books.png', details)).resolves.toBe('cancelled');
    expect(HTMLAnchorElement.prototype.click).not.toHaveBeenCalled();
  });

  it('downloads when sharing fails for another reason', async () => {
    Object.assign(navigator, {
      share: vi.fn().mockRejectedValue(new Error('not allowed')),
      canShare: () => true,
    });
    await expect(shareOrDownloadYearCard(blob, '2026-in-books.png', details)).resolves.toBe('downloaded');
    expect(downloadName).toBe('2026-in-books.png');
    expect(downloadHref).toContain('blob:year');
  });

  it('downloads when file sharing is unavailable', async () => {
    Object.assign(navigator, { share: undefined, canShare: undefined });
    await expect(shareOrDownloadYearCard(blob, 'year.png', details)).resolves.toBe('downloaded');
    expect(downloadName).toBe('year.png');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:year');
  });

  it('downloads when canShare throws', async () => {
    Object.assign(navigator, {
      share: vi.fn(),
      canShare: () => {
        throw new Error('unsupported');
      },
    });
    await expect(shareOrDownloadYearCard(blob, 'year.png', details)).resolves.toBe('downloaded');
    expect(downloadName).toBe('year.png');
  });
});
