import type { SelectHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

type Props = SelectHTMLAttributes<HTMLSelectElement> & { error?: boolean };

export const Select = ({ error, className, children, 'aria-invalid': invalid, ...rest }: Props) => (
  <select
    {...rest}
    aria-invalid={error || invalid || undefined}
    className={cn(
      'w-full rounded border bg-surface px-3 py-2 text-sm text-text',
      'focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-1',
      error ? 'border-danger' : 'border-border',
      className,
    )}
  >
    {children}
  </select>
);
