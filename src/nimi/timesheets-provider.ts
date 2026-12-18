import {
  getNimiShell,
  waitForNimiShell,
  type NimiAppScope,
  type NimiShellElement,
} from '@nimiplatform/app-shell';
import {
  getLocalIntegrationProvider,
  type NimiAppIntegrationProvider,
  type NimiIntegrationProviderOperation,
} from '@nimiplatform/sdk/app';
import {
  computeEntryHours,
  computeEntryRevenue,
  getTodayIso,
  round2,
} from '../kimai/calculations';
import { loadKimaiState } from '../kimai/storage';
import type { CurrencyCode, KimaiState } from '../kimai/types';

export const KIMAI_TIMESHEETS_INTEGRATION_ID = 'io.github.nimiplatform.kimai.timesheets.v1';
export const KIMAI_TIMESHEETS_DISPLAY_NAME = 'Kimai · Billable Timesheets';
export const KIMAI_LIST_UNBILLED_OP = 'timesheets.list_unbilled';

export interface ListUnbilledTimesheetsInput {
  readonly customerId?: string;
  readonly customerName?: string;
  readonly projectId?: string;
  readonly dateFrom?: string;
  readonly dateTo?: string;
  readonly currency?: string;
}

export interface UnbilledTimesheetItem {
  readonly entryId: string;
  readonly date: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly durationSeconds: number;
  readonly hours: number;
  readonly customerId: string;
  readonly customerName: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly activityId: string;
  readonly activityName: string;
  readonly description: string;
  readonly tags: readonly string[];
  readonly hourlyRate: number;
  readonly currency: CurrencyCode;
  readonly amount: number;
}

export interface UnbilledTimesheetGroup {
  readonly customerId: string;
  readonly customerName: string;
  readonly customerEmail: string;
  readonly projectId: string;
  readonly projectName: string;
  readonly currency: CurrencyCode;
  readonly totalHours: number;
  readonly hourlyRate: number;
  readonly totalAmount: number;
  readonly entries: readonly UnbilledTimesheetItem[];
}

export interface ListUnbilledTimesheetsOutput {
  readonly asOfDate: string;
  readonly totalUnbilledEntries: number;
  readonly totalUnbilledHours: number;
  readonly totalsByCurrency: readonly {
    readonly currency: CurrencyCode;
    readonly hours: number;
    readonly amount: number;
    readonly entryCount: number;
  }[];
  readonly groups: readonly UnbilledTimesheetGroup[];
  readonly entries: readonly UnbilledTimesheetItem[];
}

const LIST_UNBILLED_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    customerId: { type: 'string', maxLength: 64 },
    customerName: { type: 'string', maxLength: 128 },
    projectId: { type: 'string', maxLength: 64 },
    dateFrom: { type: 'string', maxLength: 32 },
    dateTo: { type: 'string', maxLength: 32 },
    currency: { type: 'string', maxLength: 16 },
  },
});

const UNBILLED_ENTRY_SCHEMA = {
  type: 'object',
  properties: {
    entryId: { type: 'string' },
    date: { type: 'string' },
    startTime: { type: 'string' },
    endTime: { type: 'string' },
    durationSeconds: { type: 'integer' },
    hours: { type: 'number' },
    customerId: { type: 'string' },
    customerName: { type: 'string' },
    projectId: { type: 'string' },
    projectName: { type: 'string' },
    activityId: { type: 'string' },
    activityName: { type: 'string' },
    description: { type: 'string' },
    tags: { type: 'array', items: { type: 'string' } },
    hourlyRate: { type: 'number' },
    currency: { type: 'string' },
    amount: { type: 'number' },
  },
  required: [
    'entryId',
    'date',
    'durationSeconds',
    'hours',
    'customerId',
    'customerName',
    'projectId',
    'projectName',
    'activityId',
    'activityName',
    'description',
    'hourlyRate',
    'currency',
    'amount',
  ],
};

