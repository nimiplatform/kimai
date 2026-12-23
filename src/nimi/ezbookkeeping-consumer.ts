import { getTodayIso, round2 } from '../kimai/calculations';
import type {
  CurrencyCode,
  TimesheetEntry,
  VerifiedKimaiServerContext,
} from '../kimai/types';
import {
  getAccountEpoch,
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  type RequireRuntimeFn,
} from './runtime';

export const EZBOOKKEEPING_LEDGER_INTEGRATION_ID =
  'io.github.nimiplatform.ezbookkeeping.ledger.v1';
export const EZBOOKKEEPING_RECORD_OPERATION = 'ledger.record_transaction';
export const KIMAI_UNVERIFIED_LEDGER_ERROR_CODE = 'KIMAI_UNVERIFIED_LEDGER_EXPORT_BLOCKED';

export interface RecordFreelanceIncomeInput {
  readonly amount: number;
  readonly currency: CurrencyCode;
  readonly comment: string;
  readonly date?: string;
  /** Mandatory live connected Kimai 2 server provenance. */
  readonly verifiedServer: VerifiedKimaiServerContext | null | undefined;
  /** Exact server-backed timesheet records supporting this income amount. */
  readonly sourceEntries: readonly TimesheetEntry[];
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: RequireRuntimeFn;
}

export interface RecordedLedgerEntry {
  readonly ok: true;
  readonly recordedAt: string;
  readonly type: 'expense' | 'income';
  readonly amount: number;
  readonly currency: string;
  readonly accountId: string;
  readonly accountName: string;
  readonly categoryName: string;
  readonly comment: string;
}

