import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export const Table = ({ children }: { children: ReactNode }) => (
  <div className="overflow-x-auto rounded-lg border border-border">
    <table className="w-full border-collapse text-sm">{children}</table>
  </div>
);

export const THead = ({ children }: { children: ReactNode }) => (
  <thead className="sticky top-0 bg-neutral-bg text-left text-text-muted">{children}</thead>
);

export const TBody = ({ children }: { children: ReactNode }) => <tbody>{children}</tbody>;

export const TR = ({ children, className }: { children: ReactNode; className?: string }) => (
  <tr className={cn('border-b border-border last:border-0 hover:bg-neutral-bg', className)}>
    {children}
  </tr>
);

export const TH = ({ children }: { children: ReactNode }) => (
  <th className="px-3 py-2 font-medium">{children}</th>
);

export const TD = ({ children, className }: { children: ReactNode; className?: string }) => (
  <td className={cn('px-3 py-2', className)}>{children}</td>
);
