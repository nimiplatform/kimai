import { describe, expect, it, vi } from 'vitest';
import { createEmptyKimaiState, type KimaiState } from '../../kimai/types';
import {
  parseNaturalLanguageWorkLog,
  streamClientReport,
  streamParseWorkLog,
} from '../assistant';
import { advanceAccountEpoch } from '../runtime';

function fixtureState(): KimaiState {
  return {
    ...createEmptyKimaiState(),
    customers: [
      {
        id: '11',
        serverId: 11,
        name: 'Client Alpha',
        company: 'Alpha',
        contactEmail: '',
        currency: 'USD',
        hourlyRate: 150,
        color: '#206bc4',
        visible: true,
        comment: '',
      },
    ],
    projects: [
      {
        id: '21',
        serverId: 21,
        customerId: '11',
        name: 'Alpha API Auth',
        orderNumber: '',
        hourlyRate: 150,
        timeBudgetHours: null,
        moneyBudget: null,
        color: '#2fb344',
        visible: true,
        comment: '',
      },
    ],
    activities: [
      {
        id: '31',
        serverId: 31,
        projectId: null,
        name: 'Engineering',
        hourlyRate: null,
        billableDefault: true,
        color: '#4263eb',
        visible: true,
        comment: '',
      },
    ],
    timesheets: [
      {
        id: '501',
        serverId: 501,
        sourceOrigin: 'http://127.0.0.1:8001',
        verifiedFromServer: true,
        customerId: '11',
        projectId: '21',
        activityId: '31',
        date: '2026-12-22',
        startTime: '09:00',
        endTime: '11:00',
        durationSeconds: 7200,
        description: 'Implemented JWT refresh rotation',
        tags: ['auth'],
        billable: true,
        exported: false,
        hourlyRateOverride: null,
        createdAt: '2026-12-22T09:00:00Z',
      },
    ],
  };
}

describe('Kimai AI Billing Assistant (text.generate + accountEpoch cancellation)', () => {
  it('parses natural-language work notes against live catalog', () => {
    const drafts = parseNaturalLanguageWorkLog(
      'Spent 2.5h today refactoring Alpha API auth and 45m on client sync',
      fixtureState(),
      '2026-12-23',
    );
    expect(drafts).toHaveLength(2);
    expect(drafts[0]?.durationMinutes).toBe(150);
    expect(drafts[1]?.durationMinutes).toBe(45);
  });

  it('cancels in-flight stream if accountEpoch advances mid-stream', async () => {
    const cancelSpy = vi.fn().mockResolvedValue(undefined);
    const stream = {
      cancel: cancelSpy,
      async *[Symbol.asyncIterator]() {
        yield { type: 'delta' as const, text: 'Partial report' };
        advanceAccountEpoch();
        yield { type: 'delta' as const, text: ' ignored after switch' };
        yield { type: 'completed' as const };
      },
    };

    const state = fixtureState();
    const result = await streamClientReport({
      entries: state.timesheets,
      state,
      mode: 'weekly-status',
      periodLabel: 'This week',
      requireRuntimeFn: async () =>
        ({
          ok: true,
          scope: {
            signal: new AbortController().signal,
            client: { ai: { text: { streamTurn: async () => stream } } },
          },
        }) as never,
    });
    expect(result.status).toBe('cancelled');
    expect(cancelSpy).toHaveBeenCalled();
  });

  it('returns connection-required when runtime is not connected', async () => {
    const outcome = await streamParseWorkLog({
      workNotes: '2h API work',
      state: fixtureState(),
      requireRuntimeFn: async () =>
        ({
          ok: false,
          code: 'NIMI_CONNECTION_REQUIRED',
        }) as never,
    });
    expect(outcome.status).toBe('connection-required');
  });
});
