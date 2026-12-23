import { useState } from 'react';
import { getBookCoverSrc, hasRealCover } from '../utils/bookPresentation.ts';

export interface BookCoverProps {
  coverImg?: string;
  title?: string;
  author?: string;
  alt?: string;
  className?: string;
  loading?: 'lazy' | 'eager';
  decoding?: 'async' | 'auto' | 'sync';
  fetchPriority?: 'high' | 'low' | 'auto';
}

/** Real cover art when the book has it; otherwise a cloth board with title and author. */
export default function BookCover({
  coverImg,
  title,
  author,
  alt = '',
  className,
  loading,
  decoding,
  fetchPriority,
}: BookCoverProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const realCover = hasRealCover(coverImg) ? coverImg!.trim() : '';
  const showPhoto = Boolean(realCover) && failedSrc !== realCover;
  const src = showPhoto ? realCover : getBookCoverSrc('', title, author);

  return (
    <img
      src={src}
      alt={alt}
      className={className}
      loading={loading}
      decoding={decoding}
      fetchPriority={fetchPriority}
      data-cloth-cover={showPhoto ? undefined : 'true'}
      onError={() => {
        if (showPhoto) setFailedSrc(realCover);
      }}
    />
  );
}
