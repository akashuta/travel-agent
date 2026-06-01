import { Link } from '@tanstack/react-router';
import { ChevronRight } from 'lucide-react';
import { Fragment } from 'react';

type Crumb = { label: string; to?: '/bookings' };

export const Breadcrumbs = ({ items }: { items: readonly Crumb[] }) => (
  <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-sm text-text-muted">
    {items.map((c, i) => (
      <Fragment key={c.label}>
        {i > 0 && <ChevronRight className="h-3.5 w-3.5" />}
        {c.to ? (
          <Link to={c.to} className="hover:text-text">
            {c.label}
          </Link>
        ) : (
          <span className="text-text">{c.label}</span>
        )}
      </Fragment>
    ))}
  </nav>
);
