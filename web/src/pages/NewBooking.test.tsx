import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

import { NewBooking } from './NewBooking';
import { api } from '../api';

const renderNB = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><NewBooking /></QueryClientProvider>);
};

describe('NewBooking', () => {
  it('uses a native date input for the departure date', async () => {
    vi.spyOn(api, 'slackUsers').mockResolvedValue({ users: [] });
    vi.spyOn(api, 'airports').mockResolvedValue({ airports: [] });
    const { container } = renderNB();
    expect(container.querySelector('input[type="date"]')).not.toBeNull();
  });

  it('lets you pick an employee by name', async () => {
    vi.spyOn(api, 'slackUsers').mockResolvedValue({ users: [{ id: 'U9', name: 'Dana' }] });
    vi.spyOn(api, 'airports').mockResolvedValue({ airports: [] });
    renderNB();
    const input = await screen.findByPlaceholderText('Type a name…');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Dan' } });
    fireEvent.mouseDown(await screen.findByText('Dana'));
    expect((input as HTMLInputElement).value).toBe('Dana');
  });

  it('disables the employee field when Slack is unavailable', async () => {
    vi.spyOn(api, 'slackUsers').mockRejectedValue(new Error('503'));
    vi.spyOn(api, 'airports').mockResolvedValue({ airports: [] });
    renderNB();
    expect(await screen.findByPlaceholderText('Slack not connected')).toBeDisabled();
  });
});
