import { describe, expect, it, vi } from 'vitest';
import { createStarterState } from '../../kimai/starterData';
import {
  parseAiWorkLogResponse,
  parseNaturalLanguageWorkLog,
  SLOT_BILLING_ASSISTANT,
  streamClientReport,
  streamParseWorkLog,
} from '../assistant';
import { NIMI_CONNECTION_REQUIRED_REASON_CODE } from '../runtime';

describe('Kimai AI Timesheet & Client Report Assistant', () => {
  it('parses natural-language work logs into structured entries mapped to projects and activities', () => {
    const state = createStarterState('2026-12-18');
    const drafts = parseNaturalLanguageWorkLog(
      'Spent 2.5h today refactoring Acme API auth and 45m on client sync',
      state,
      '2026-12-18',
    );

    expect(drafts).toHaveLength(2);
    expect(drafts[0].durationMinutes).toBe(150);
    expect(drafts[0].date).toBe('2026-12-18');
    expect(drafts[0].customerId).toBe('cust-acme');
    expect(drafts[0].projectId).toBe('proj-acme-auth');
    expect(drafts[0].billable).toBe(true);

    expect(drafts[1].durationMinutes).toBe(45);
    expect(drafts[1].date).toBe('2026-12-18');
    expect(drafts[1].customerId).toBe('cust-acme');
    expect(drafts[1].activityId).toBe('act-sync');
    expect(drafts[1].billable).toBe(true);
  });

  it('parses fenced JSON AI responses and falls back cleanly on unstructured prose', () => {
    const state = createStarterState('2026-12-18');
    const fenced = [
      '```json',
      JSON.stringify({
        entries: [
          {
            date: '2026-12-18',
            durationMinutes: 90,
            customerId: 'cust-nordic',
            projectId: 'proj-nordic-ds',
            activityId: 'act-ui',
            description: 'Accessible payment button tokens',
            billable: true,
            tags: ['a11y', 'checkout'],
          },
        ],
      }),
      '```',
    ].join('\n');

    const drafts = parseAiWorkLogResponse(fenced, state, '2026-12-18');
    expect(drafts).toHaveLength(1);
    expect(drafts[0].projectId).toBe('proj-nordic-ds');
    expect(drafts[0].durationMinutes).toBe(90);
    expect(drafts[0].tags).toEqual(['a11y', 'checkout']);

    // Fallback when model responds in plain text
    const fallback = parseAiWorkLogResponse(
      'Sure, here is your log summary.',
      state,
      '2026-12-18',
      'Spent 1h 30m on Nordic Checkout Design System review',
    );
    expect(fallback).toHaveLength(1);
    expect(fallback[0].durationMinutes).toBe(90);
    expect(fallback[0].projectId).toBe('proj-nordic-ds');
  });

  it('streams work log parsing via billing_assistant slot and handles connection-required cleanly', async () => {
    const state = createStarterState('2026-12-18');

    // Disconnected case
    const blockedGuard = vi.fn().mockResolvedValue({
      ok: false,
      reason: 'disconnected',
      reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
      prompted: true,
    });
    const blocked = await streamParseWorkLog({
      workNotes: 'Spent 2h on Acme API auth',
      state,
      todayIso: '2026-12-18',
      requireRuntimeFn: blockedGuard,
    });
    expect(blocked.status).toBe('connection-required');
    expect(blockedGuard).toHaveBeenCalledWith(
      expect.objectContaining({
        slotId: SLOT_BILLING_ASSISTANT,
        action: 'ai',
      }),
    );

    // Connected streaming case
    const payloadJson = JSON.stringify({
      entries: [
        {
          date: '2026-12-18',
          durationMinutes: 150,
          customerId: 'cust-acme',
          projectId: 'proj-acme-auth',
          activityId: 'act-eng',
          description: 'Refactored Acme API auth middleware',
          billable: true,
          tags: ['auth'],
        },
      ],
    });

    const scopeController = new AbortController();
    const streamTurn = vi.fn().mockResolvedValue({
      cancel: vi.fn(),
      async *[Symbol.asyncIterator]() {
        yield { type: 'delta', text: payloadJson.slice(0, 40) };
        yield { type: 'delta', text: payloadJson.slice(40) };
        yield { type: 'completed' };
      },
    });

    const connectedGuard = vi.fn().mockResolvedValue({
      ok: true,
      scope: {
        signal: scopeController.signal,
        client: { ai: { text: { streamTurn } } },
      },
    });

    const deltas: string[] = [];
    const outcome = await streamParseWorkLog({
      workNotes: 'Spent 2.5h today refactoring Acme API auth',
      state,
      todayIso: '2026-12-18',
      onDelta: (d) => deltas.push(d),
      requireRuntimeFn: connectedGuard,
    });

    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.drafts).toHaveLength(1);
      expect(outcome.drafts[0].durationMinutes).toBe(150);
    }
    expect(deltas.length).toBe(2);
    expect(streamTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: { slotId: SLOT_BILLING_ASSISTANT },
      }),
    );
  });

  it('streams grounded client weekly reports and invoice line-item narratives', async () => {
    const state = createStarterState('2026-12-18');
    const acmeEntries = state.timesheets.filter(
      (e) => e.customerId === 'cust-acme' && !e.exported,
    );
    const scopeController = new AbortController();
    const streamTurn = vi.fn().mockResolvedValue({
      cancel: vi.fn(),
      async *[Symbol.asyncIterator]() {
        yield { type: 'delta', text: '## Weekly Status — Acme Cloud Systems\n' };
        yield { type: 'delta', text: '- API Auth & OAuth2 Migration: 7.00h logged' };
        yield { type: 'completed' };
      },
    });

    const outcome = await streamClientReport({
      entries: acmeEntries,
      state,
      mode: 'invoice-narratives',
      periodLabel: 'Unbilled Billable Entries',
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: true,
        scope: {
          signal: scopeController.signal,
          client: { ai: { text: { streamTurn } } },
        },
      }),
    });

    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.report).toContain('Acme Cloud Systems');
    }
  });
});