export type RecordFreelanceIncomeOutcome =
  | { readonly status: 'completed'; readonly entry: RecordedLedgerEntry }
  | {
      readonly status: 'blocked-unverified';
      readonly code: typeof KIMAI_UNVERIFIED_LEDGER_ERROR_CODE;
      readonly message: string;
    }
  | { readonly status: 'connection-required' }
  | { readonly status: 'provider-unavailable'; readonly message: string }
  | { readonly status: 'permission-required'; readonly message: string }
  | { readonly status: 'failed'; readonly message: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fail-closed real-server-only ledger export guard:
 * Proves that EVERY timesheet entry being exported to ezBookkeeping came from the
 * currently connected live Kimai 2 server (`verifiedFromServer === true`, valid positive
 * integer `serverId`, matching `sourceOrigin`). Blocks any synthetic, local-only,
 * disconnected, or cross-origin records BEFORE touching Nimi Runtime or ezBookkeeping.
 */
export function validateVerifiedKimaiLedgerSource(
  verifiedServer: VerifiedKimaiServerContext | null | undefined,
  sourceEntries: readonly TimesheetEntry[],
):
  | { readonly ok: true; readonly serverIds: readonly number[]; readonly serverOrigin: string }
  | { readonly ok: false; readonly message: string } {
  if (
    !verifiedServer
    || verifiedServer.sourceKind !== 'live-kimai-server'
    || !/^https?:\/\/[^/\s]+$/iu.test(verifiedServer.serverOrigin)
  ) {
    return {
      ok: false,
      message:
        'Ledger export blocked: connect to a real Kimai 2 server before recording income in ezBookkeeping.',
    };
  }

  if (!Array.isArray(sourceEntries) || sourceEntries.length === 0) {
    return {
      ok: false,
      message:
        'Ledger export blocked: at least one verified Kimai 2 server timesheet record is required.',
    };
  }

  const serverIds: number[] = [];
  for (const entry of sourceEntries) {
    if (
      entry.verifiedFromServer !== true
      || typeof entry.serverId !== 'number'
      || !Number.isSafeInteger(entry.serverId)
      || entry.serverId <= 0
      || entry.sourceOrigin !== verifiedServer.serverOrigin
    ) {
      return {
        ok: false,
        message:
          'Ledger export blocked: one or more entries are unverified or do not originate from the connected Kimai 2 server. Zero non-server or demo entries may be exported to ezBookkeeping.',
      };
    }
    serverIds.push(entry.serverId);
  }

  return { ok: true, serverIds, serverOrigin: verifiedServer.serverOrigin };
}

/**
 * Records reviewed, server-verified Kimai billable income into ezBookkeeping via
 * `io.github.nimiplatform.ezbookkeeping.ledger.v1` (`ledger.record_transaction`).
 */
export async function recordIncomeInEzBookkeeping(
  input: RecordFreelanceIncomeInput,
): Promise<RecordFreelanceIncomeOutcome> {
  // 1. Strict real-server-only verified ledger export guard (fails closed BEFORE runtime call!)
  const guardCheck = validateVerifiedKimaiLedgerSource(
    input.verifiedServer,
    input.sourceEntries,
  );
  if (!guardCheck.ok) {
    return {
      status: 'blocked-unverified',
      code: KIMAI_UNVERIFIED_LEDGER_ERROR_CODE,
      message: guardCheck.message,
    };
  }

  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    return {
      status: 'failed',
      message: 'Billable income amount must be greater than zero to record in ezBookkeeping.',
    };
  }

  const startEpoch = getAccountEpoch();
  const requireFn = input.requireRuntimeFn ?? requireNimiRuntime;
  const runtime = await requireFn({
    feature: 'Record in ezBookkeeping',
    ...(input.signal ? { signal: input.signal } : {}),
  });

  if (startEpoch !== getAccountEpoch()) {
    return { status: 'failed', message: 'Session changed before ledger export completed.' };
  }

  if (isNimiConnectionRequiredResult(runtime) || !runtime.ok) {
    return { status: 'connection-required' };
  }

  const { scope } = runtime;
  if (input.signal?.aborted || scope.signal.aborted) {
    return { status: 'failed', message: 'Request cancelled.' };
  }

  try {
    const targets = await scope.client.integration.listCatalog();
    if (startEpoch !== getAccountEpoch()) {
      return { status: 'failed', message: 'Session changed; ledger write aborted.' };
    }

    const candidates = targets.filter(
      (target) =>
        target.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID
        || target.operations.some((op) => op.name === EZBOOKKEEPING_RECORD_OPERATION),
    );
    const liveTarget =
      candidates.find(
        (target) =>
          target.available
          && target.permittedOperations.includes(EZBOOKKEEPING_RECORD_OPERATION),
      )
      ?? candidates.find((target) => target.available)
      ?? candidates[0];

    if (!liveTarget || !liveTarget.available) {
      return {
        status: 'provider-unavailable',
        message: 'Open ezBookkeeping in Nimi to record freelance income in your personal ledger.',
      };
    }

    if (!liveTarget.permittedOperations.includes(EZBOOKKEEPING_RECORD_OPERATION)) {
      return {
        status: 'permission-required',
        message:
          'Allow Kimai to use "ezBookkeeping · Personal Ledger" under Nimi Home → Integrations.',
      };
    }

    const payload = {
      type: 'income' as const,
      amount: round2(input.amount),
      currency: input.currency.trim().toUpperCase() || 'USD',
      comment: input.comment.trim().slice(0, 256) || 'Kimai verified billable income',
      date: input.date?.trim() || getTodayIso(),
      sourceApp: 'Kimai',
      sourceServerOrigin: guardCheck.serverOrigin,
      verifiedServerRecordIds: guardCheck.serverIds,
    };

    let call = await scope.client.integration.invoke({
      targetRef: liveTarget.targetRef,
      operation: EZBOOKKEEPING_RECORD_OPERATION,
      inputJson: JSON.stringify(payload),
    });

    const deadline = Date.now() + 20_000;
    while (call.status === 'accepted' && Date.now() < deadline) {
      if (input.signal?.aborted || scope.signal.aborted || startEpoch !== getAccountEpoch()) {
        return { status: 'failed', message: 'Request cancelled.' };
      }
      await sleep(250);
      call = await scope.client.integration.getCall({ callId: call.callId });
    }

    if (call.status !== 'completed') {
      return {
        status: 'failed',
        message: call.errorCode
          ? `ezBookkeeping rejected the income entry (${call.errorCode}).`
          : `Integration call ended with status "${call.status}".`,
      };
    }

    const parsed = JSON.parse(call.resultJson || '{}') as RecordedLedgerEntry;
    return { status: 'completed', entry: parsed };
  } catch (error) {
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
