import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Share2, BookOpen } from 'lucide-react';
import { loadLibrarySubjects, peekLibrarySubjects } from '../recommendations/engine.ts';
import { deriveReadingPersona, personaShareDetails, type ReadingPersona } from '../sharing/readingPersona.ts';
import { renderReadingPersonaPng } from '../sharing/readingPersonaImage.ts';
import { canShareImageFiles, shareOrDownloadYearCard } from '../sharing/yearInBooksImage.ts';
import type { BookEntry } from '../types.ts';
import layout from './ReadingLayout.module.css';
import s from './ReadingPersonaCard.module.css';

interface ReadingPersonaCardProps {
  books: BookEntry[];
  shelves?: Array<{ id: string; name: string }>;
}

function personaImageKey(persona: ReadingPersona): string {
  return JSON.stringify([
    persona.kind,
    persona.label,
    persona.portrait,
    persona.traits,
    persona.bookCount,
    persona.finishedCount,
    persona.coverSrcs,
  ]);
}

export default function ReadingPersonaCard({ books, shelves = [] }: ReadingPersonaCardProps) {
  const peeked = useMemo(() => peekLibrarySubjects(books), [books]);
  const [loadedSubjects, setLoadedSubjects] = useState<Record<string, string[]> | null>(null);
  const subjects = loadedSubjects ?? peeked;
  const persona = useMemo(
    () => deriveReadingPersona(books, subjects, shelves),
    [books, subjects, shelves],
  );

  useEffect(() => {
    let cancelled = false;
    setLoadedSubjects(null);
    void loadLibrarySubjects(books).then((next) => {
      if (!cancelled) setLoadedSubjects(next);
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [books]);

  const imageKey = useMemo(() => personaImageKey(persona), [persona]);
  const [sharing, setSharing] = useState(false);
  const [shareNote, setShareNote] = useState('');
  const sharingRef = useRef(false);
  const readyImageRef = useRef<{ key: string; blob: Blob } | null>(null);
  const pendingImageRef = useRef<{ key: string; promise: Promise<Blob> } | null>(null);
  const canShare = canShareImageFiles();

  const requestImage = useCallback(() => {
    const ready = readyImageRef.current;
    if (ready?.key === imageKey) return Promise.resolve(ready.blob);
    const pending = pendingImageRef.current;
    if (pending?.key === imageKey) return pending.promise;
    const key = imageKey;
    const slot: { promise?: Promise<Blob> } = {};
    slot.promise = renderReadingPersonaPng(persona).then((image) => {
      if (pendingImageRef.current?.promise === slot.promise) {
        readyImageRef.current = { key, blob: image.blob };
        pendingImageRef.current = null;
      }
      return image.blob;
    }, (error: unknown) => {
      if (pendingImageRef.current?.promise === slot.promise) pendingImageRef.current = null;
      throw error;
    });
    const promise = slot.promise;
    pendingImageRef.current = { key, promise };
    return promise;
  }, [imageKey, persona]);

  useEffect(() => {
    if (!persona.shareable) return undefined;
    void requestImage().catch(() => undefined);
    return undefined;
  }, [persona.shareable, requestImage]);

  function applyShareOutcome(outcome: Awaited<ReturnType<typeof shareOrDownloadYearCard>>) {
    if (outcome === 'shared') setShareNote('Shared from this device.');
    else if (outcome === 'downloaded') setShareNote('Image downloaded.');
    else if (outcome === 'needs-gesture') setShareNote('Image ready. Tap Share persona again.');
  }

  function sharePersona() {
    if (sharingRef.current || !persona.shareable) return;
    const details = personaShareDetails(persona);
    const ready = readyImageRef.current;
    if (ready?.key === imageKey) {
      sharingRef.current = true;
      setSharing(true);
      setShareNote('');
      void shareOrDownloadYearCard(ready.blob, details.filename, details).then((outcome) => {
        applyShareOutcome(outcome);
      }).catch(() => {
        setShareNote('Could not create the image.');
      }).finally(() => {
        sharingRef.current = false;
        setSharing(false);
      });
      return;
    }

    sharingRef.current = true;
    setSharing(true);
    setShareNote('');
    void requestImage().then(async (blob) => {
      const outcome = await shareOrDownloadYearCard(blob, details.filename, details);
      applyShareOutcome(outcome);
    }).catch(() => {
      setShareNote('Could not create the image.');
    }).finally(() => {
      sharingRef.current = false;
      setSharing(false);
    });
  }

  return (
    <section className={layout.section} aria-label="Your reading persona">
      <div className={s.head}>
        <BookOpen size={16} aria-hidden />
        <h2 className={layout.heading}>Your reading persona</h2>
      </div>
      <p className={s.label}>{persona.label}</p>
      <p className={s.portrait}>{persona.portrait}</p>
      {persona.traits.length > 0 && (
        <ul className={s.traits}>
          {persona.traits.map((trait) => (
            <li key={trait} className={s.trait}>{trait}</li>
          ))}
        </ul>
      )}
      {persona.kind !== 'empty' && (
        <div className={s.stats}>
          <div className={s.stat}>
            <span className={s.statValue}>{persona.bookCount}</span>
            <span className={s.statLabel}>{persona.bookCount === 1 ? 'book kept' : 'books kept'}</span>
          </div>
          <div className={s.stat}>
            <span className={s.statValue}>{persona.finishedCount}</span>
            <span className={s.statLabel}>{persona.finishedCount === 1 ? 'copy finished' : 'copies finished'}</span>
          </div>
        </div>
      )}
      {persona.note && <p className={s.note}>{persona.note}</p>}
      {persona.shareable && (
        <div className={s.actions}>
          <button
            type="button"
            className={layout.secondary}
            onClick={() => { void sharePersona(); }}
            disabled={sharing}
            aria-busy={sharing}
            aria-describedby="persona-share-hint"
          >
            {canShare ? <Share2 size={16} aria-hidden /> : <Download size={16} aria-hidden />}
            {sharing ? 'Creating image…' : canShare ? 'Share persona' : 'Download persona'}
          </button>
          <p id="persona-share-hint" className={s.hint}>
            Drawn from the books on this device. Works offline.
          </p>
          {shareNote && (
            <p className={s.shareNote} role="status">{shareNote}</p>
          )}
        </div>
      )}
    </section>
  );
}
