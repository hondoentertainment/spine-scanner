import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { cleanIsbnInput, isbnEntryIssue, isbnEntryMessage, parseIsbnEntry } from '../barcode/isbnEntry.ts';
import { startIsbnBarcodeScan, type IsbnBarcodeSession } from '../barcode/startIsbnBarcodeScan.ts';
import type { ShelfMetadataHit } from '../shelf/types.ts';
import { uiContracts } from '../testing/uiContracts.ts';
import s from './IsbnBarcodeFallback.module.css';

type IsbnBarcodeFallbackProps = {
  bookTitle: string;
  lookupIsbn: (isbn: string) => Promise<ShelfMetadataHit | null>;
  onReplace: (hit: ShelfMetadataHit) => void;
  onClose: () => void;
  /** Test seam. When set, the camera is not opened and this result is treated as a scan. */
  readBarcode?: () => Promise<string | null>;
};

const IsbnBarcodeFallback = ({
  bookTitle,
  lookupIsbn,
  onReplace,
  onClose,
  readBarcode,
}: IsbnBarcodeFallbackProps) => {
  const inputId = useId();
  const errorId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const acceptRef = useRef<(raw: string) => Promise<void>>(async () => {});
  const busyRef = useRef(false);
  const aliveRef = useRef(true);
  const [value, setValue] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [cameraLive, setCameraLive] = useState(false);
  const [cameraNote, setCameraNote] = useState(readBarcode ? '' : 'Starting the camera…');

  const accept = useCallback(async (raw: string) => {
    if (busyRef.current) return;
    const isbn = parseIsbnEntry(raw);
    if (!isbn) {
      const issue = isbnEntryIssue(raw);
      setMessage(isbnEntryMessage(issue ?? 'checksum'));
      return;
    }
    busyRef.current = true;
    setMessage('');
    setPending(true);
    try {
      const hit = await lookupIsbn(isbn);
      if (!aliveRef.current) return;
      if (!hit?.title) {
        setMessage('No book found for that ISBN.');
        return;
      }
      onReplace(hit);
    } catch {
      if (aliveRef.current) setMessage('Could not look up that ISBN.');
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setPending(false);
    }
  }, [lookupIsbn, onReplace]);

  useEffect(() => {
    acceptRef.current = accept;
  }, [accept]);

  useEffect(() => {
    // StrictMode runs setup, cleanup, then setup again on the same instance.
    // The cleanup marks the panel closed; the next setup has to open it again
    // or the lookup that follows never replaces the match and stays on "Looking…".
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (readBarcode) {
      let cancelled = false;
      void readBarcode().then((scanned) => {
        if (!cancelled && scanned) void acceptRef.current(scanned);
      }).catch(() => {
        if (!cancelled) setCameraNote('The barcode reader stopped. Type the ISBN.');
      });
      return () => { cancelled = true; };
    }

    const video = videoRef.current;
    if (!video) {
      setCameraNote('No camera is available. Type the ISBN.');
      return;
    }

    let cancelled = false;
    let session: IsbnBarcodeSession | null = null;
    let stream: MediaStream | null = null;

    const release = () => {
      session?.stop();
      session = null;
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
      if (video.srcObject) video.srcObject = null;
    };

    const start = async () => {
      const getUserMedia = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
      if (!getUserMedia) {
        if (!cancelled) setCameraNote('No camera is available. Type the ISBN.');
        return;
      }
      try {
        stream = await getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          stream = null;
          return;
        }
        video.srcObject = stream;
        video.muted = true;
        await video.play().catch(() => undefined);
        if (cancelled) {
          release();
          return;
        }
        setCameraLive(true);
        setCameraNote('Point at the ISBN barcode on the back cover.');
        session = await startIsbnBarcodeScan(video, (isbn) => {
          void acceptRef.current(isbn);
        });
        if (cancelled) release();
      } catch {
        if (!cancelled) {
          release();
          setCameraLive(false);
          setCameraNote('No camera is available. Type the ISBN.');
        }
      }
    };

    void start();
    return () => {
      cancelled = true;
      release();
    };
  }, [readBarcode]);

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const issue = isbnEntryIssue(value);
    if (issue) {
      setMessage(isbnEntryMessage(issue));
      return;
    }
    void accept(value);
  };

  const cleanedLength = cleanIsbnInput(value).length;
  const canSubmit = cleanedLength === 10 || cleanedLength === 13;
  const name = bookTitle || 'this book';

  return (
    <section className={s.panel} aria-label={`ISBN barcode for ${name}`} data-testid={uiContracts.isbnBarcodeFallbackTestId}>
      <h3 ref={headingRef} tabIndex={-1} className={s.heading}>Scan the barcode</h3>
      <p className={s.lead}>
        Point the camera at the ISBN barcode on the back cover, or type it if the camera misses.
      </p>
      {!readBarcode && (
        <video
          ref={videoRef}
          className={s.video}
          hidden={!cameraLive}
          muted
          playsInline
          autoPlay
          aria-hidden="true"
        />
      )}
      {cameraNote ? <p className={s.note} role="status">{cameraNote}</p> : null}
      <form className={s.form} onSubmit={onSubmit}>
        <label htmlFor={inputId}>Type the ISBN</label>
        <div className={s.row}>
          <input
            id={inputId}
            className={s.input}
            type="text"
            inputMode="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={value}
            placeholder="Type an ISBN"
            data-testid={uiContracts.isbnBarcodeInputTestId}
            aria-label={`Type the ISBN for ${name}`}
            aria-invalid={message.length > 0}
            aria-describedby={message ? errorId : undefined}
            disabled={pending}
            onChange={(event) => {
              setValue(event.target.value);
              setMessage('');
            }}
          />
          <button
            type="submit"
            className={s.submit}
            data-testid={uiContracts.isbnBarcodeSubmitTestId}
            disabled={!canSubmit || pending}
          >
            {pending ? 'Looking…' : 'Replace match'}
          </button>
        </div>
      </form>
      {message ? <p id={errorId} className={s.error} role="alert">{message}</p> : null}
      <button type="button" className={s.close} onClick={onClose}>
        Close
      </button>
    </section>
  );
};

export default IsbnBarcodeFallback;
