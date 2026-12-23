import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import type { NimiIntegrationProviderCall } from '@nimiplatform/sdk/app';
import {
  encodeKimaiProxyBaseUrl,
  handleKimaiProxyRequest,
  INTERNAL_KIMAI_COMPANION_ORIGIN,
  type KimaiConnectionStore,
  type KimaiServerOriginAllowlist,
} from './kimai-proxy.js';

export type KimaiTimesheetsIntegrationClient = Pick<
  NimiElectronAppBusinessServices['integration'],
  'registerProvider' | 'pollProvider' | 'completeProvider' | 'unregisterProvider'
>;

export const KIMAI_TIMESHEETS_INTEGRATION_ID = 'io.github.nimiplatform.kimai.timesheets.v1';
export const KIMAI_TIMESHEETS_DISPLAY_NAME = 'Kimai · Verified Live Server Timesheets';
export const TIMESHEETS_LIST_UNBILLED_OP = 'timesheets.list_unbilled';

export const KIMAI_TIMESHEETS_OPERATIONS = [
  {
    name: TIMESHEETS_LIST_UNBILLED_OP,
    displayName: 'List unbilled Kimai server timesheets',
    description:
      'Reads strictly verified, unbilled, billable timesheet entries directly from the connected Kimai 2 server via GET /api/timesheets?exported=0&billable=1. Fails closed when disconnected so zero synthetic or demo entries can ever be emitted.',
    effect: 'read' as const,
    supportsCancel: false,
    retryPolicy: 'none' as const,
    inputSchemaJson: JSON.stringify({
      type: 'object',
      properties: {
        customerId: { type: 'integer', minimum: 1 },
        projectId: { type: 'integer', minimum: 1 },
        size: { type: 'integer', minimum: 1, maximum: 100 },
      },
      required: [],
      additionalProperties: false,
    }),
    outputSchemaJson: JSON.stringify({ type: 'object' }),
  },
] as const;

export type KimaiTimesheetsOperationName = (typeof KIMAI_TIMESHEETS_OPERATIONS)[number]['name'];
const OPERATION_NAMES = new Set<string>(KIMAI_TIMESHEETS_OPERATIONS.map((op) => op.name));

export class KimaiTimesheetsCompanion {
  private readonly lifetime = new AbortController();
  private target?: string;
  private readonly active = new Map<string, AbortController>();

  constructor(
    private readonly integration: KimaiTimesheetsIntegrationClient,
    private readonly connectionStore: KimaiConnectionStore,
    private readonly allowlist: KimaiServerOriginAllowlist,
    private readonly fetchImpl?: typeof fetch,
  ) {}

  getTargetRef(): string | undefined {
    return this.target;
  }

  async serve(): Promise<void> {
    const registration = await this.integration.registerProvider({
      integrationId: KIMAI_TIMESHEETS_INTEGRATION_ID,
      displayName: KIMAI_TIMESHEETS_DISPLAY_NAME,
      operations: [...KIMAI_TIMESHEETS_OPERATIONS],
      skill:
        'Reads strictly real, unbilled, billable timesheet entries directly from the connected Kimai 2 server. Fails closed when disconnected; zero demo or local fallback data.',
    });
    this.target = registration.targetRef;

    try {
      while (!this.lifetime.signal.aborted) {
        const batch = await this.integration.pollProvider({ waitMs: 25_000 });
        if (this.lifetime.signal.aborted) break;
        for (const canceledId of batch.canceledCallIds) {
          this.active.get(canceledId)?.abort();
        }
        for (const call of batch.calls) {
          void this.handleCall(call).catch(() => undefined);
        }
      }
    } finally {
      this.stop();
      if (this.target) {
        try {
          await this.integration.unregisterProvider({ targetRef: this.target });
        } catch {
          // Ignore teardown error.
        }
      }
    }
  }

  stop(): void {
    this.lifetime.abort();
    for (const c of this.active.values()) c.abort();
  }

  async executeOperation(
    operation: KimaiTimesheetsOperationName,
    rawInputJson: string,
    signal: AbortSignal,
  ): Promise<Record<string, unknown>> {
    signal.throwIfAborted();
    if (operation !== TIMESHEETS_LIST_UNBILLED_OP) {
      throw new Error('KIMAI_OPERATION_UNAVAILABLE');
    }

    const profile = this.connectionStore.get();
    if (!profile) {
      throw new Error('KIMAI_NOT_CONNECTED');
    }

    let input: Record<string, unknown> = {};
    if (rawInputJson.trim()) {
      const parsed = JSON.parse(rawInputJson) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('KIMAI_INVALID_INPUT');
      }
      input = parsed as Record<string, unknown>;
    }

