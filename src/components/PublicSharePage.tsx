import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { upsertMetaTag } from '../app/documentHead.ts';
import { getBookCoverSrc, hasRealCover } from '../utils/bookPresentation.ts';
import {
  buildSharePreview,
  defaultShareImage,
  sharePageUrl,
  type PublicShareResult,
} from '../sharing/publicShare.ts';
import { fetchPublicShare } from '../sharing/shareClient.ts';
import s from './share.module.css';

export default function PublicSharePage() {
  const { slug = '' } = useParams();
  const [result, setResult] = useState<PublicShareResult | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setResult(null);
    setFailed(false);
    void fetchPublicShare(slug).then((next) => {
      if (!cancelled) setResult(next);
    }).catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  useEffect(() => {
    const pageUrl = sharePageUrl(slug);
    const preview = buildSharePreview(
      result ?? { found: false },
      pageUrl,
      defaultShareImage(),
    );
    document.title = preview.title;
    upsertMetaTag('property', 'og:title', preview.title);
    upsertMetaTag('property', 'og:description', preview.description);
    upsertMetaTag('property', 'og:url', preview.url);
    upsertMetaTag('property', 'og:image', preview.image);
    upsertMetaTag('property', 'og:site_name', 'Spine Scanner');
    upsertMetaTag('name', 'twitter:card', 'summary_large_image');
    upsertMetaTag('name', 'twitter:title', preview.title);
    upsertMetaTag('name', 'twitter:description', preview.description);
    upsertMetaTag('name', 'twitter:image', preview.image);
    upsertMetaTag('name', 'description', preview.description);
    upsertMetaTag('name', 'robots', 'noindex');
    return () => {
      upsertMetaTag('name', 'robots', 'index,follow');
    };
  }, [result, slug]);

  const heading = failed
    ? 'Could not load this link'
    : result?.found
      ? result.title
      : result
        ? 'This link is no longer available'
        : 'Loading shared books';
  const intro = result?.found
    ? 'Covers, titles, and authors. Notes, loans, and the rest of the library stay private.'
    : failed
      ? 'Check the address and try again.'
      : result
        ? 'The owner turned this link off, or it never existed.'
        : 'Loading the shared list.';

  return (
    <article className={s.publicPage} data-testid="public-share">
      <header className={`glass ${s.hero}`}>
        <h1 className={s.title}>{heading}</h1>
        <p className={s.lede}>{intro}</p>
      </header>
      {result?.found && result.books.length === 0 && (
        <p className={`glass ${s.panel} ${s.empty}`}>Nothing is on this list yet.</p>
      )}
      {result?.found && result.books.length > 0 && (
        <ul className={s.list} aria-label="Shared books">
          {result.books.map((book) => (
            <li key={`${book.title}-${book.author}`} className={`glass ${s.card}`}>
              {hasRealCover(book.coverImg) ? (
                <img src={getBookCoverSrc(book.coverImg)} alt="" className={s.cover} />
              ) : (
                <span className={s.placeholder} aria-hidden />
              )}
              <div className={s.body}>
                <h2 className={s.bookTitle}>{book.title}</h2>
                <p className={s.author}>{book.author}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      <Link className={`${s.primary} ${s.cta}`} to="/home">Try Spine Scanner</Link>
    </article>
  );
}
