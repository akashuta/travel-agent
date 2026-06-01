import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatusBadge } from './StatusBadge';

describe('StatusBadge', () => {
  it('renders the status text', () => {
    render(<StatusBadge status="Purchased" />);
    expect(screen.getByText('Purchased')).toBeInTheDocument();
  });

  it('applies the success tone background for Purchased', () => {
    render(<StatusBadge status="Purchased" />);
    expect(screen.getByText('Purchased').closest('span')?.className).toContain('bg-success-bg');
  });

  it('applies the danger tone for Escalated', () => {
    render(<StatusBadge status="Escalated" />);
    expect(screen.getByText('Escalated').closest('span')?.className).toContain('bg-danger-bg');
  });
});