    const params = new URLSearchParams({
      exported: '0',
      billable: '1',
      full: 'true',
      size: '100',
    });
    if (typeof input.customerId === 'number' && Number.isSafeInteger(input.customerId) && input.customerId > 0) {
      params.set('customer', String(input.customerId));
    }
    if (typeof input.projectId === 'number' && Number.isSafeInteger(input.projectId) && input.projectId > 0) {
      params.set('project', String(input.projectId));
    }
    if (typeof input.size === 'number' && Number.isSafeInteger(input.size) && input.size >= 1 && input.size <= 100) {
      params.set('size', String(input.size));
    }

    const proxyBase = encodeKimaiProxyBaseUrl(profile.serverUrl, INTERNAL_KIMAI_COMPANION_ORIGIN);
    const req = new Request(`${proxyBase}/api/timesheets?${params.toString()}`, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        origin: INTERNAL_KIMAI_COMPANION_ORIGIN,
      },
      signal,
    });

    const resp = await handleKimaiProxyRequest(req, {
      allowlist: this.allowlist,
      fetchImpl: this.fetchImpl,
      getActiveAuthHeaders: (origin) => this.connectionStore.getAuthHeadersForOrigin(origin),
      getActiveServerBasePath: (origin) => this.connectionStore.getBasePathnameForOrigin(origin),
      rendererOrigin: INTERNAL_KIMAI_COMPANION_ORIGIN,
      signal,
      timeoutMs: 15_000,
    });
    if (!resp.ok) {
      throw new Error(`KIMAI_UPSTREAM_${resp.status}`);
    }

    const rawList = (await resp.json()) as unknown;
    const rows = Array.isArray(rawList) ? rawList : [];
    const entries = rows
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .filter((item) => item.billable !== false && item.exported !== true && typeof item.end === 'string' && item.end.length > 0)
      .map((item) => {
        const durationSeconds =
          typeof item.duration === 'number' && Number.isFinite(item.duration) ? item.duration : 0;
        const rate = typeof item.rate === 'number' && Number.isFinite(item.rate) ? item.rate : 0;
        const projectObj =
          item.project && typeof item.project === 'object'
            ? (item.project as Record<string, unknown>)
            : null;
        const customerObj =
          projectObj?.customer && typeof projectObj.customer === 'object'
            ? (projectObj.customer as Record<string, unknown>)
            : null;
        const activityObj =
          item.activity && typeof item.activity === 'object'
            ? (item.activity as Record<string, unknown>)
            : null;
        return {
          serverId: typeof item.id === 'number' ? item.id : null,
          verifiedFromServer: true,
          sourceServerOrigin: profile.serverOrigin,
          begin: typeof item.begin === 'string' ? item.begin : '',
          end: typeof item.end === 'string' ? item.end : '',
          durationSeconds,
          hours: Math.round((durationSeconds / 3600) * 100) / 100,
          amount: Math.round(rate * 100) / 100,
          currency:
            typeof customerObj?.currency === 'string' && customerObj.currency
              ? customerObj.currency
              : 'USD',
          customerName: typeof customerObj?.name === 'string' ? customerObj.name : '',
          projectName: typeof projectObj?.name === 'string' ? projectObj.name : '',
          activityName: typeof activityObj?.name === 'string' ? activityObj.name : '',
          description: typeof item.description === 'string' ? item.description : '',
        };
      });

    return {
      verifiedFromServer: true,
      serverOrigin: profile.serverOrigin,
      serverLabel: profile.serverLabel,
      count: entries.length,
      entries,
    };
  }

  private async handleCall(call: NimiIntegrationProviderCall): Promise<void> {
    const controller = new AbortController();
    this.active.set(call.callId, controller);
    try {
      let resultJson = '';
      let errorCode = '';
      try {
        if (call.targetRef !== this.target || !call.consumerRef || !OPERATION_NAMES.has(call.operation)) {
          throw new Error('KIMAI_OPERATION_UNAVAILABLE');
        }
        resultJson = JSON.stringify(
          await this.executeOperation(
            call.operation as KimaiTimesheetsOperationName,
            call.inputJson,
            controller.signal,
          ),
        );
      } catch (error) {
        errorCode =
          error instanceof Error && /^KIMAI_[A-Z0-9_]+$/u.test(error.message)
            ? error.message
            : 'KIMAI_REQUEST_FAILED';
      }
      if (controller.signal.aborted || this.lifetime.signal.aborted) return;
      await this.integration.completeProvider({
        callId: call.callId,
        resultJson,
        errorCode,
      });
    } finally {
      this.active.delete(call.callId);
    }
  }
}
