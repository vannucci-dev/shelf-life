import type { ReactNode } from 'react';

/** Amber (expiring soon, past best before) or red (expired) pill. */
export function StatusChip({ tone, children }: { tone: 'soon' | 'expired'; children: ReactNode }) {
  return <span className={`status-chip chip-${tone}`}>{children}</span>;
}
