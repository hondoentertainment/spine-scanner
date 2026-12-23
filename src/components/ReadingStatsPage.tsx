import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BarChart3, BookOpen, CalendarDays, Library, ScanLine } from 'lucide-react';
import { useBookStore } from '../store/useBookStore.ts';
import { useReadingSessionStore } from '../store/useReadingSessionStore.ts';
import { getReadingStats, type HeatmapDay, type MonthlyBucket } from '../stats/readingStats.ts';
import { formatLocaleDate } from '../utils/formatDate.ts';
import { pluralize } from '../utils/plural.ts';
import s from './ReadingStatsPage.module.css';

type MonthRange = 'year' | 'rolling';

function heatClass(level: HeatmapDay['level'], inYear: boolean): string {
  if (!inYear) return s.heatPad;
  if (level === 1) return s.heat1;
  if (level === 2) return s.heat2;
  if (level === 3) return s.heat3;
  if (level === 4) return s.heat4;
  return s.heat0;
}

function MonthlyChart({ buckets, metric }: { buckets: MonthlyBucket[]; metric: 'books' | 'pages' }) {
  const max = Math.max(1, ...buckets.map((bucket) => bucket[metric]));

  return (
    <div
      className={s.chart}
      role="img"
      aria-label={metric === 'books' ? 'Books finished each month' : 'Pages finished each month'}
    >
      {buckets.map((bucket) => {
        const value = bucket[metric];
        const heightPct = Math.round((value / max) * 100);
        return (
          <div key={`${bucket.year}-${bucket.month}`} className={s.chartCol}>
            <span className={s.chartValue}>{value > 0 ? value.toLocaleString() : ''}</span>
            <span className={s.chartTrack}>
              <span
                className={`${s.chartBar} ${metric === 'pages' ? s.chartBarPages : ''}`}
                style={{ height: `${value > 0 ? Math.max(heightPct, 6) : 0}%` }}
              />
            </span>
            <span className={s.chartTick}>{bucket.label}</span>
          </div>
        );
      })}
    </div>
  );
}

