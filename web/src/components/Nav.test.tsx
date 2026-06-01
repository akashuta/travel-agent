import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock('../auth', () => ({ signOut: vi.fn() }));

import { Nav } from './Nav';

describe('Nav', () => {
  it('renders the brand and a logout control', () => {
    render(<Nav />);
    expect(screen.getByText('HR Travel')).toBeInTheDocument();
    expect(screen.getByText('Log out')).toBeInTheDocument();
  });

  it('toggles the mobile menu when the hamburger is clicked', () => {
    render(<Nav />);
    const toggle = screen.getByLabelText('Toggle navigation');
    expect(screen.queryByTestId('mobile-menu')).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByTestId('mobile-menu')).toBeInTheDocument();
  });
});
