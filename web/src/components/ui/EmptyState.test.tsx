import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  it('renders title and message', () => {
    render(<EmptyState title="No bookings" message="Nothing here yet." />);
    expect(screen.getByText('No bookings')).toBeInTheDocument();
    expect(screen.getByText('Nothing here yet.')).toBeInTheDocument();
  });

  it('renders an optional CTA action', () => {
    render(<EmptyState title="No bookings" action={<button>Create</button>} />);
    expect(screen.getByText('Create')).toBeInTheDocument();
  });
});
