import type { ReactNode } from 'react';

type Variant = 'plain' | 'hero' | 'expired';

interface CardProps {
  variant?: Variant;
  /** Card title (20 px, 800). */
  title?: string;
  /** Small text on the right of the title, e.g. "3 items". */
  aside?: ReactNode;
  /** Id for the title, so a list or section can be labelled by it. */
  titleId?: string;
  children: ReactNode;
  className?: string;
}

/**
 * A rounded section card (design §11.2): white, the green hero, or the red
 * Expired card. Rows go inside with `Row`.
 */
export function Card({ variant = 'plain', title, aside, titleId, children, className }: CardProps) {
  return (
    <section
      className={`card card-${variant}${className ? ` ${className}` : ''}`}
      aria-labelledby={title ? titleId : undefined}
    >
      {title && (
        <div className="card-head">
          <h2 id={titleId}>{title}</h2>
          {aside && <span className="card-aside">{aside}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

interface RowProps {
  /** Left slot, usually a DaysTile. */
  leading?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  /** Right slot, e.g. a stepper or a Remove button. */
  trailing?: ReactNode;
  /** Makes the text part a button. */
  onPress?: () => void;
}

/** One row: optional tile, a bold title over a 13 px line, and an optional action on the right. */
export function Row({ leading, title, meta, trailing, onPress }: RowProps) {
  const body = (
    <>
      {leading}
      <span className="row-text">
        <span className="row-title">{title}</span>
        {meta && <span className="row-meta">{meta}</span>}
      </span>
    </>
  );
  return (
    <div className="row">
      {onPress ? (
        <button type="button" className="row-main" onClick={onPress}>
          {body}
        </button>
      ) : (
        <div className="row-main">{body}</div>
      )}
      {trailing}
    </div>
  );
}
