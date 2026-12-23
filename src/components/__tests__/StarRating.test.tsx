import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import StarRating from '../StarRating';

describe('StarRating', () => {
  it('rates a book and clears when the same star is tapped again', () => {
    const onChange = vi.fn();
    const { rerender } = render(<StarRating value={undefined} onChange={onChange} label="Rating for 1984" />);

    fireEvent.click(screen.getByRole('radio', { name: 'Rate 4 stars' }));
    expect(onChange).toHaveBeenCalledWith(4);

    rerender(<StarRating value={4} onChange={onChange} label="Rating for 1984" />);
    expect(screen.getByRole('radio', { name: 'Clear 4 star rating' })).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByRole('radio', { name: 'Clear 4 star rating' }));
    expect(onChange).toHaveBeenCalledWith(undefined);
  });

  it('shows a read-only rating and hides when unrated', () => {
    const { rerender } = render(<StarRating value={3} readOnly label="Rating for 1984" />);
    expect(screen.getByLabelText('Rating for 1984: 3 of 5 stars')).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();

    rerender(<StarRating value={undefined} readOnly label="Rating for 1984" />);
    expect(screen.queryByLabelText(/Rating for 1984/)).toBeNull();
  });
});
