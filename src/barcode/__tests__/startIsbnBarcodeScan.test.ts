import { describe, expect, it, vi } from 'vitest';
import { loadZxingIsbnReader, startIsbnBarcodeScan } from '../startIsbnBarcodeScan.ts';

const { constructed } = vi.hoisted(() => ({
  constructed: [] as Array<{
    hints: Map<unknown, unknown>;
    decodeFromVideoElement: ReturnType<typeof vi.fn>;
    reset: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock('@zxing/browser', () => ({
  BrowserMultiFormatReader: class {
    hints: Map<unknown, unknown>;
    decodeFromVideoElement: ReturnType<typeof vi.fn>;
    reset: ReturnType<typeof vi.fn>;
    constructor(hints: Map<unknown, unknown>) {
      this.hints = hints;
      this.decodeFromVideoElement = vi.fn(async () => ({ stop: vi.fn() }));
      this.reset = vi.fn();
      constructed.push(this);
    }
  },
}));

vi.mock('@zxing/library', () => ({
  DecodeHintType: { POSSIBLE_FORMATS: 'formats', TRY_HARDER: 'try' },
  BarcodeFormat: { EAN_13: 'ean_13' },
}));

const video = () => document.createElement('video');

describe('startIsbnBarcodeScan', () => {
  it('uses BarcodeDetector and does not load ZXing when EAN-13 is supported', async () => {
    const detect = vi.fn().mockResolvedValue([{ rawValue: '9780306406157' }]);
    class Detector {
      static async getSupportedFormats() {
        return ['ean_13', 'qr_code'];
      }
      detect = detect;
    }
    const loadZxing = vi.fn();
    const onIsbn = vi.fn();

    const session = await startIsbnBarcodeScan(video(), onIsbn, {
      BarcodeDetector: Detector,
      loadZxing,
    });

    expect(session.engine).toBe('native');
    expect(loadZxing).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(onIsbn).toHaveBeenCalledWith('9780306406157'));
    expect(detect).toHaveBeenCalled();
    session.stop();
    expect(onIsbn).toHaveBeenCalledTimes(1);
  });

  it('ignores a bad checksum and keeps watching', async () => {
    const detect = vi.fn()
      .mockResolvedValueOnce([{ rawValue: '9780306406158' }])
      .mockResolvedValueOnce([{ rawValue: 'ISBN 978-0-306-40615-7' }]);
    class Detector {
      static async getSupportedFormats() {
        return ['ean_13'];
      }
      detect = detect;
    }
    const onIsbn = vi.fn();
    const session = await startIsbnBarcodeScan(video(), onIsbn, {
      BarcodeDetector: Detector,
      intervalMs: 1,
      loadZxing: vi.fn(),
    });

    await vi.waitFor(() => expect(onIsbn).toHaveBeenCalledWith('9780306406157'));
    session.stop();
  });

  it('does not report a code that arrives after stop', async () => {
    let resolveDetect: (codes: Array<{ rawValue: string }>) => void = () => {};
    const detect = vi.fn(() => new Promise<Array<{ rawValue: string }>>((resolve) => {
      resolveDetect = resolve;
    }));
    class Detector {
      detect = detect;
    }
    const onIsbn = vi.fn();
    const session = await startIsbnBarcodeScan(video(), onIsbn, {
      BarcodeDetector: Detector,
      loadZxing: vi.fn(),
    });
    session.stop();
    resolveDetect([{ rawValue: '9780306406157' }]);
    await Promise.resolve();
    expect(onIsbn).not.toHaveBeenCalled();
  });

  it('falls back to ZXing when the native detector cannot read EAN-13', async () => {
    const stop = vi.fn();
    let onText: (text: string) => void = () => {};
    const loadZxing = vi.fn(async () => ({
      read: async (_video: HTMLVideoElement, callback: (text: string) => void) => {
        onText = callback;
        return { stop };
      },
    }));
    class Detector {
      static async getSupportedFormats() {
        return ['qr_code'];
      }
      detect = vi.fn();
    }
    const onIsbn = vi.fn();
    const session = await startIsbnBarcodeScan(video(), onIsbn, {
      BarcodeDetector: Detector,
      loadZxing,
    });

    expect(session.engine).toBe('zxing');
    expect(loadZxing).toHaveBeenCalledTimes(1);
    onText('9780306406158');
    expect(onIsbn).not.toHaveBeenCalled();
    onText('9780306406157');
    expect(onIsbn).toHaveBeenCalledWith('9780306406157');
    onText('9780306406157');
    expect(onIsbn).toHaveBeenCalledTimes(1);
    session.stop();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('keeps watching after a native detect error', async () => {
    const detect = vi.fn()
      .mockRejectedValueOnce(new Error('frame'))
      .mockResolvedValueOnce([{ rawValue: '9780306406157' }]);
    class Detector {
      detect = detect;
    }
    const onIsbn = vi.fn();
    const session = await startIsbnBarcodeScan(video(), onIsbn, {
      BarcodeDetector: Detector,
      intervalMs: 1,
      loadZxing: vi.fn(),
    });
    await vi.waitFor(() => expect(onIsbn).toHaveBeenCalledWith('9780306406157'));
    session.stop();
  });

  it('uses the window detector when one is not injected', async () => {
    const detect = vi.fn().mockResolvedValue([{ rawValue: '9780306406157' }]);
    class Detector {
      static async getSupportedFormats() {
        return ['ean_13'];
      }
      detect = detect;
    }
    const browser = window as Window & { BarcodeDetector?: typeof Detector };
    browser.BarcodeDetector = Detector;
    try {
      const onIsbn = vi.fn();
      const session = await startIsbnBarcodeScan(video(), onIsbn);
      expect(session.engine).toBe('native');
      await vi.waitFor(() => expect(onIsbn).toHaveBeenCalledWith('9780306406157'));
      session.stop();
    } finally {
      delete browser.BarcodeDetector;
    }
  });

  it('uses the lazy ZXing reader when the window has no BarcodeDetector', async () => {
    const session = await startIsbnBarcodeScan(video(), vi.fn());
    expect(session.engine).toBe('zxing');
    session.stop();
  });

  it('lazy-loads a ZXing reader limited to EAN-13', async () => {
    constructed.length = 0;
    const reader = await loadZxingIsbnReader();
    expect(constructed).toHaveLength(1);
    expect(constructed[0].hints.get('formats')).toEqual(['ean_13']);
    expect(constructed[0].hints.get('try')).toBe(true);

    const element = video();
    const handle = await reader.read(element, () => {});
    expect(constructed[0].decodeFromVideoElement).toHaveBeenCalledWith(element, expect.any(Function));
    handle.stop();
    expect(constructed[0].reset).toHaveBeenCalled();
  });
});
