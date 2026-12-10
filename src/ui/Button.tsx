import type { ButtonHTMLAttributes } from 'react';

type Variant = 'primary' | 'secondary' | 'danger' | 'danger-outline';

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  /** Full width of its container. */
  block?: boolean;
}

/** Primary (green), secondary (white with a border), danger (red) or danger-outline (red text on white). No underlined text buttons. */
export function Button({ variant = 'primary', block = false, className, type, ...rest }: Props) {
  const classes = ['button'];
  if (variant !== 'primary') classes.push(variant);
  if (block) classes.push('block');
  if (className) classes.push(className);
  return <button type={type ?? 'button'} className={classes.join(' ')} {...rest} />;
}
