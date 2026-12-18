import { getTodayIso, round2 } from '../kimai/calculations';
import type { CurrencyCode } from '../kimai/types';
import {
  guardNimiRuntime,
  isNimiConnectionRequiredResult,
  type RequireRuntimeFn,
} from './runtime';

export const EZBOOKKEEPING_LEDGER_INTEGRATION_ID =
  'io.github.nimiplatform.ezbookkeeping.ledger.v1';
export const EZBOOKKEEPING_RECORD_OPERATION = 'ledger.record_transaction';

export interface RecordFreelanceIncomeInput {
  readonly amount: number;
  readonly currency: CurrencyCode;
  readonly comment: string;
  readonly date?: string;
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
  | { readonly status: 'connection-required' }
  | { readonly status: 'provider-unavailable'; readonly message: string }
  | { readonly status: 'permission-required'; readonly message: string }
  | { readonly status: 'failed'; readonly message: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Records reviewed freelance billable income directly into ezBookkeeping via
 * Nimi's local `integration.consume` bridge (`io.github.nimiplatform.ezbookkeeping.ledger.v1`).
 *
 * Calls `requireNimiRuntime({ feature: 'Record in ezBookkeeping' })` with NO `action` field.
 */
export async function recordIncomeInEzBookkeeping(
  input: RecordFreelanceIncomeInput,
): Promise<RecordFreelanceIncomeOutcome> {
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    return {
      status: 'failed',
      message: 'Billable income amount must be greater than zero to record in ezBookkeeping.',
    };
  }

  const guardFn = input.requireRuntimeFn ?? guardNimiRuntime;
  const runtime = await guardFn({
    feature: 'Record in ezBookkeeping',
    signal: input.signal,
  });

  if (isNimiConnectionRequiredResult(runtime) || !runtime.ok) {
    return { status: 'connection-required' };
  }

  const { scope } = runtime;
  if (input.signal?.aborted || scope.signal.aborted) {
    return { status: 'failed', message: 'Request cancelled.' };
  }

  try {
    const targets = await scope.client.integration.listCatalog();
    const candidates = targets.filter(
      (target) =>
        target.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID ||
        target.operations.some((op) => op.name === EZBOOKKEEPING_RECORD_OPERATION),
    );
    const liveTarget =
      candidates.find(
        (target) =>
          target.available &&
          target.permittedOperations.includes(EZBOOKKEEPING_RECORD_OPERATION),
      ) ??
      candidates.find((target) => target.available) ??
      candidates[0];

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
      comment: input.comment.trim().slice(0, 256) || 'Kimai freelance billable income',
      date: input.date?.trim() || getTodayIso(),
      sourceApp: 'Kimai',
    };

    let call = await scope.client.integration.invoke({
      targetRef: liveTarget.targetRef,
      operation: EZBOOKKEEPING_RECORD_OPERATION,
      inputJson: JSON.stringify(payload),
    });

    const deadline = Date.now() + 20_000;
    while (call.status === 'accepted' && Date.now() < deadline) {
      if (input.signal?.aborted || scope.signal.aborted) {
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
