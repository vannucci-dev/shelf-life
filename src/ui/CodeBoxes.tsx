import { useState } from 'react';

interface Props {
  id: string;
  value: string;
  onChange(value: string): void;
  /** Number of boxes. */
  length?: number;
  /** Digits only (the sign-in code) or letters and digits (invite codes). */
  kind: 'digits' | 'code';
  invalid?: boolean;
  describedBy?: string;
  autoFocus?: boolean;
}

/**
 * A short code shown as one box per character (SignInCode and JoinCode
 * boards). It is one real text field laid over the boxes, so typing, pasting
 * and the keyboard's one-time-code suggestion all work; the boxes only show it.
 * Label it with a `<label htmlFor={id}>`.
 */
export function CodeBoxes({
  id,
  value,
  onChange,
  length = 6,
  kind,
  invalid = false,
  describedBy,
  autoFocus,
}: Props) {
  const [focused, setFocused] = useState(false);
  const clean = (text: string) =>
    (kind === 'digits'
      ? text.replace(/\D/g, '')
      : text.replace(/[^a-z0-9]/gi, '').toUpperCase()
    ).slice(0, length);
  const active = Math.min(value.length, length - 1);

  return (
    <div className="code-boxes">
      <input
        id={id}
        className="code-input"
        type="text"
        inputMode={kind === 'digits' ? 'numeric' : 'text'}
        autoComplete={kind === 'digits' ? 'one-time-code' : 'off'}
        autoCapitalize={kind === 'code' ? 'characters' : 'off'}
        autoCorrect="off"
        spellCheck={false}
        maxLength={length + 4}
        value={value}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        autoFocus={autoFocus}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => onChange(clean(e.target.value))}
      />
      <div className="code-grid" aria-hidden="true">
        {Array.from({ length }, (_, i) => (
          <span
            key={i}
            className={[
              'code-box',
              invalid ? 'invalid' : '',
              !invalid && focused && i === active ? 'active' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {value[i] ?? ''}
          </span>
        ))}
      </div>
    </div>
  );
}
