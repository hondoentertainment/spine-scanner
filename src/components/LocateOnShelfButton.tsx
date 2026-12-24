import { MapPin } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { BookEntry } from '../types.ts';
import { locateOnShelfPath } from '../utils/locateOnShelf.ts';
import { hasPhysicalLocation } from '../utils/physicalLocation.ts';
import s from './LocateOnShelfButton.module.css';

interface LocateOnShelfButtonProps {
  book: BookEntry;
  onBeforeNavigate?: () => void;
  className?: string;
}

export default function LocateOnShelfButton({
  book,
  onBeforeNavigate,
  className,
}: LocateOnShelfButtonProps) {
  const navigate = useNavigate();
  if (!hasPhysicalLocation(book)) return null;

  return (
    <button
      type="button"
      className={`${s.chip} ${className ?? ''}`.trim()}
      aria-label={`Locate on shelf: ${book.title}`}
      onClick={(event) => {
        event.stopPropagation();
        onBeforeNavigate?.();
        navigate(locateOnShelfPath(book.id));
      }}
    >
      <MapPin size={13} aria-hidden />
      Locate on shelf
    </button>
  );
}
