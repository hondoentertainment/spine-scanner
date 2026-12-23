import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import BookCover from '../BookCover';

describe('BookCover', () => {
  it('shows a cloth placeholder with the title and author when there is no cover', () => {
    render(<BookCover coverImg="" title="Kindred" author="Octavia E. Butler" alt="" />);
    const placeholder = screen.getByRole('presentation');
    expect(placeholder).toHaveAttribute('data-cloth-cover', 'true');
    const svg = decodeURIComponent(placeholder.getAttribute('src') ?? '');
    expect(svg).toContain('Kindred');
    expect(svg).toContain('Octavia');
  });

  it('shows the real cover image when one is present', () => {
    render(<BookCover coverImg="https://covers.example/kindred.jpg" title="Kindred" author="Octavia E. Butler" alt="Kindred" />);
    expect(screen.getByRole('img', { name: 'Kindred' })).toHaveAttribute('src', 'https://covers.example/kindred.jpg');
  });

  it('falls back to cloth if the cover image fails to load', () => {
    render(<BookCover coverImg="https://covers.example/missing.jpg" title="Kindred" author="Octavia E. Butler" alt="Kindred" />);
    fireEvent.error(screen.getByRole('img', { name: 'Kindred' }));
    const placeholder = screen.getByRole('img', { name: 'Kindred' });
    expect(placeholder).toHaveAttribute('data-cloth-cover', 'true');
    expect(decodeURIComponent(placeholder.getAttribute('src') ?? '')).toContain('Kindred');
  });
});
