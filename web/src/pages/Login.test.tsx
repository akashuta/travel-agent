import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const signInEmail = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('../auth', () => ({ signIn: { email: (...a: unknown[]) => signInEmail(...a) } }));

import { Login } from './Login';

describe('Login', () => {
  it('renders the branded heading and a single sign-in button', () => {
    render(<Login />);
    expect(screen.getByText('HR Travel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('shows one inline error on invalid credentials', async () => {
    signInEmail.mockResolvedValue({ error: { message: 'bad' } });
    render(<Login />);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByText('Invalid credentials')).toBeInTheDocument());
    expect(screen.getAllByText('Invalid credentials')).toHaveLength(1);
  });
});
