import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

import { NewBooking } from './NewBooking';

describe('NewBooking', () => {
  it('uses a native date input for the departure date', () => {
    const { container } = render(<NewBooking />);
    expect(container.querySelector('input[type="date"]')).not.toBeNull();
  });

  it('shows an example placeholder for the Slack id field', () => {
    render(<NewBooking />);
    expect(screen.getByPlaceholderText(/U0A6Q4WSNLW/)).toBeInTheDocument();
  });
});
