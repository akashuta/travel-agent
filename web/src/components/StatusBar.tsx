import { statusTone } from '../lib/status';
import type { Tone } from '../lib/status';
import { cn } from '../lib/cn';

const FILLS: Record<Tone, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  neutral: 'bg-neutral',
};

export const StatusBar = ({ byStatus }: { byStatus: Record<string, number> }) => {
  const entries = Object.entries(byStatus).filter(([, n]) => n > 0);
  const total = entries.reduce((a, [, n]) => a + n, 0);
  if (total === 0) return <p className="text-sm text-text-muted">No bookings yet</p>;
  return (
    <div>
      <div
        aria-label="Status distribution"
        className="flex h-3 w-full overflow-hidden rounded-full bg-neutral-bg"
      >
        {entries.map(([status, n]) => (
          <div
            key={status}
            title={`${status}: ${n}`}
            style={{ width: `${(n / total) * 100}%` }}
            className={cn(FILLS[statusTone(status)])}
          />
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
        {entries.map(([status, n]) => (
          <li key={status} className="flex items-center gap-1.5">
            <span className={cn('h-2 w-2 rounded-full', FILLS[statusTone(status)])} />
            {status} ({n})
          </li>
        ))}
      </ul>
    </div>
  );
};
