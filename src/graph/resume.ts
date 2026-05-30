import type { SqliteDatabase } from '../db/connection.js';
import { getBookingById } from '../db/queries.js';
import { initialBookingState } from './state.js';
import type { buildGraph } from './builder.js';

export type CompiledGraph = ReturnType<typeof buildGraph>;

export type ResumeDeps = Readonly<{
  db: SqliteDatabase;
  graph: CompiledGraph;
}>;

export type ResumeBooking = (bookingId: string) => Promise<void>;

export const buildResumeBooking =
  (deps: ResumeDeps): ResumeBooking =>
  async (bookingId: string): Promise<void> => {
    const booking = getBookingById(deps.db, bookingId);
    if (!booking) return;
    await deps.graph.invoke(initialBookingState(booking));
  };
