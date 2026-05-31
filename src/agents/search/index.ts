import type { BookingState } from '../../graph/state.js';
import {
  type SearchDeps,
  requireBooking,
} from './shared.js';
import { runSearchCore, safeRecommendation } from './core.js';
import { buildRefresh, type RefreshResult, type SelectedRef } from './refresh.js';

export type {
  SearchDeps,
  SearchQueries,
  SearchTransition,
  SearchResolver,
} from './shared.js';
export type { RefreshResult, SelectedRef } from './refresh.js';
export { runSearchCore } from './core.js';
export type { SearchCoreResult } from './core.js';

export const NODE = Object.freeze({
  toCompliance: 'compliance.check',
  escalated: 'escalation.toCoordinator',
});

export type SearchAgent = Readonly<{
  search: (state: BookingState) => Promise<Partial<BookingState>>;
  refresh: (state: BookingState, selected: SelectedRef) => Promise<RefreshResult>;
}>;

const buildSearch =
  (deps: SearchDeps) =>
  async (state: BookingState): Promise<Partial<BookingState>> => {
    const booking = requireBooking(state);
    const core = await runSearchCore(deps, booking, 'initial');
    if (core.kind === 'unresolved') {
      await deps.stateMachine.transition(
        booking.bookingId,
        booking.status,
        'Escalated',
        `airport resolution failed: ${core.city}`,
      );
      return { currentAgent: NODE.escalated };
    }
    if (core.kind === 'duffel-error') {
      await deps.stateMachine.transition(
        booking.bookingId,
        booking.status,
        'Escalated',
        `duffel error: ${core.code}`,
      );
      return { currentAgent: NODE.escalated };
    }
    if (core.kind === 'empty') {
      await deps.stateMachine.transition(
        booking.bookingId,
        booking.status,
        'Escalated',
        `no flights: ${core.paramsSummary}`,
      );
      return { currentAgent: NODE.escalated };
    }
    const recommendation = await safeRecommendation(deps, core.summaries);
    return {
      flightOptions: core.options,
      recommendation,
      currentAgent: NODE.toCompliance,
    };
  };

export const buildSearchAgent = (deps: SearchDeps): SearchAgent =>
  Object.freeze({
    search: buildSearch(deps),
    refresh: buildRefresh(deps),
  });
