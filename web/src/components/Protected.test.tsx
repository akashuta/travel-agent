import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const useSession = vi.fn();
vi.mock('@tanstack/react-router', () => ({ Navigate: () => <div>redirect</div> }));
vi.mock('../auth', () => ({ useSession: () => useSession() }));

import { Protected } from './Protected';

describe('Protected', () => {
  it('shows a spinner while the session is pending', () => {
    useSession.mockReturnValue({ data: null, isPending: true });
    render(
      <Protected>
        <div>secret</div>
      </Protected>,
    );
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByText('secret')).toBeNull();
  });

  it('renders children when authenticated', () => {
    useSession.mockReturnValue({ data: { user: {} }, isPending: false });
    render(
      <Protected>
        <div>secret</div>
      </Protected>,
    );
    expect(screen.getByText('secret')).toBeInTheDocument();
  });
});