export default function ReadingStatsPage() {
  const navigate = useNavigate();
  const books = useBookStore((state) => state.books);
  const shelves = useBookStore((state) => state.shelves);
  const sessions = useReadingSessionStore((state) => state.sessions);
  const now = useMemo(() => new Date(), []);
  const [year, setYear] = useState(now.getFullYear());
  const [range, setRange] = useState<MonthRange>('year');
  const [metric, setMetric] = useState<'books' | 'pages'>('books');

  const stats = useMemo(
    () => getReadingStats(books, { year, now, sessions, shelves }),
    [books, year, now, sessions, shelves],
  );
  const monthly = range === 'year' ? stats.monthlyYear : stats.monthlyRolling;
  const monthlyTotalBooks = monthly.reduce((sum, bucket) => sum + bucket.books, 0);
  const monthlyTotalPages = monthly.reduce((sum, bucket) => sum + bucket.pages, 0);
  const spreadMax = Math.max(1, ...stats.pageSpread.map((bucket) => bucket.count));
  const heatmapDays = stats.heatmap.weeks.flatMap((week) => week.days).filter((day) => day.inYear);

  if (books.length === 0) {
    return (
      <div className={s.wrap}>
        <header className={`glass ${s.hero}`}>
          <span className={s.eyebrow}>
            <BarChart3 size={14} aria-hidden />
            Reading stats
          </span>
          <h1 className={s.title}>Reading stats</h1>
          <p className={s.lede}>
            Finish a few books with dates and this page fills in a year heatmap, monthly totals, and page-length spread.
          </p>
          <div className={s.heroActions}>
            <button type="button" className={`glass ${s.primary}`} onClick={() => navigate('/scan')}>
              <ScanLine size={18} aria-hidden />
              Start scanning
            </button>
            <button type="button" className={`glass ${s.secondary}`} onClick={() => navigate('/library')}>
              <Library size={18} aria-hidden />
              Open library
            </button>
            <button type="button" className={`glass ${s.secondary}`} onClick={() => navigate('/calendar')}>
              <CalendarDays size={18} aria-hidden />
              Open calendar
            </button>
          </div>
        </header>
        <section className={`glass ${s.empty}`} aria-label="No reading stats yet">
          <p>Your shelf is empty, so there is nothing to chart yet.</p>
        </section>
      </div>
    );
  }

  return (
    <div className={s.wrap}>
      <header className={`glass ${s.hero}`}>
        <span className={s.eyebrow}>
          <BarChart3 size={14} aria-hidden />
          On this device
        </span>
        <h1 className={s.title}>Reading stats</h1>
        <p className={s.lede}>
          A year view of finishes and reading days, plus monthly totals. Goals, streaks, and Year in Books stay on Home and Profile.
        </p>
        <div className={s.toolbar}>
          <label className={s.field}>
            <span>Year</span>
            <select
              aria-label="Stats year"
              value={year}
              onChange={(event) => setYear(Number(event.target.value))}
            >
              {stats.availableYears.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </label>
          <button type="button" className={`glass ${s.secondary}`} onClick={() => navigate('/calendar')}>
            <CalendarDays size={16} aria-hidden />
            Open calendar
          </button>
        </div>
      </header>

      <section className={`glass ${s.panel}`} aria-labelledby="heatmap-heading">
        <div className={s.panelHead}>
          <CalendarDays size={16} aria-hidden />
          <h2 id="heatmap-heading" className={s.panelTitle}>Reading activity</h2>
        </div>
        {stats.heatmap.totalEvents === 0 ? (
          <p className={s.emptyCopy}>
            No dated reading or finish days in {year}. Mark a book finished, log a session, or add a start date to light up the calendar.
          </p>
        ) : (
          <>
            <p className={s.panelLede}>
              {pluralize(stats.heatmap.activeDays, 'active day')} · {pluralize(stats.heatmap.totalEvents, 'reading event')} in {year}.
            </p>
            <div className={s.heatScroll}>
              <div
                className={s.heatGrid}
                role="img"
                aria-label={`Reading activity heatmap for ${year}, ${stats.heatmap.activeDays} active days`}
              >
                {stats.heatmap.weeks.map((week) => (
                  <div key={week.days[0]?.dateKey} className={s.heatWeek}>
                    {week.days.map((day) => (
                      <span
                        key={day.dateKey}
                        className={`${s.heatCell} ${heatClass(day.level, day.inYear)}`}
                        title={day.inYear ? `${formatLocaleDate(day.dateKey)}: ${pluralize(day.count, 'event')}` : undefined}
                      />
                    ))}
                  </div>
                ))}
              </div>
            </div>
            <div className={s.heatLegend} aria-hidden>
              <span>Less</span>
              <span className={`${s.heatCell} ${s.heat0}`} />
              <span className={`${s.heatCell} ${s.heat1}`} />
              <span className={`${s.heatCell} ${s.heat2}`} />
              <span className={`${s.heatCell} ${s.heat3}`} />
              <span className={`${s.heatCell} ${s.heat4}`} />
              <span>More</span>
            </div>
            <table className="sr-only">
              <caption>Reading activity by day in {year}</caption>
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Events</th>
                </tr>
              </thead>
              <tbody>
                {heatmapDays.filter((day) => day.count > 0).map((day) => (
                  <tr key={day.dateKey}>
                    <td>{formatLocaleDate(day.dateKey)}</td>
                    <td>{day.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      <section className={`glass ${s.panel}`} aria-labelledby="monthly-heading">
        <div className={s.panelHead}>
          <BarChart3 size={16} aria-hidden />
          <h2 id="monthly-heading" className={s.panelTitle}>Books and pages by month</h2>
        </div>
        <div className={s.toggleRow} role="group" aria-label="Month range and chart metric">
          <button
            type="button"
            className={`${s.chip} ${range === 'year' ? s.chipActive : ''}`}
            aria-pressed={range === 'year'}
            onClick={() => setRange('year')}
          >
            {year}
          </button>
          <button
            type="button"
            className={`${s.chip} ${range === 'rolling' ? s.chipActive : ''}`}
            aria-pressed={range === 'rolling'}
            onClick={() => setRange('rolling')}
          >
            Last 12 months
          </button>
          <button
            type="button"
            className={`${s.chip} ${metric === 'books' ? s.chipActive : ''}`}
            aria-pressed={metric === 'books'}
            onClick={() => setMetric('books')}
          >
            Books
          </button>
          <button
            type="button"
            className={`${s.chip} ${metric === 'pages' ? s.chipActive : ''}`}
            aria-pressed={metric === 'pages'}
            onClick={() => setMetric('pages')}
          >
            Pages
          </button>
        </div>
        {monthlyTotalBooks === 0 ? (
          <p className={s.emptyCopy}>
            No finished books with dates in this range. Monthly bars appear after you mark a book read and keep its finish date.
          </p>
        ) : (
          <>
            <p className={s.panelLede}>
              {pluralize(monthlyTotalBooks, 'book')} · {monthlyTotalPages.toLocaleString()} pages
            </p>
            <MonthlyChart buckets={monthly} metric={metric} />
            <table className="sr-only">
              <caption>Monthly finished books and pages</caption>
              <thead>
                <tr>
                  <th scope="col">Month</th>
                  <th scope="col">Books</th>
                  <th scope="col">Pages</th>
                </tr>
              </thead>
              <tbody>
                {monthly.map((bucket) => (
                  <tr key={`${bucket.year}-${bucket.month}`}>
                    <td>{bucket.label} {bucket.year}</td>
                    <td>{bucket.books}</td>
                    <td>{bucket.pages}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      <section className={`glass ${s.panel}`} aria-labelledby="spread-heading">
        <div className={s.panelHead}>
          <BookOpen size={16} aria-hidden />
          <h2 id="spread-heading" className={s.panelTitle}>Page-count spread</h2>
        </div>
        {stats.pageSpreadSource === 'none' ? (
          <p className={s.emptyCopy}>Add page counts to see whether your shelf leans short, medium, long, or epic.</p>
        ) : (
          <>
            <p className={s.panelLede}>
              {stats.pageSpreadSource === 'finished'
                ? 'Based on finished books with a page count.'
                : 'No finished books with page counts yet, so this uses the whole library.'}
            </p>
            <ul className={s.spreadList}>
              {stats.pageSpread.map((bucket) => (
                <li key={bucket.id} className={s.spreadRow}>
                  <div className={s.spreadMeta}>
                    <span>
                      <strong>{bucket.label}</strong>
                      <span className={s.spreadHint}>{bucket.hint}</span>
                    </span>
                    <span>{pluralize(bucket.count, 'book')}</span>
                  </div>
                  <div
                    className={s.spreadTrack}
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={spreadMax}
                    aria-valuenow={bucket.count}
                    aria-label={`${bucket.label}, ${bucket.hint}, ${pluralize(bucket.count, 'book')}`}
                  >
                    <span className={s.spreadFill} style={{ width: `${Math.round((bucket.count / spreadMax) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className={`glass ${s.panel}`} aria-labelledby="taste-heading">
        <div className={s.panelHead}>
          <Library size={16} aria-hidden />
          <h2 id="taste-heading" className={s.panelTitle}>Authors and shelves</h2>
        </div>
        <div className={s.tasteGrid}>
          <div>
            <h3 className={s.subhead}>Top authors</h3>
            {stats.topAuthors.length === 0 ? (
              <p className={s.emptyCopy}>Authors show up once books are on the shelf.</p>
            ) : (
              <ol className={s.rankList}>
                {stats.topAuthors.map((row) => (
                  <li key={row.name}>
                    <span>{row.name}</span>
                    <span>{pluralize(row.count, 'book')}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <div>
            <h3 className={s.subhead}>Top shelves</h3>
            {stats.topGenres.length === 0 ? (
              <p className={s.emptyCopy}>
                Spine Scanner stores genres as shelf names. Add a shelf such as Fantasy or History, then tag books onto it.
              </p>
            ) : (
              <ol className={s.rankList}>
                {stats.topGenres.map((row) => (
                  <li key={row.name}>
                    <span>{row.name}</span>
                    <span>{pluralize(row.count, 'book')}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
