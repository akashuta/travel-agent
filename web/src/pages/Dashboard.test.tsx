import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Dashboard } from './Dashboard';
import { api } from '../api';

describe('Dashboard', () => {
  it('renders metric cards from the summary', async () => {
    vi.spyOn(api, 'summary').mockResolvedValue({
      summary: {
        total: 5,
        planned: 3,
        awaitingEmployee: 2,
        awaitingCoordinator: 1,
        needsAttention: 0,
        purchased: 2,
        byStatus: {},
      },
    });
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <Dashboard />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('5')).toBeInTheDocument();
    expect(screen.getByText('Total')).toBeInTheDocument();
  });
});