const LIST_UNBILLED_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    asOfDate: { type: 'string' },
    totalUnbilledEntries: { type: 'integer' },
    totalUnbilledHours: { type: 'number' },
    totalsByCurrency: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          currency: { type: 'string' },
          hours: { type: 'number' },
          amount: { type: 'number' },
          entryCount: { type: 'integer' },
        },
        required: ['currency', 'hours', 'amount', 'entryCount'],
      },
    },
    groups: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          customerId: { type: 'string' },
          customerName: { type: 'string' },
          customerEmail: { type: 'string' },
          projectId: { type: 'string' },
          projectName: { type: 'string' },
          currency: { type: 'string' },
          totalHours: { type: 'number' },
          hourlyRate: { type: 'number' },
          totalAmount: { type: 'number' },
          entries: { type: 'array', items: UNBILLED_ENTRY_SCHEMA },
        },
        required: [
          'customerId',
          'customerName',
          'projectId',
          'projectName',
          'currency',
          'totalHours',
          'hourlyRate',
          'totalAmount',
          'entries',
        ],
      },
    },
    entries: { type: 'array', items: UNBILLED_ENTRY_SCHEMA },
  },
  required: [
    'asOfDate',
    'totalUnbilledEntries',
    'totalUnbilledHours',
    'totalsByCurrency',
    'groups',
    'entries',
  ],
});

export const KIMAI_TIMESHEETS_OPERATIONS: readonly NimiIntegrationProviderOperation[] =
  Object.freeze([
    {
      name: KIMAI_LIST_UNBILLED_OP,
      displayName: 'List unbilled billable timesheets',
      description:
        'Return unbilled billable timesheet entries from Kimai grouped by customer and project with hours, effective hourly rate, currency, and billable amount for invoicing.',
      inputSchemaJson: LIST_UNBILLED_INPUT_SCHEMA,
      outputSchemaJson: LIST_UNBILLED_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
  ]);

export function selectUnbilledTimesheetsSnapshot(
  state: KimaiState,
  input: ListUnbilledTimesheetsInput = {},
  todayIso: string = getTodayIso(),
): ListUnbilledTimesheetsOutput {
  const customerById = new Map(state.customers.map((c) => [c.id, c]));
  const projectById = new Map(state.projects.map((p) => [p.id, p]));
  const activityById = new Map(state.activities.map((a) => [a.id, a]));

  const customerNameNeedle = input.customerName?.trim().toLowerCase() ?? '';
  const currencyNeedle = input.currency?.trim().toUpperCase() ?? '';

  const filtered = state.timesheets
    .filter((entry) => {
      if (!entry.billable || entry.exported) return false;
      if (input.customerId && entry.customerId !== input.customerId) return false;
      if (input.projectId && entry.projectId !== input.projectId) return false;
      if (input.dateFrom && entry.date < input.dateFrom) return false;
      if (input.dateTo && entry.date > input.dateTo) return false;

      const customer = customerById.get(entry.customerId);
      if (
        customerNameNeedle &&
        !(customer?.name ?? '').toLowerCase().includes(customerNameNeedle)
      ) {
        return false;
      }

      const { currency } = computeEntryRevenue(entry, state);
      if (currencyNeedle && currency !== currencyNeedle) return false;
      return true;
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));

  const entries: UnbilledTimesheetItem[] = [];
  const groupMap = new Map<
    string,
    {
      customerId: string;
      customerName: string;
      customerEmail: string;
      projectId: string;
      projectName: string;
      currency: CurrencyCode;
      totalSeconds: number;
      totalAmount: number;
      entries: UnbilledTimesheetItem[];
    }
  >();
  const currencyMap = new Map<
    CurrencyCode,
    { seconds: number; amount: number; entryCount: number }
  >();

  let totalSeconds = 0;

  for (const entry of filtered) {
    const customer = customerById.get(entry.customerId);
    const project = projectById.get(entry.projectId);
    const activity = activityById.get(entry.activityId);
    const { hourlyRate, currency, amount } = computeEntryRevenue(entry, state);
    const hours = computeEntryHours(entry.durationSeconds);

    const item: UnbilledTimesheetItem = {
      entryId: entry.id,
      date: entry.date,
      startTime: entry.startTime,
      endTime: entry.endTime,
      durationSeconds: entry.durationSeconds,
      hours,
      customerId: entry.customerId,
      customerName: customer?.name ?? 'Unknown Client',
      projectId: entry.projectId,
      projectName: project?.name ?? 'Unknown Project',
      activityId: entry.activityId,
      activityName: activity?.name ?? 'General',
      description: entry.description,
      tags: [...entry.tags],
      hourlyRate,
      currency,
      amount,
    };

    entries.push(item);
    totalSeconds += entry.durationSeconds;

    const groupKey = `${entry.customerId}::${entry.projectId}::${currency}`;
    const existingGroup = groupMap.get(groupKey) ?? {
      customerId: entry.customerId,
      customerName: customer?.name ?? 'Unknown Client',
      customerEmail: customer?.contactEmail ?? '',
      projectId: entry.projectId,
      projectName: project?.name ?? 'Unknown Project',
      currency,
      totalSeconds: 0,
      totalAmount: 0,
      entries: [],
    };
    existingGroup.totalSeconds += entry.durationSeconds;
    existingGroup.totalAmount = round2(existingGroup.totalAmount + amount);
    existingGroup.entries.push(item);
    groupMap.set(groupKey, existingGroup);

    const curAgg = currencyMap.get(currency) ?? { seconds: 0, amount: 0, entryCount: 0 };
    curAgg.seconds += entry.durationSeconds;
    curAgg.amount = round2(curAgg.amount + amount);
    curAgg.entryCount += 1;
    currencyMap.set(currency, curAgg);
  }

  const groups: UnbilledTimesheetGroup[] = [...groupMap.values()].map((g) => {
    const totalHours = round2(g.totalSeconds / 3600);
    const effectiveRate = totalHours > 0 ? round2(g.totalAmount / totalHours) : 0;
    return {
      customerId: g.customerId,
      customerName: g.customerName,
      customerEmail: g.customerEmail,
      projectId: g.projectId,
      projectName: g.projectName,
      currency: g.currency,
      totalHours,
      hourlyRate: effectiveRate,
      totalAmount: g.totalAmount,
      entries: g.entries,
    };
  });

  const totalsByCurrency = [...currencyMap.entries()].map(([currency, agg]) => ({
    currency,
    hours: round2(agg.seconds / 3600),
    amount: agg.amount,
    entryCount: agg.entryCount,
  }));

  return {
    asOfDate: todayIso,
    totalUnbilledEntries: entries.length,
    totalUnbilledHours: round2(totalSeconds / 3600),
    totalsByCurrency,
    groups,
    entries,
  };
}

export function dispatchKimaiTimesheetsOperation(
  readState: () => KimaiState,
  operation: string,
  inputJson: string,
  todayIso: string = getTodayIso(),
): unknown {
  const parsed = inputJson ? (JSON.parse(inputJson) as unknown) : {};
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('KIMAI_INVALID_INPUT');
  }
  const obj = parsed as Record<string, unknown>;

  if (operation === KIMAI_LIST_UNBILLED_OP) {
    return selectUnbilledTimesheetsSnapshot(
      readState(),
      {
        customerId: typeof obj.customerId === 'string' ? obj.customerId : undefined,
        customerName: typeof obj.customerName === 'string' ? obj.customerName : undefined,
        projectId: typeof obj.projectId === 'string' ? obj.projectId : undefined,
        dateFrom: typeof obj.dateFrom === 'string' ? obj.dateFrom : undefined,
        dateTo: typeof obj.dateTo === 'string' ? obj.dateTo : undefined,
        currency: typeof obj.currency === 'string' ? obj.currency : undefined,
      },
      todayIso,
    );
  }

  throw new Error('KIMAI_UNSUPPORTED_OPERATION');
}

