import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

type Props = {
  children: ReactNode;
  header?: ReactNode;
  footer?: ReactNode;
  className?: string;
};

export const Card = ({ children, header, footer, className }: Props) => (
  <section className={cn('rounded-lg border border-border bg-surface shadow-sm', className)}>
    {header && <header className="border-b border-border px-4 py-3 font-medium">{header}</header>}
    <div className="px-4 py-4">{children}</div>
    {footer && <footer className="border-t border-border px-4 py-3">{footer}</footer>}
  </section>
);
