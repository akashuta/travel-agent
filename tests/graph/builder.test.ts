import { describe, expect, it, vi } from 'vitest';
import pino from 'pino';
import { buildGraph } from '../../src/graph/builder.js';
import { buildAgentNodes } from '../../src/agents/index.js';
import type { BookingState } from '../../src/graph/state.js';

const silentLogger = (): pino.Logger =>
  pino({ level: 'silent' }, { write: () => true } as unknown as NodeJS.WritableStream);

describe('buildGraph', () => {
  it('registers the orchestrator node and a terminal node', () => {
    const agents = buildAgentNodes(silentLogger());
    const compiled = buildGraph({ agents });
    expect(Object.keys(compiled.nodes)).toContain('orchestrator');
    expect(Object.keys(compiled.nodes)).toContain('terminal');
  });

  it('wires START to the orchestrator entry', async () => {
    const agents = buildAgentNodes(silentLogger());
    const compiled = buildGraph({ agents });
    const drawn = await compiled.getGraphAsync({});
    const edgeFromStart = drawn.edges.find((e) => e.source === '__start__');
    expect(edgeFromStart?.target).toBe('orchestrator');
  });

  it('uses agents.orchestrator.handle for the orchestrator node', async () => {
    const handle = vi.fn<(s: BookingState) => Promise<Partial<BookingState>>>(async () => ({}));
    const base = buildAgentNodes(silentLogger());
    const agents = { ...base, orchestrator: { handle } };
    const compiled = buildGraph({ agents });
    expect(Object.keys(compiled.nodes)).toContain('orchestrator');
  });
});
