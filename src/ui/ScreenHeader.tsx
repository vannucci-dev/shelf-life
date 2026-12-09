import type { ReactNode } from 'react';
import { formatLongDate, toLocalIsoDate } from '../domain';
import { CloseIcon } from './icons';

interface Props {
  title: string;
  /** Id for the h1, so the screen's `<main>` can be labelled by it. */
  id?: string;
  /** The date caption over the heading. Check your items has none. */
  caption?: boolean;
  /** Shows the round X on the right. */
  onClose?: () => void;
  closeLabel?: string;
  /** Extra round buttons or chips, left of Close. */
  actions?: ReactNode;
}

/**
 * The header every screen shares (design §11.2): a 13 px date caption,
 * "Tuesday, 8 December", over the 28 px brown heading, with Close on the right.
 * There are no back chevrons.
 */
export function ScreenHeader({
  title,
  id,
  caption = true,
  onClose,
  closeLabel = 'Close',
  actions,
}: Props) {
  return (
    <header className="screen-header">
      <div className="screen-header-text">
        {caption && <span className="screen-caption">{formatLongDate(toLocalIsoDate())}</span>}
        <h1 id={id}>{title}</h1>
      </div>
      {actions}
      {onClose && (
        <button type="button" className="round-button" aria-label={closeLabel} onClick={onClose}>
          <CloseIcon />
        </button>
      )}
    </header>
  );
}
