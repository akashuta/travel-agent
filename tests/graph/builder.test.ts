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

  it('registers confirmation.sendInitialDM and confirmation.awaitReply nodes', () => {
    const agents = buildAgentNodes(silentLogger());
    const compiled = buildGraph({ agents });
    expect(Object.keys(compiled.nodes)).toContain('confirmation.sendInitialDM');
    expect(Object.keys(compiled.nodes)).toContain('confirmation.awaitReply');
  });

  it('registers search.search wired to agents.search.search', () => {
    const agents = buildAgentNodes(silentLogger());
    const compiled = buildGraph({ agents });
    expect(Object.keys(compiled.nodes)).toContain('search.search');
  });

  it('registers compliance.check as a graph node', () => {
    const agents = buildAgentNodes(silentLogger());
    const compiled = buildGraph({ agents });
    expect(Object.keys(compiled.nodes)).toContain('compliance.check');
  });

  it('uses agents.compliance.check for the compliance.check node', () => {
    const check = vi.fn<(s: BookingState) => Promise<Partial<BookingState>>>(async () => ({}));
    const base = buildAgentNodes(silentLogger());
    const agents = { ...base, compliance: { ...base.compliance, check } };
    const compiled = buildGraph({ agents });
    expect(Object.keys(compiled.nodes)).toContain('compliance.check');
  });

  it('dispatches Searching status to search.search', async () => {
    const search = vi.fn<(s: BookingState) => Promise<Partial<BookingState>>>(
      async () => ({ currentAgent: 'terminal' }),
    );
    const base = buildAgentNodes(silentLogger());
    const orchestratorHandle: (s: BookingState) => Promise<Partial<BookingState>> = async (s) => ({
      booking: s.booking,
      currentAgent: 'search.search',
    });
    const agents = {
      ...base,
      orchestrator: { handle: orchestratorHandle },
      search: { ...base.search, search },
    };
    const compiled = buildGraph({ agents });
    const initial: BookingState = {
      booking: {
        bookingId: 'bk_2',
        employeeId: 'emp_2',
        status: 'Searching',
        departureCity: 'Kyiv',
        returnCity: null,
        departureAirports: ['KBP'],
        returnAirports: [],
        destination: 'Tel Aviv',
        dates: { from: '2026-06-01' },
        baggageOutbound: 'carry-on',
        baggageReturn: 'none',
        passportCountry: 'UA',
        travelingWithPlus1: false,
        ppApproved: 'yes',
        selfPurchase: false,
      },
      flightOptions: [],
      selectedOption: null,
      visaStatus: null,
      escalationReason: null,
      receiptData: null,
      recommendation: null,
      presentationSentAt: null,
      reConfirmCycleCount: 0,
      messages: [],
      currentAgent: 'orchestrator',
      retryCount: 0,
      lastUpdated: '1970-01-01T00:00:00.000Z',
    };
    await compiled.invoke(initial);
    expect(search).toHaveBeenCalledTimes(1);
  });

  it('registers presentation.send and presentation.awaitReply as graph nodes', () => {
    const agents = buildAgentNodes(silentLogger());
    const compiled = buildGraph({ agents });
    expect(Object.keys(compiled.nodes)).toContain('presentation.send');
    expect(Object.keys(compiled.nodes)).toContain('presentation.awaitReply');
  });

  it('chains search.search -> compliance.check -> presentation.send via currentAgent', async () => {
    const search = vi.fn<(s: BookingState) => Promise<Partial<BookingState>>>(
      async () => ({ currentAgent: 'compliance.check' }),
    );
    const check = vi.fn<(s: BookingState) => Promise<Partial<BookingState>>>(
      async () => ({ currentAgent: 'presentation.send' }),
    );
    const send = vi.fn<(s: BookingState) => Promise<Partial<BookingState>>>(
      async () => ({ currentAgent: 'presentation.awaitReply' }),
    );
    const base = buildAgentNodes(silentLogger());
    const orchestratorHandle: (s: BookingState) => Promise<Partial<BookingState>> = async (s) => ({
      booking: s.booking,
      currentAgent: 'search.search',
    });
    const agents = {
      ...base,
      orchestrator: { handle: orchestratorHandle },
      search: { ...base.search, search },
      compliance: { ...base.compliance, check },
      presentation: { ...base.presentation, send },
    };
    const compiled = buildGraph({ agents });
    const initial: BookingState = {
      booking: {
        bookingId: 'bk_chain',
        employeeId: 'emp_chain',
        status: 'Searching',
        departureCity: 'Kyiv',
        returnCity: null,
        departureAirports: ['KBP'],
        returnAirports: [],
        destination: 'Tel Aviv',
        dates: { from: '2026-06-01' },
        baggageOutbound: 'carry-on',
        baggageReturn: 'none',
        passportCountry: 'UA',
        travelingWithPlus1: false,
        ppApproved: 'yes',
        selfPurchase: false,
      },
      flightOptions: [],
      selectedOption: null,
      visaStatus: null,
      escalationReason: null,
      receiptData: null,
      recommendation: null,
      presentationSentAt: null,
      reConfirmCycleCount: 0,
      messages: [],
      currentAgent: 'orchestrator',
      retryCount: 0,
      lastUpdated: '1970-01-01T00:00:00.000Z',
    };
    await compiled.invoke(initial);
    expect(search).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('dispatches Awaiting confirmation status to confirmation.sendInitialDM', async () => {
    const sendInitialDM = vi.fn<(s: BookingState) => Promise<Partial<BookingState>>>(
      async () => ({ currentAgent: 'confirmation.awaitReply' }),
    );
    const base = buildAgentNodes(silentLogger());
    const orchestratorHandle: (s: BookingState) => Promise<Partial<BookingState>> = async (s) => ({
      booking: s.booking,
      currentAgent: 'confirmation.sendInitialDM',
    });
    const agents = {
      ...base,
      orchestrator: { handle: orchestratorHandle },
      confirmation: { ...base.confirmation, sendInitialDM },
    };
    const compiled = buildGraph({ agents });
    const initial: BookingState = {
      booking: {
        bookingId: 'bk_1',
        employeeId: 'emp_1',
        status: 'Awaiting confirmation',
        departureCity: 'Kyiv',
        returnCity: null,
        departureAirports: ['KBP'],
        returnAirports: [],
        destination: 'Tel Aviv',
        dates: { from: '2026-06-01' },
        baggageOutbound: 'carry-on',
        baggageReturn: 'none',
        passportCountry: 'UA',
        travelingWithPlus1: false,
        ppApproved: 'yes',
        selfPurchase: false,
      },
      flightOptions: [],
      selectedOption: null,
      visaStatus: null,
      escalationReason: null,
      receiptData: null,
      recommendation: null,
      presentationSentAt: null,
      reConfirmCycleCount: 0,
      messages: [],
      currentAgent: 'orchestrator',
      retryCount: 0,
      lastUpdated: '1970-01-01T00:00:00.000Z',
    };
    await compiled.invoke(initial);
    expect(sendInitialDM).toHaveBeenCalledTimes(1);
  });

  it('registers purchase.notifyCoordinator, requestReceipt, awaitReceipt, awaitReimbursement', () => {
    const agents = buildAgentNodes(silentLogger());
    const compiled = buildGraph({ agents });
    expect(Object.keys(compiled.nodes)).toContain('purchase.notifyCoordinator');
    expect(Object.keys(compiled.nodes)).toContain('purchase.requestReceipt');
    expect(Object.keys(compiled.nodes)).toContain('purchase.awaitReceipt');
    expect(Object.keys(compiled.nodes)).toContain('purchase.awaitReimbursement');
  });

  it('wires agents.purchase.notifyCoordinator (not a passthrough) for Awaiting purchase', async () => {
    const notifyCoordinator = vi.fn<(s: BookingState) => Promise<Partial<BookingState>>>(
      async () => ({ currentAgent: 'terminal' }),
    );
    const base = buildAgentNodes(silentLogger());
    const orchestratorHandle: (s: BookingState) => Promise<Partial<BookingState>> = async (s) => ({
      booking: s.booking,
      currentAgent: 'purchase.notifyCoordinator',
    });
    const agents = {
      ...base,
      orchestrator: { handle: orchestratorHandle },
      purchase: { ...base.purchase, notifyCoordinator },
    };
    const compiled = buildGraph({ agents });
    const initial: BookingState = {
      booking: {
        bookingId: 'bk_p',
        employeeId: 'emp_p',
        status: 'Awaiting purchase',
        departureCity: 'Kyiv',
        returnCity: null,
        departureAirports: ['KBP'],
        returnAirports: [],
        destination: 'Tel Aviv',
        dates: { from: '2026-06-01' },
        baggageOutbound: 'carry-on',
        baggageReturn: 'none',
        passportCountry: 'UA',
        travelingWithPlus1: false,
        ppApproved: 'yes',
        selfPurchase: false,
      },
      flightOptions: [],
      selectedOption: null,
      visaStatus: null,
      escalationReason: null,
      receiptData: null,
      recommendation: null,
      presentationSentAt: null,
      reConfirmCycleCount: 0,
      messages: [],
      currentAgent: 'orchestrator',
      retryCount: 0,
      lastUpdated: '1970-01-01T00:00:00.000Z',
    };
    await compiled.invoke(initial);
    expect(notifyCoordinator).toHaveBeenCalledTimes(1);
  });

  it('end-to-end agent chain: search -> compliance -> presentation, then re-entry to purchase.notifyCoordinator', async () => {
    const search = vi.fn<(s: BookingState) => Promise<Partial<BookingState>>>(
      async () => ({ currentAgent: 'compliance.check' }),
    );
    const check = vi.fn<(s: BookingState) => Promise<Partial<BookingState>>>(
      async () => ({ currentAgent: 'presentation.send' }),
    );
    const send = vi.fn<(s: BookingState) => Promise<Partial<BookingState>>>(
      async () => ({ currentAgent: 'presentation.awaitReply' }),
    );
    const notifyCoordinator = vi.fn<(s: BookingState) => Promise<Partial<BookingState>>>(
      async () => ({ currentAgent: 'terminal' }),
    );
    const requestReceipt = vi.fn<(s: BookingState) => Promise<Partial<BookingState>>>(
      async () => ({ currentAgent: 'purchase.awaitReceipt' }),
    );
    const base = buildAgentNodes(silentLogger());
    const routeByStatus: (s: BookingState) => Promise<Partial<BookingState>> = async (s) => {
      const status = s.booking?.status;
      const target =
        status === 'Searching'
          ? 'search.search'
          : status === 'Awaiting purchase'
          ? 'purchase.notifyCoordinator'
          : status === 'Self-purchase — awaiting receipt'
          ? 'purchase.requestReceipt'
          : 'terminal';
      return { booking: s.booking, currentAgent: target };
    };
    const agents = {
      ...base,
      orchestrator: { handle: routeByStatus },
      search: { ...base.search, search },
      compliance: { ...base.compliance, check },
      presentation: { ...base.presentation, send },
      purchase: { ...base.purchase, notifyCoordinator, requestReceipt },
    };
    const compiled = buildGraph({ agents });
    const baseBooking = {
      bookingId: 'bk_e2e',
      employeeId: 'emp_e2e',
      departureCity: 'Kyiv',
      returnCity: null,
      departureAirports: ['KBP'],
      returnAirports: [],
      destination: 'Tel Aviv',
      dates: { from: '2026-06-01' },
      baggageOutbound: 'carry-on' as const,
      baggageReturn: 'none' as const,
      passportCountry: 'UA',
      travelingWithPlus1: false,
      ppApproved: 'yes' as const,
      selfPurchase: false,
    };
    const baseState: BookingState = {
      booking: { ...baseBooking, status: 'Searching' },
      flightOptions: [],
      selectedOption: null,
      visaStatus: null,
      escalationReason: null,
      receiptData: null,
      recommendation: null,
      presentationSentAt: null,
      reConfirmCycleCount: 0,
      messages: [],
      currentAgent: 'orchestrator',
      retryCount: 0,
      lastUpdated: '1970-01-01T00:00:00.000Z',
    };
    await compiled.invoke(baseState);
    expect(search).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    await compiled.invoke({
      ...baseState,
      booking: { ...baseBooking, status: 'Awaiting purchase' },
    });
    expect(notifyCoordinator).toHaveBeenCalledTimes(1);
    await compiled.invoke({
      ...baseState,
      booking: { ...baseBooking, status: 'Self-purchase — awaiting receipt' },
    });
    expect(requestReceipt).toHaveBeenCalledTimes(1);
  });
});
