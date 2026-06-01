import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));

import { NewBooking } from './NewBooking';
import { api } from '../api';
import { ToastProvider } from '../components/ui/Toast';

const renderNB = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <NewBooking />
      </ToastProvider>
    </QueryClientProvider>,
  );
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

  it('keeps submit disabled until valid and shows an inline error on submit attempt', async () => {
    vi.spyOn(api, 'slackUsers').mockResolvedValue({ users: [{ id: 'U1', name: 'Ann' }] });
    vi.spyOn(api, 'airports').mockResolvedValue({
      airports: [{ city: 'London', country: 'GB', iata: ['LHR'] }],
    });
    const createSpy = vi.spyOn(api, 'createBooking');
    renderNB();
    const submit = await screen.findByRole('button', { name: 'Create' });
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.closest('form') as HTMLFormElement);
    expect((await screen.findAllByText('Required')).length).toBeGreaterThan(0);
    expect(createSpy).not.toHaveBeenCalled();
  });
});
