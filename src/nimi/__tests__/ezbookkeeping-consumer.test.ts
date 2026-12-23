import { describe, expect, it, vi } from 'vitest';
import type { TimesheetEntry } from '../../kimai/types';
import {
  KIMAI_UNVERIFIED_LEDGER_ERROR_CODE,
  recordIncomeInEzBookkeeping,
  validateVerifiedKimaiLedgerSource,
} from '../ezbookkeeping-consumer';

const VERIFIED_SERVER = {
  sourceKind: 'live-kimai-server' as const,
  serverOrigin: 'http://127.0.0.1:8001',
  serverLabel: '127.0.0.1:8001',
  serverVersion: '2.25.0',
};

const VERIFIED_ENTRY: TimesheetEntry = {
  id: '501',
  serverId: 501,
  sourceOrigin: 'http://127.0.0.1:8001',
  verifiedFromServer: true,
  customerId: '11',
  projectId: '21',
  activityId: '31',
  date: '2026-12-23',
  startTime: '09:00',
  endTime: '11:00',
  durationSeconds: 7200,
  description: 'Verified backend task',
  tags: [],
  billable: true,
  exported: false,
  hourlyRateOverride: 150,
  createdAt: '2026-12-23T09:00:00Z',
};

describe('Kimai ezBookkeeping Consumer — Strict Verified-Server Ledger Guard', () => {
  it('blocks empty, disconnected, synthetic, or cross-origin records before runtime invocation', async () => {
    expect(validateVerifiedKimaiLedgerSource(null, [VERIFIED_ENTRY]).ok).toBe(false);
    expect(validateVerifiedKimaiLedgerSource(VERIFIED_SERVER, []).ok).toBe(false);
    expect(
      validateVerifiedKimaiLedgerSource(VERIFIED_SERVER, [
        { ...VERIFIED_ENTRY, verifiedFromServer: false },
      ]).ok,
    ).toBe(false);
    expect(
      validateVerifiedKimaiLedgerSource(VERIFIED_SERVER, [
        { ...VERIFIED_ENTRY, sourceOrigin: 'https://spoof.example' },
      ]).ok,
    ).toBe(false);

    const runtimeSpy = vi.fn();
    const res = await recordIncomeInEzBookkeeping({
      amount: 300,
      currency: 'USD',
      comment: 'Synthetic attempt',
      verifiedServer: VERIFIED_SERVER,
      sourceEntries: [{ ...VERIFIED_ENTRY, serverId: undefined, verifiedFromServer: undefined }],
      requireRuntimeFn: runtimeSpy,
    });
    expect(res.status).toBe('blocked-unverified');
    if (res.status === 'blocked-unverified') {
      expect(res.code).toBe(KIMAI_UNVERIFIED_LEDGER_ERROR_CODE);
    }
    expect(runtimeSpy).not.toHaveBeenCalled();
  });

  it('allows strictly server-verified timesheet entries to invoke ezBookkeeping', async () => {
    const res = await recordIncomeInEzBookkeeping({
      amount: 300,
      currency: 'USD',
      comment: 'Verified Kimai hours',
      verifiedServer: VERIFIED_SERVER,
      sourceEntries: [VERIFIED_ENTRY],
      requireRuntimeFn: async () =>
        ({
          ok: true,
          scope: {
            signal: new AbortController().signal,
            client: {
              integration: {
                listCatalog: async () => [
                  {
                    targetRef: 'ez-1',
                    integrationId: 'io.github.nimiplatform.ezbookkeeping.ledger.v1',
                    available: true,
                    permittedOperations: ['ledger.record_transaction'],
                    operations: [{ name: 'ledger.record_transaction' }],
                  },
                ],
                invoke: async () => ({
                  callId: 'call-1',
                  status: 'completed',
                  resultJson: JSON.stringify({
                    ok: true,
                    recordedAt: '2026-12-23T00:00:00Z',
                    type: 'income',
                    amount: 300,
                    currency: 'USD',
                    accountId: 'a1',
                    accountName: 'Checking',
                    categoryName: 'Freelance',
                    comment: 'Verified Kimai hours',
                  }),
                }),
                getCall: async () => ({ status: 'completed' }),
              },
            },
          },
        }) as never,
    });
    expect(res.status).toBe('completed');
  });
});
