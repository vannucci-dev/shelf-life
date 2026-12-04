import { useRef } from 'react';

interface Props {
  onFile: (file: File) => void;
  disabled?: boolean;
  /** Label of the camera button. */
  takeLabel?: string;
  /** Label of the library button; omit to show only the camera button. */
  chooseLabel?: string;
  className?: string;
}

/**
 * Camera and photo library buttons. A file input works everywhere, including
 * the installed iOS PWA, where getUserMedia is unreliable: `capture` opens the
 * camera straight away, and without it iOS offers the library.
 */
export function PhotoButtons({
  onFile,
  disabled,
  takeLabel = 'Take photo',
  chooseLabel,
  className = 'button',
}: Props) {
  const cameraInput = useRef<HTMLInputElement>(null);
  const libraryInput = useRef<HTMLInputElement>(null);

  function picked(input: HTMLInputElement) {
    const file = input.files?.[0];
    // Reset so picking the same photo again still fires a change.
    input.value = '';
    if (file) onFile(file);
  }

  return (
    <>
      <button
        type="button"
        className={className}
        disabled={disabled}
        onClick={() => cameraInput.current?.click()}
      >
        {takeLabel}
      </button>
      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        data-testid="camera-input"
        onChange={(e) => picked(e.currentTarget)}
      />
      {chooseLabel && (
        <>
          <button
            type="button"
            className={`${className} secondary`}
            disabled={disabled}
            onClick={() => libraryInput.current?.click()}
          >
            {chooseLabel}
          </button>
          <input
            ref={libraryInput}
            type="file"
            accept="image/*,.heic,.heif"
            hidden
            data-testid="library-input"
            onChange={(e) => picked(e.currentTarget)}
          />
        </>
      )}
    </>
  );
}
