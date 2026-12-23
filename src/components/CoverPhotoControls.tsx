import { useRef, useState } from 'react';
import { Camera, ImagePlus } from 'lucide-react';
import { CoverPhotoError, coverPhotoFromFile, isOwnCoverPhoto } from '../utils/coverPhoto.ts';
import s from './BookDetail.module.css';

interface CoverPhotoControlsProps {
  coverImg?: string;
  disabled?: boolean;
  onCoverPhoto: (coverImg: string) => void;
  onClearOwnPhoto?: () => void;
  onError: (message: string) => void;
}

export default function CoverPhotoControls({
  coverImg,
  disabled = false,
  onCoverPhoto,
  onClearOwnPhoto,
  onError,
}: CoverPhotoControlsProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const handleFile = async (file: File | undefined) => {
    if (!file || busy || disabled) return;
    setBusy(true);
    try {
      const nextCover = await coverPhotoFromFile(file);
      onCoverPhoto(nextCover);
    } catch (error) {
      onError(error instanceof CoverPhotoError ? error.message : 'Could not use that photo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={s.coverPhotoControls}>
      <p className={s.coverPhotoHint}>Use a photo of your own copy as the cover.</p>
      <div className={s.coverPhotoActions}>
        <button
          type="button"
          className={s.quickBtn}
          disabled={busy || disabled}
          onClick={() => cameraInputRef.current?.click()}
        >
          <Camera size={14} aria-hidden />
          {busy ? 'Saving photo…' : 'Photograph cover'}
        </button>
        <button
          type="button"
          className={s.quickBtn}
          disabled={busy || disabled}
          onClick={() => uploadInputRef.current?.click()}
        >
          <ImagePlus size={14} aria-hidden />
          Upload photo
        </button>
        {isOwnCoverPhoto(coverImg) && onClearOwnPhoto && (
          <button
            type="button"
            className={s.quickBtn}
            disabled={busy || disabled}
            onClick={onClearOwnPhoto}
          >
            Remove photo
          </button>
        )}
      </div>
      <input
        ref={cameraInputRef}
        className={s.hiddenFile}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="Photograph this book's cover"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          void handleFile(file);
        }}
      />
      <input
        ref={uploadInputRef}
        className={s.hiddenFile}
        type="file"
        accept="image/*"
        aria-label="Upload a photo of this book's cover"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          void handleFile(file);
        }}
      />
    </div>
  );
}
