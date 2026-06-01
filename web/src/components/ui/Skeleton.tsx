import { cn } from '../../lib/cn';

export const Skeleton = ({ className }: { className?: string }) => (
  <div className={cn('animate-pulse rounded bg-neutral-bg', className)} />
);

export const SkeletonRow = ({ cols = 4 }: { cols?: number }) => (
  <div className="flex gap-3 py-2">
    {Array.from({ length: cols }, (_, i) => (
      <Skeleton key={i} className="h-4 flex-1" />
    ))}
  </div>
);
