import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn';

type Props = { size?: number; className?: string; label?: string };

export const Spinner = ({ size = 16, className, label = 'Loading' }: Props) => (
  <Loader2
    role="status"
    aria-label={label}
    width={size}
    height={size}
    className={cn('animate-spin', className)}
  />
);
