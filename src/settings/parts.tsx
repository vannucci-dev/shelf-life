import { useId, type ReactNode } from 'react';
import { ChevronRightIcon } from '../ui';

/** A grouped list (Settings board): a small uppercase heading over a white card of rows. */
export function Group({
  title,
  children,
  label,
}: {
  title: string;
  children: ReactNode;
  /** A fuller name for the group, when the heading is short. */
  label?: string;
}) {
  const id = useId();
  return (
    <section className="group" aria-labelledby={label ? undefined : id} aria-label={label}>
      <h2 id={id} className="group-title">
        {title}
      </h2>
      <div className="group-card">{children}</div>
    </section>
  );
}

/** A row that opens something: label on the left, its value and a chevron on the right. */
export function ListRow({
  label,
  value,
  onPress,
}: {
  label: string;
  value?: ReactNode;
  onPress: () => void;
}) {
  return (
    <button type="button" className="list-row" onClick={onPress}>
      <span className="list-row-label">{label}</span>
      <span className="list-row-value">
        {value}
        <ChevronRightIcon size={16} />
      </span>
    </button>
  );
}

/** A row with a switch on the right (NotificationsBlocked board). */
export function SwitchRow({
  label,
  sub,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  sub?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange(on: boolean): void;
}) {
  const id = useId();
  return (
    <div className="list-row static">
      <span className="list-row-text">
        <span className="list-row-label" id={id}>
          {label}
        </span>
        {sub && <span className="list-row-sub">{sub}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={id}
        className="switch"
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="switch-knob" />
      </button>
    </div>
  );
}

/** The round initial on member rows. */
export function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  return (
    <span className={large ? 'avatar large' : 'avatar'} aria-hidden="true">
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}

/** A person: initial, name and a 13 px line under it, with an optional action. */
export function PersonRow({
  name,
  line,
  trailing,
  large,
}: {
  name: string;
  line: string;
  trailing?: ReactNode;
  large?: boolean;
}) {
  return (
    <div className="person-row">
      <Avatar name={name} large={large} />
      <span className="list-row-text">
        <span className="person-name">{name}</span>
        <span className="list-row-sub">{line}</span>
      </span>
      {trailing}
    </div>
  );
}

/** The dashed-circle "+ Invite someone" row. */
export function AddRow({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <button type="button" className="add-row" onClick={onPress}>
      <span className="add-row-icon" aria-hidden="true">
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.6"
          strokeLinecap="round"
        >
          <path d="M12 5v14" />
          <path d="M5 12h14" />
        </svg>
      </span>
      {label}
    </button>
  );
}

/** A white card with a tinted icon, a bold line and an explanation (NotificationsBlocked board). */
export function NoticeCard({
  icon,
  tone = 'brand',
  title,
  children,
  action,
}: {
  icon: ReactNode;
  tone?: 'brand' | 'danger';
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="notice-card">
      <div className="notice-card-body">
        <span className={`notice-card-icon ${tone}`} aria-hidden="true">
          {icon}
        </span>
        <span className="notice-card-text">
          <strong>{title}</strong>
          <span>{children}</span>
        </span>
      </div>
      {action}
    </div>
  );
}

/** The 13 px grey note under a card. */
export function Footnote({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <p className="footnote" id={id}>
      {children}
    </p>
  );
}
