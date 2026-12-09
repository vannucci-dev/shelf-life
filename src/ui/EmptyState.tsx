import type { ReactNode } from 'react';

interface Props {
  title?: string;
  children?: ReactNode;
  /** A button or link under the text. */
  action?: ReactNode;
}

/** A centred message for a list with nothing in it. */
export function EmptyState({ title, children, action }: Props) {
  return (
    <div className="empty-state">
      {title && <h2 className="empty-title">{title}</h2>}
      {children}
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}