export async function serveKimaiTimesheetsScope(
  provider: NimiAppIntegrationProvider,
  readState: () => KimaiState,
  signal: AbortSignal,
  options: { readonly todayIso?: () => string } = {},
): Promise<void> {
  const target = await provider.registerProvider({
    integrationId: KIMAI_TIMESHEETS_INTEGRATION_ID,
    displayName: KIMAI_TIMESHEETS_DISPLAY_NAME,
    skill:
      'List unbilled billable timesheets from Kimai grouped by customer and project with hours, rates, and amounts ready for invoicing.',
    operations: [...KIMAI_TIMESHEETS_OPERATIONS],
  });

  try {
    while (!signal.aborted) {
      let batch;
      try {
        batch = await provider.pollProvider({ waitMs: 25000 });
      } catch {
        if (signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }

      for (const call of batch.calls) {
        if (signal.aborted) return;
        let resultJson = '';
        let errorCode = '';
        try {
          if (call.targetRef !== target.targetRef) {
            throw new Error('KIMAI_TARGET_MISMATCH');
          }
          const payload = dispatchKimaiTimesheetsOperation(
            readState,
            call.operation,
            call.inputJson,
            options.todayIso?.() ?? getTodayIso(),
          );
          resultJson = JSON.stringify(payload);
        } catch (cause) {
          resultJson = '';
          errorCode =
            cause instanceof Error && /^KIMAI_[A-Z_]+$/.test(cause.message)
              ? cause.message
              : 'KIMAI_OPERATION_FAILED';
        }
        if (!signal.aborted) {
          await provider
            .completeProvider({
              callId: call.callId,
              resultJson,
              errorCode,
            })
            .catch(() => undefined);
        }
      }
    }
  } finally {
    await provider
      .unregisterProvider({ targetRef: target.targetRef })
      .catch(() => undefined);
  }
}

function resolveIntegrationProviderFromScope(
  scope: NimiAppScope,
): NimiAppIntegrationProvider | null {
  const viaSdk = getLocalIntegrationProvider(scope.client);
  if (viaSdk) return viaSdk;

  const candidate = (
    scope.client as { integration?: Partial<NimiAppIntegrationProvider> }
  ).integration;
  if (
    candidate &&
    typeof candidate.registerProvider === 'function' &&
    typeof candidate.unregisterProvider === 'function' &&
    typeof candidate.pollProvider === 'function' &&
    typeof candidate.completeProvider === 'function'
  ) {
    return candidate as NimiAppIntegrationProvider;
  }
  return null;
}

/**
 * Passively attaches to `<nimi-shell>` and registers `io.github.nimiplatform.kimai.timesheets.v1`
 * whenever a connected Runtime scope is active. Unregisters cleanly on disconnect/revoke,
 * renders zero intrusive UI, and never opens Nimi Center automatically.
 */
export function attachKimaiTimesheetsProvider(
  options: {
    readonly shell?: NimiShellElement | null;
    readonly readState?: () => KimaiState;
  } = {},
): () => void {
  const readState = options.readState ?? loadKimaiState;
  let disposed = false;
  let activeController: AbortController | null = null;
  let activeScopeRef: NimiAppScope | null = null;
  let boundShell: NimiShellElement | null = null;

  const stopCurrent = (): void => {
    activeController?.abort();
    activeController = null;
    activeScopeRef = null;
  };

  const startForScope = (scope: NimiAppScope | null | undefined): void => {
    if (disposed) return;
    if (!scope || scope.signal.aborted) {
      stopCurrent();
      return;
    }
    if (activeScopeRef === scope) return;
    stopCurrent();

    const provider = resolveIntegrationProviderFromScope(scope);
    if (!provider) return;

    const controller = new AbortController();
    activeController = controller;
    activeScopeRef = scope;

    const onScopeAbort = () => controller.abort();
    scope.signal.addEventListener('abort', onScopeAbort, { once: true });

    void serveKimaiTimesheetsScope(provider, readState, controller.signal)
      .catch(() => {
        // Provider unavailable or integration.provide not active on this session.
      })
      .finally(() => {
        scope.signal.removeEventListener('abort', onScopeAbort);
        if (activeController === controller) {
          activeController = null;
          activeScopeRef = null;
        }
      });
  };

  const onScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<{ scope?: NimiAppScope | null }>).detail;
    startForScope(detail?.scope ?? null);
  };

  const onDisconnected = (): void => {
    stopCurrent();
  };

  const onRevoked = (): void => {
    stopCurrent();
  };

  const bind = (shell: NimiShellElement): void => {
    if (disposed || boundShell === shell) return;
    boundShell = shell;
    shell.addEventListener('nimi:scope-change', onScopeChange);
    shell.addEventListener('nimi:disconnected', onDisconnected);
    shell.addEventListener('nimi:revoked', onRevoked);
    startForScope(shell.scope);
  };

  const immediate = options.shell ?? getNimiShell();
  if (immediate) {
    bind(immediate);
  } else if (typeof document !== 'undefined') {
    void waitForNimiShell({ timeoutMs: 15_000 })
      .then((shell) => bind(shell))
      .catch(() => undefined);
  }

  return () => {
    disposed = true;
    stopCurrent();
    if (boundShell) {
      boundShell.removeEventListener('nimi:scope-change', onScopeChange);
      boundShell.removeEventListener('nimi:disconnected', onDisconnected);
      boundShell.removeEventListener('nimi:revoked', onRevoked);
      boundShell = null;
    }
  };
}
