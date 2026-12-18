import { describe, expect, it, vi } from 'vitest';
import {
  EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  EZBOOKKEEPING_RECORD_OPERATION,
  recordIncomeInEzBookkeeping,
} from '../ezbookkeeping-consumer';
import { NIMI_CONNECTION_REQUIRED_REASON_CODE } from '../runtime';

describe('Kimai ezBookkeeping income consumer (io.github.nimiplatform.ezbookkeeping.ledger.v1)', () => {
  it('calls requireNimiRuntime with feature "Record in ezBookkeeping" and NO action field, then records income', async () => {
    const invoke = vi.fn().mockResolvedValue({
      callId: 'ledger-call-1',
      status: 'accepted',
      resultJson: '',
      errorCode: '',
    });
    const getCall = vi.fn().mockResolvedValue({
      callId: 'ledger-call-1',
      status: 'completed',
      resultJson: JSON.stringify({
        ok: true,
        recordedAt: '2026-12-18T12:00:00.000Z',
        type: 'income',
        amount: 1050,
        currency: 'USD',
        accountId: 'acc-checking',
        accountName: 'Business Checking',
        categoryName: 'Freelance Income',
        comment: 'Kimai Freelance Income: Acme Cloud Systems (7.00h)',
      }),
      errorCode: '',
    });
    const listCatalog = vi.fn().mockResolvedValue([
      {
        targetRef: 'ezb-target-1',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
        operations: [{ name: EZBOOKKEEPING_RECORD_OPERATION }],
      },
    ]);

    const scopeController = new AbortController();
    const requireRuntimeFn = vi.fn().mockResolvedValue({
      ok: true,
      scope: {
        signal: scopeController.signal,
        client: {
          integration: { listCatalog, invoke, getCall },
        },
      },
    });

    const outcome = await recordIncomeInEzBookkeeping({
      amount: 1050,
      currency: 'USD',
      comment: 'Kimai Freelance Income: Acme Cloud Systems (7.00h)',
      date: '2026-12-18',
      requireRuntimeFn,
    });

    // Must call requireNimiRuntime with NO `action` field!
    expect(requireRuntimeFn).toHaveBeenCalledTimes(1);
    const guardArg = requireRuntimeFn.mock.calls[0][0] as Record<string, unknown>;
    expect(guardArg.feature).toBe('Record in ezBookkeeping');
    expect('action' in guardArg).toBe(false);

    expect(invoke).toHaveBeenCalledTimes(1);
    const invokeInput = JSON.parse(invoke.mock.calls[0][0].inputJson) as Record<string, unknown>;
    expect(invokeInput).toEqual({
      type: 'income',
      amount: 1050,
      currency: 'USD',
      comment: 'Kimai Freelance Income: Acme Cloud Systems (7.00h)',
      date: '2026-12-18',
      sourceApp: 'Kimai',
    });

    expect(getCall).toHaveBeenCalledWith({ callId: 'ledger-call-1' });
    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.entry.type).toBe('income');
      expect(outcome.entry.accountName).toBe('Business Checking');
    }
  });

  it('handles connection-required, provider-unavailable, permission-required, and non-positive amounts', async () => {
    const zeroResult = await recordIncomeInEzBookkeeping({
      amount: 0,
      currency: 'USD',
      comment: 'Zero',
    });
    expect(zeroResult.status).toBe('failed');

    const blockedResult = await recordIncomeInEzBookkeeping({
      amount: 250,
      currency: 'USD',
      comment: 'Client invoice',
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: false,
        reason: 'disconnected',
        reasonCode: NIMI_CONNECTION_REQUIRED_REASON_CODE,
        prompted: true,
      }),
    });
    expect(blockedResult.status).toBe('connection-required');

    const unavailableResult = await recordIncomeInEzBookkeeping({
      amount: 250,
      currency: 'USD',
      comment: 'Client invoice',
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: true,
        scope: {
          signal: new AbortController().signal,
          client: { integration: { listCatalog: vi.fn().mockResolvedValue([]) } },
        },
      }),
    });
    expect(unavailableResult.status).toBe('provider-unavailable');

    const unpermittedResult = await recordIncomeInEzBookkeeping({
      amount: 250,
      currency: 'USD',
      comment: 'Client invoice',
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: true,
        scope: {
          signal: new AbortController().signal,
          client: {
            integration: {
              listCatalog: vi.fn().mockResolvedValue([
                {
                  targetRef: 'ezb-1',
                  integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
                  available: true,
                  permittedOperations: [],
                  operations: [{ name: EZBOOKKEEPING_RECORD_OPERATION }],
                },
              ]),
            },
          },
        },
      }),
    });
    expect(unpermittedResult.status).toBe('permission-required');
  });
});
