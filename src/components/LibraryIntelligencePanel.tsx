import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useBookStore } from '../store/useBookStore.ts';
import { useReadingSessionStore } from '../store/useReadingSessionStore.ts';
import { downloadTextFile } from '../utils/downloadTextFile.ts';
import { formatLoanDue } from '../utils/loans.ts';
import { householdLoans, libraryIntelligenceSnapshot, shelfBenchmark } from '../intelligence/libraryIntelligence.ts';
import s from './LibraryIntelligencePanel.module.css';

const FIELDS = [
  ['targetBooks', 'Target books on shelf (exclude already cataloged copies)'],
  ['detected', 'Detected spines'],
  ['initiallyCorrect', 'Correct initial matches'],
  ['verifiedSaved', 'Verified new books saved'],
  ['elapsedSeconds', 'Scan + review + save (seconds)'],
  ['manualSeconds', 'Manual cataloging of same books (seconds, optional)'],
] as const;
type Field = typeof FIELDS[number][0];

export default function LibraryIntelligencePanel() {
  const books = useBookStore((state) => state.books);
  const shelves = useBookStore((state) => state.shelves);
  const markBookReturned = useBookStore((state) => state.markBookReturned);
  const sessions = useReadingSessionStore((state) => state.sessions);
  const navigate = useNavigate();
  const now = useMemo(() => new Date(), []);
  const snapshot = useMemo(() => libraryIntelligenceSnapshot(books, shelves, sessions, now), [books, shelves, sessions, now]);
  const loans = useMemo(() => householdLoans(books, now), [books, now]);
  const [fields, setFields] = useState<Partial<Record<Field, string>>>({});
  const [runs, setRuns] = useState<ReturnType<typeof shelfBenchmark>[]>([]);
  const [message, setMessage] = useState('');
  const [confirmReturn, setConfirmReturn] = useState<string | null>(null);
  const m = snapshot.metrics;
  const saveMeasurement = (event: React.FormEvent) => {
    event.preventDefault();
    try {
      const required = FIELDS.filter(([key]) => key !== 'manualSeconds');
      if (required.some(([key]) => !fields[key]?.trim())) throw new Error('Fill all required measurements.');
      const run = shelfBenchmark({
        targetBooks: Number(fields.targetBooks), detected: Number(fields.detected),
        initiallyCorrect: Number(fields.initiallyCorrect), verifiedSaved: Number(fields.verifiedSaved),
        elapsedSeconds: Number(fields.elapsedSeconds),
        ...(fields.manualSeconds?.trim() ? { manualSeconds: Number(fields.manualSeconds) } : {}),
      });
      setRuns((previous) => [...previous, run]);
      setFields({});
      setMessage('Measurement recorded for this session. Download the log before leaving.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Invalid benchmark measurement.');
    }
  };

  const download = (data: unknown, name: string) => {
    downloadTextFile(JSON.stringify(data, null, 2), name, 'application/json');
  };

  return (
    <div className={s.panel}>
      <section className={s.section} aria-label="Collection audit">
        <h3>Collection audit</h3>
        <dl className={s.metrics}>
          <div><dt>Owned</dt><dd>{m.booksOwned}</dd></div>
          <div><dt>Mapped</dt><dd>{m.mappedBooks} / {m.booksOwned}</dd></div>
          <div><dt>Needs review</dt><dd>{m.needsReview}</dd></div>
          <div><dt>Exact duplicate groups</dt><dd>{m.exactDuplicateGroups}</dd></div>
          <div><dt>Possible edition groups</dt><dd>{m.possibleEditionGroups}</dd></div>
          <div><dt>Lent out</dt><dd>{m.lentOut} ({m.overdueLoans} overdue)</dd></div>
        </dl>
        <button className={s.action} type="button" onClick={() => download({
          schema: 'spine-scanner.collection-audit.v1', generatedAt: new Date().toISOString(), metrics: m,
        }, 'spine-scanner-collection-audit.json')}>Download collection audit</button>
      </section>
      <section className={s.section} aria-label="Household lending">
        <h3>Household lending</h3>
        <p>Copies grouped by borrower. This is your private lending ledger, not a shared account.</p>
        {loans.length === 0 ? <p>No books currently lent out.</p> : loans.map((group) => (
          <div key={group.borrower} className={s.borrower}>
            <h4>{group.borrower} · {group.loans.length}</h4>
            <ul className={s.loans}>
              {group.loans.map(({ book }) => (
                <li key={book.id}>
                  <button className={s.link} type="button" onClick={() => navigate(`/library?id=${encodeURIComponent(book.id)}`)}>{book.title}</button>
                  <span>{formatLoanDue(book, now)}</span>
                  {confirmReturn === book.id ? (
                    <div className={s.actions}>
                      <button type="button" className={s.action} onClick={() => { markBookReturned(book.id); setConfirmReturn(null); }}>Confirm return</button>
                      <button type="button" className={s.action} onClick={() => setConfirmReturn(null)}>Cancel</button>
                    </div>
                  ) : <button type="button" className={s.action} onClick={() => setConfirmReturn(book.id)} aria-label={`Return ${book.title}`}>Mark returned</button>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
      <section className={s.section} aria-label="Hondo Life Intelligence">
        <h3>Hondo Life Intelligence</h3>
        <p>Download aggregate reading metrics for the Intellectual pillar. No titles, notes, ISBNs, borrower names, or account IDs leave the app. No automatic upload is configured.</p>
        <button type="button" className={s.action} onClick={() => download(libraryIntelligenceSnapshot(books, shelves, sessions), 'hondo-reading-snapshot.json')}>Download Hondo reading snapshot</button>
      </section>
      <section className={s.section} aria-label="Shelf scan field benchmark">
        <h3>Shelf scan field benchmark</h3>
        <p>Compare the real shelf to a scan after review. Count only target books not already cataloged; time capture, corrections, and save together. Manual timing is optional and must cover the same verified books.</p>
        <form className={s.form} onSubmit={saveMeasurement}>
          {FIELDS.map(([key, label]) => (
            <label key={key}>
              <span>{label}</span>
              <input type="number" min={key === 'targetBooks' || key.endsWith('Seconds') ? 1 : 0}
                step={key.endsWith('Seconds') ? 'any' : 1} required={key !== 'manualSeconds'}
                value={fields[key] ?? ''} onChange={(event) => setFields((current) => ({ ...current, [key]: event.target.value }))} />
            </label>
          ))}
          <button className={s.action} type="submit">Record measured scan</button>
        </form>
        <p role="status" className={s.message}>{message}</p>
        {runs.length > 0 && (
          <>
            <ul className={s.results}>
              {runs.map((run, index) => <li key={index}>
                Scan {index + 1}: {run.verifiedBooksPerMinute.toFixed(1)} verified books/min · {Math.round(run.initialRecall * 100)}% initial recall · {run.initialPrecision == null ? 'No detections' : `${Math.round(run.initialPrecision * 100)}% initial precision`}
                {run.speedupVsManual != null ? ` · ${run.speedupVsManual.toFixed(2)}× manual speed` : ''}
              </li>)}
            </ul>
            <button className={s.action} type="button" onClick={() => download(runs, 'spine-scanner-shelf-benchmarks.json')}>Download {runs.length} measured {runs.length === 1 ? 'scan' : 'scans'}</button>
          </>
        )}
      </section>
    </div>
  );
}
