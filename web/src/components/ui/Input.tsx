import type { InputHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

type Props = InputHTMLAttributes<HTMLInputElement> & { error?: boolean };

export const Input = ({ error, className, 'aria-invalid': invalid, ...rest }: Props) => (
  <input
    {...rest}
    aria-invalid={error || invalid || undefined}
    className={cn(
      'w-full rounded border bg-surface px-3 py-2 text-sm text-text',
      'focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-1',
      error ? 'border-danger' : 'border-border',
      className,
    )}
  />
);
