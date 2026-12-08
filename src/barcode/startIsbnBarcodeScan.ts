import { isbnFromBarcodeText } from './isbnEntry.ts';

/** Pause between native BarcodeDetector frames. About 7fps, enough for a steady barcode. */
const NATIVE_INTERVAL_MS = 150;

export type IsbnBarcodeEngine = 'native' | 'zxing';

export interface IsbnBarcodeSession {
  engine: IsbnBarcodeEngine;
  stop: () => void;
}

interface DetectedBarcode {
  rawValue?: string;
}

interface NativeDetector {
  detect: (source: HTMLVideoElement) => Promise<DetectedBarcode[]>;
}

interface NativeDetectorCtor {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

interface ZxingReader {
  read: (video: HTMLVideoElement, onText: (text: string) => void) => Promise<{ stop: () => void }>;
}

export interface IsbnBarcodeScanDeps {
  BarcodeDetector?: NativeDetectorCtor;
  /** Loads the ZXing reader. Defaults to a dynamic import so the library stays out of the first load. */
  loadZxing?: () => Promise<ZxingReader>;
  intervalMs?: number;
}

function detectorFromWindow(): NativeDetectorCtor | undefined {
  if (typeof window === 'undefined') return undefined;
  const candidate = (window as Window & { BarcodeDetector?: NativeDetectorCtor }).BarcodeDetector;
  return typeof candidate === 'function' ? candidate : undefined;
}

/**
 * Lazy ZXing reader limited to EAN-13.
 * Used when BarcodeDetector is missing, which includes iOS Safari.
 */
export async function loadZxingIsbnReader(): Promise<ZxingReader> {
  const [browserMod, libraryMod] = await Promise.all([
    import('@zxing/browser'),
    import('@zxing/library'),
  ]);
  const hints = new Map();
  hints.set(libraryMod.DecodeHintType.POSSIBLE_FORMATS, [libraryMod.BarcodeFormat.EAN_13]);
  hints.set(libraryMod.DecodeHintType.TRY_HARDER, true);
  const reader = new browserMod.BrowserMultiFormatReader(hints);
  return {
    async read(video, onText) {
      const controls = await reader.decodeFromVideoElement(video, (result) => {
        if (result) onText(result.getText());
      });
      return {
        stop: () => {
          controls.stop();
          const reset = (reader as { reset?: () => void }).reset;
          try { reset?.(); } catch { /* already released */ }
        },
      };
    },
  };
}

async function openNativeDetector(Ctor: NativeDetectorCtor): Promise<NativeDetector | null> {
  try {
    if (typeof Ctor.getSupportedFormats === 'function') {
      const formats = await Ctor.getSupportedFormats();
      if (!formats.includes('ean_13')) return null;
    }
    return new Ctor({ formats: ['ean_13'] });
  } catch {
    return null;
  }
}

/**
 * Watch a camera frame for an ISBN barcode.
 * Prefers the native BarcodeDetector and falls back to a lazy ZXing reader.
 * Calls `onIsbn` once, with a checksum-valid ISBN-10 or ISBN-13.
 */
export async function startIsbnBarcodeScan(
  video: HTMLVideoElement,
  onIsbn: (isbn: string) => void,
  deps: IsbnBarcodeScanDeps = {},
): Promise<IsbnBarcodeSession> {
  const loadZxing = deps.loadZxing ?? loadZxingIsbnReader;
  const Ctor = deps.BarcodeDetector ?? detectorFromWindow();
  const native = Ctor ? await openNativeDetector(Ctor) : null;

  let stopped = false;
  let found = false;
  const deliver = (raw: string) => {
    if (stopped || found) return;
    const isbn = isbnFromBarcodeText(raw);
    if (!isbn) return;
    found = true;
    onIsbn(isbn);
  };

  if (native) {
    const intervalMs = deps.intervalMs ?? NATIVE_INTERVAL_MS;
    let timer = 0;
    const tick = async () => {
      if (stopped || found) return;
      try {
        const codes = await native.detect(video);
        for (const code of codes) deliver(code.rawValue ?? '');
      } catch { /* try the next frame */ }
      if (!stopped && !found) timer = window.setTimeout(() => { void tick(); }, intervalMs);
    };
    void tick();
    return {
      engine: 'native',
      stop: () => {
        stopped = true;
        window.clearTimeout(timer);
      },
    };
  }

  const zxing = await loadZxing();
  if (stopped) return { engine: 'zxing', stop: () => { stopped = true; } };
  const controls = await zxing.read(video, deliver);
  return {
    engine: 'zxing',
    stop: () => {
      stopped = true;
      controls.stop();
    },
  };
}
