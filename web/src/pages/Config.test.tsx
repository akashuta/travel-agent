import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Config } from './Config';
import { api } from '../api';
import { ToastProvider } from '../components/ui/Toast';

const renderConfig = () => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <Config />
      </ToastProvider>
    </QueryClientProvider>,
  );
};

describe('Config', () => {
  it('shows the loaded coordinator prompt', async () => {
    vi.spyOn(api, 'getCoordinatorPrompt').mockResolvedValue({ prompt: 'No red-eyes.' });
    renderConfig();
    expect(await screen.findByDisplayValue('No red-eyes.')).toBeInTheDocument();
  });

  it('saves the edited prompt via the API', async () => {
    vi.spyOn(api, 'getCoordinatorPrompt').mockResolvedValue({ prompt: 'old' });
    const setSpy = vi.spyOn(api, 'setCoordinatorPrompt').mockResolvedValue({ prompt: 'new' });
    renderConfig();
    const box = await screen.findByDisplayValue('old');
    fireEvent.change(box, { target: { value: 'new' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(setSpy).toHaveBeenCalledWith('new'));
  });

  it('shows a success toast after saving', async () => {
    vi.spyOn(api, 'getCoordinatorPrompt').mockResolvedValue({ prompt: 'old' });
    vi.spyOn(api, 'setCoordinatorPrompt').mockResolvedValue({ prompt: 'old' });
    renderConfig();
    await screen.findByDisplayValue('old');
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('shows an error and no editor when the prompt fails to load', async () => {
    vi.spyOn(api, 'getCoordinatorPrompt').mockRejectedValue(new Error('nope'));
    renderConfig();
    expect(await screen.findByText(/could not load/i)).toBeInTheDocument();
    expect(screen.queryByText('Save')).not.toBeInTheDocument();
  });
});
