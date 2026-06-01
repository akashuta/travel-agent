import { statusTone } from '../../lib/status';
import type { Tone } from '../../lib/status';
import { cn } from '../../lib/cn';

const TONES: Record<Tone, string> = {
  success: 'bg-success-bg text-success',
  warning: 'bg-warning-bg text-warning',
  danger: 'bg-danger-bg text-danger',
  info: 'bg-info-bg text-info',
  neutral: 'bg-neutral-bg text-neutral',
};

const DOTS: Record<Tone, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  neutral: 'bg-neutral',
};

export const StatusBadge = ({ status }: { status: string }) => {
  const tone = statusTone(status);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium',
        TONES[tone],
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', DOTS[tone])} />
      {status}
    </span>
  );
};
