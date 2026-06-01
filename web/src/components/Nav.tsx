import { useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Plane, LogOut, Menu } from 'lucide-react';
import { signOut } from '../auth';
import { Button } from './ui/Button';

const linkClass =
  'rounded px-3 py-1.5 text-sm font-medium text-text-muted hover:bg-neutral-bg hover:text-text';
const activeClass = 'bg-info-bg text-info';

const Links = () => (
  <>
    <Link to="/" className={linkClass} activeProps={{ className: `${linkClass} ${activeClass}` }} activeOptions={{ exact: true }}>
      Dashboard
    </Link>
    <Link to="/bookings" className={linkClass} activeProps={{ className: `${linkClass} ${activeClass}` }}>
      Bookings
    </Link>
    <Link to="/new" className={linkClass} activeProps={{ className: `${linkClass} ${activeClass}` }}>
      New
    </Link>
    <Link to="/config" className={linkClass} activeProps={{ className: `${linkClass} ${activeClass}` }}>
      Config
    </Link>
  </>
);

export const Nav = () => {
  const [open, setOpen] = useState(false);
  return (
    <nav className="border-b border-border bg-surface">
      <div className="flex items-center gap-2 px-4 py-2">
        <span className="mr-2 flex items-center gap-2 font-semibold text-text">
          <Plane className="h-5 w-5 text-primary" />
          HR Travel
        </span>
        <div className="hidden items-center gap-2 sm:flex">
          <Links />
        </div>
        <button
          type="button"
          aria-label="Toggle navigation"
          className="ml-auto rounded p-1.5 text-text-muted hover:bg-neutral-bg sm:hidden"
          onClick={() => setOpen((o) => !o)}
        >
          <Menu className="h-5 w-5" />
        </button>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto hidden sm:inline-flex"
          icon={<LogOut className="h-4 w-4" />}
          onClick={() => void signOut()}
        >
          Log out
        </Button>
      </div>
      {open && (
        <div data-testid="mobile-menu" className="flex flex-col gap-1 border-t border-border px-4 py-2 sm:hidden">
          <Links />
          <Button variant="ghost" size="sm" className="justify-start" icon={<LogOut className="h-4 w-4" />} onClick={() => void signOut()}>
            Log out
          </Button>
        </div>
      )}
    </nav>
  );
};
