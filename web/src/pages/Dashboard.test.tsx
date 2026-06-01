import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));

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
    vi.spyOn(api, 'awaitingAction').mockResolvedValue({ awaitingEmployee: [], awaitingCoordinator: [] });
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <Dashboard />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('5')).toBeInTheDocument();
    expect(screen.getByText('Total')).toBeInTheDocument();
  });

  it('renders a status-distribution bar from byStatus', async () => {
    vi.spyOn(api, 'summary').mockResolvedValue({
      summary: {
        total: 4,
        planned: 2,
        awaitingEmployee: 1,
        awaitingCoordinator: 1,
        needsAttention: 0,
        purchased: 1,
        byStatus: { Purchased: 1, 'Awaiting employee': 1, Pending: 2 },
      },
    });
    vi.spyOn(api, 'awaitingAction').mockResolvedValue({ awaitingEmployee: [], awaitingCoordinator: [] });
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <Dashboard />
      </QueryClientProvider>,
    );
    expect(await screen.findByLabelText('Status distribution')).toBeInTheDocument();
  });
});
