import { useEffect, useId, useRef, type ReactNode } from 'react';
import { CloseIcon } from './icons';

interface Props {
  title: string;
  role?: 'dialog' | 'alertdialog';
  onClose: () => void;
  children: ReactNode;
  /** Hide the h2, for sheets whose content carries its own heading. It still names the dialog. */
  hideTitle?: boolean;
  /** Extra class on the panel, e.g. a taller sheet. */
  className?: string;
  /** Shows the round X next to the title. */
  closeButton?: boolean;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * A bottom sheet (design §11.2): rounded top, drag handle, focus kept inside,
 * closed by the backdrop or Escape. Focus goes back where it was on close.
 * On wide screens it becomes a centred panel.
 */
export function BottomSheet({
  title,
  role = 'dialog',
  onClose,
  children,
  hideTitle = false,
  className,
  closeButton = false,
}: Props) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = panel.current;
    // Focus the first field or button, unless something inside already took focus (autoFocus).
    if (el && !el.contains(document.activeElement)) {
      (el.querySelector<HTMLElement>(FOCUSABLE) ?? el).focus();
    }
    function onKey(e: KeyboardEvent) {
      // With sheets stacked (the "finished?" sheet over an item), only the top one listens.
      const sheets = document.querySelectorAll('.sheet');
      if (el && sheets[sheets.length - 1] !== el) return;
      if (e.key === 'Escape') {
        closeRef.current();
        return;
      }
      if (e.key !== 'Tab' || !el) return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (before && document.contains(before)) before.focus();
    };
  }, []);

  return (
    <div className="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panel}
        className={className ? `sheet ${className}` : 'sheet'}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="sheet-handle" aria-hidden="true" />
        <div className="sheet-head">
          <h2 id={titleId} className={hideTitle ? 'visually-hidden' : undefined}>
            {title}
          </h2>
          {closeButton && (
            <button type="button" className="round-button" aria-label="Close" onClick={onClose}>
              <CloseIcon />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
