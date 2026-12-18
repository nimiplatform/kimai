import type { NimiShellElement } from '@nimiplatform/app-shell';
import { describe, expect, it, vi } from 'vitest';
import { createStarterState } from '../../kimai/starterData';
import {
  attachKimaiTimesheetsProvider,
  dispatchKimaiTimesheetsOperation,
  KIMAI_LIST_UNBILLED_OP,
  KIMAI_TIMESHEETS_DISPLAY_NAME,
  KIMAI_TIMESHEETS_INTEGRATION_ID,
  KIMAI_TIMESHEETS_OPERATIONS,
  selectUnbilledTimesheetsSnapshot,
  type ListUnbilledTimesheetsOutput,
} from '../timesheets-provider';

describe('Kimai cross-app integration provider (io.github.nimiplatform.kimai.timesheets.v1)', () => {
  it('declares timesheets.list_unbilled with read effect, retryPolicy none, and supportsCancel false', () => {
    expect(KIMAI_TIMESHEETS_INTEGRATION_ID).toBe('io.github.nimiplatform.kimai.timesheets.v1');
    expect(KIMAI_TIMESHEETS_DISPLAY_NAME).toBe('Kimai · Billable Timesheets');
    expect(KIMAI_TIMESHEETS_OPERATIONS).toHaveLength(1);
    const op = KIMAI_TIMESHEETS_OPERATIONS[0];
    expect(op.name).toBe(KIMAI_LIST_UNBILLED_OP);
    expect(op.effect).toBe('read');
    expect(op.retryPolicy).toBe('none');
    expect(op.supportsCancel).toBe(false);
  });

  it('returns only unbilled billable entries grouped by customer and project for InvoiceShelf', () => {
    const state = createStarterState('2026-12-18');
    const snapshot = selectUnbilledTimesheetsSnapshot(state, {}, '2026-12-18');

    // Starter has 12 entries: 3 exported (ts-001, ts-002, ts-003), 1 non-billable (ts-012) -> 8 unbilled billable
    expect(snapshot.totalUnbilledEntries).toBe(8);
    expect(snapshot.entries.every((e) => !['ts-001', 'ts-002', 'ts-003', 'ts-012'].includes(e.entryId))).toBe(
      true,
    );
    expect(snapshot.groups.length).toBeGreaterThanOrEqual(4);

    const acmeAuthGroup = snapshot.groups.find((g) => g.projectId === 'proj-acme-auth');
    expect(acmeAuthGroup).toBeDefined();
    expect(acmeAuthGroup?.customerName).toBe('Acme Cloud Systems');
    expect(acmeAuthGroup?.totalHours).toBe(7); // 3.5 + 1.0 + 2.5
    expect(acmeAuthGroup?.hourlyRate).toBe(150);
    expect(acmeAuthGroup?.totalAmount).toBe(1050);
    expect(acmeAuthGroup?.currency).toBe('USD');

    // Filtering by customerName & currency
    const nordicOnly = selectUnbilledTimesheetsSnapshot(
      state,
      { customerName: 'nordic', currency: 'EUR' },
      '2026-12-18',
    );
    expect(nordicOnly.totalUnbilledEntries).toBe(2); // ts-006 (4.5h) + ts-010 (3.5h)
    expect(nordicOnly.totalUnbilledHours).toBe(8);
    expect(nordicOnly.totalsByCurrency).toEqual([
      { currency: 'EUR', hours: 8, amount: 1080, entryCount: 2 },
    ]);
  });

  it('passively registers, serves timesheets.list_unbilled, and unregisters on scope disconnect', async () => {
    const state = createStarterState('2026-12-18');
    const shell = document.createElement('div') as unknown as NimiShellElement;
    (shell as { scope: unknown }).scope = null;

    const registerProvider = vi.fn().mockResolvedValue({ targetRef: 'target-kimai-1' });
    const unregisterProvider = vi.fn().mockResolvedValue({});
    const completeProvider = vi.fn().mockResolvedValue({});

    let pollCount = 0;
    const secondPollGate: { release?: () => void } = {};
    const pollProvider = vi.fn().mockImplementation(async () => {
      pollCount += 1;
      if (pollCount === 1) {
        return {
          calls: [
            {
              callId: 'call-unbilled-1',
              targetRef: 'target-kimai-1',
              operation: KIMAI_LIST_UNBILLED_OP,
              inputJson: JSON.stringify({ customerId: 'cust-acme' }),
            },
          ],
          canceledCallIds: [],
        };
      }
      await new Promise<void>((resolve) => {
        secondPollGate.release = resolve;
      });
      return { calls: [], canceledCallIds: [] };
    });

    const detach = attachKimaiTimesheetsProvider({
      shell,
      readState: () => state,
    });

    const scopeController = new AbortController();
    const fakeScope = {
      signal: scopeController.signal,
      client: {
        auth: {},
        integration: {
          registerProvider,
          unregisterProvider,
          pollProvider,
          completeProvider,
        },
      },
    };

    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: { scope: fakeScope, retained: false, reason: 'connected' },
      }),
    );

    await vi.waitFor(() => {
      expect(completeProvider).toHaveBeenCalledTimes(1);
    });

    expect(registerProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        integrationId: KIMAI_TIMESHEETS_INTEGRATION_ID,
        displayName: KIMAI_TIMESHEETS_DISPLAY_NAME,
      }),
    );

    const completionArg = completeProvider.mock.calls[0][0] as {
      callId: string;
      resultJson: string;
      errorCode: string;
    };
    expect(completionArg.callId).toBe('call-unbilled-1');
    expect(completionArg.errorCode).toBe('');
    const parsed = JSON.parse(completionArg.resultJson) as ListUnbilledTimesheetsOutput;
    expect(parsed.totalUnbilledEntries).toBe(4);
    expect(parsed.groups.every((g) => g.customerId === 'cust-acme')).toBe(true);

    // Simulate disconnect -> unregisters cleanly
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: { scope: null, retained: true, reason: 'transient-disconnect' },
      }),
    );
    secondPollGate.release?.();

    await vi.waitFor(() => {
      expect(unregisterProvider).toHaveBeenCalledWith({ targetRef: 'target-kimai-1' });
    });

    detach();
  });

  it('rejects unsupported operations cleanly', () => {
    const state = createStarterState('2026-12-18');
    expect(() =>
      dispatchKimaiTimesheetsOperation(() => state, 'timesheets.delete_all', '{}'),
    ).toThrow('KIMAI_UNSUPPORTED_OPERATION');
  });
});
