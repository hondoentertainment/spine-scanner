import React from 'react';
import { Star } from 'lucide-react';
import { MAX_BOOK_RATING, nextBookRating, parseBookRating } from '../../packages/shared/src/rating.ts';
import styles from './StarRating.module.css';

interface StarRatingProps {
  value?: number | null;
  onChange?: (rating: number | undefined) => void;
  readOnly?: boolean;
  /** Accessible name for the control or the read-only display. */
  label?: string;
  size?: number;
}

const STARS = [1, 2, 3, 4, 5] as const;

const StarRating: React.FC<StarRatingProps> = ({
  value,
  onChange,
  readOnly = false,
  label = 'Rating',
  size = 18,
}) => {
  const rating = parseBookRating(value);

  if (readOnly) {
    if (rating == null) return null;
    return (
      <span className={styles.readOnly} aria-label={`${label}: ${rating} of ${MAX_BOOK_RATING} stars`}>
        {STARS.map((star) => (
          <Star
            key={star}
            size={size}
            aria-hidden
            className={star <= rating ? styles.starFilled : styles.starEmpty}
            fill={star <= rating ? 'currentColor' : 'none'}
          />
        ))}
      </span>
    );
  }

  return (
    <div className={styles.group} role="radiogroup" aria-label={label}>
      {STARS.map((star) => {
        const selected = rating != null && star <= rating;
        const checked = rating === star;
        return (
          <button
            key={star}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={checked ? `Clear ${star} star rating` : `Rate ${star} ${star === 1 ? 'star' : 'stars'}`}
            className={`${styles.starBtn} ${selected ? styles.starBtnFilled : ''}`}
            onClick={() => onChange?.(nextBookRating(rating, star))}
          >
            <Star
              size={size}
              aria-hidden
              className={selected ? styles.starFilled : styles.starEmpty}
              fill={selected ? 'currentColor' : 'none'}
            />
          </button>
        );
      })}
      {rating != null && (
        <button
          type="button"
          className={styles.clearBtn}
          onClick={() => onChange?.(undefined)}
        >
          Clear
        </button>
      )}
    </div>
  );
};

export default StarRating;
