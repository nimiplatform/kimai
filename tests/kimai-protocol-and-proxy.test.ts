// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  encodeKimaiProxyBaseUrl,
  handleKimaiProxyRequest,
  INTERNAL_KIMAI_COMPANION_ORIGIN,
  KimaiConnectionStore,
  KimaiServerOriginAllowlist,
  verifyKimaiServerConnection,
  type KimaiSecretCipher,
} from '../src-electron/kimai-proxy';
import {
  KimaiTimesheetsCompanion,
  TIMESHEETS_LIST_UNBILLED_OP,
} from '../src-electron/kimai-timesheets-companion';
import {
  createKimaiTimesheet,
  deleteKimaiTimesheetConfirmed,
  startKimaiActiveTimer,
  stopKimaiActiveTimer,
  syncKimaiWorkspace,
} from '../src/kimai/api';
import type { TimesheetEntry } from '../src/kimai/types';
import {
  KIMAI_UNVERIFIED_LEDGER_ERROR_CODE,
  recordIncomeInEzBookkeeping,
} from '../src/nimi/ezbookkeeping-consumer';
import {
  startIsolatedKimaiTestServer,
  type StartedKimaiTestServer,
} from './kimai-test-server';

function createMockCipher(available = true): KimaiSecretCipher {
  return {
    isAvailable: () => available,
    encrypt: (plain) => `enc:${Buffer.from(plain, 'utf8').toString('base64')}`,
    decrypt: (cipher) => Buffer.from(cipher.slice(4), 'base64').toString('utf8'),
  };
}

describe('Kimai 2 REST API Protocol, safeStorage, Safety Guard & Zero-Demo Ledger Isolation', () => {
  let server: StartedKimaiTestServer | null = null;
  let tempDir: string | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it('encrypts API token with safeStorage, supports session-only fallback, and purges legacy plaintext', async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'kimai-store-'));
    const connPath = path.join(tempDir, 'connection.json');
    const allowPath = path.join(tempDir, 'proxy-allowlist.json');
    const allowlist = new KimaiServerOriginAllowlist(allowPath);
    const store = new KimaiConnectionStore(connPath, allowlist, createMockCipher(true));

    await store.save({
      serverUrl: 'http://127.0.0.1:8001/api',
      apiToken: 'super_secret_kimai_token',
      authMode: 'bearer',
    });
    const disk = await readFile(connPath, 'utf8');
    expect(disk).not.toContain('super_secret_kimai_token');
    expect(disk).toContain('apiTokenEncrypted');

    const reloaded = new KimaiConnectionStore(connPath, allowlist, createMockCipher(true));
    expect((await reloaded.load())?.apiToken).toBe('super_secret_kimai_token');

    await writeFile(
      connPath,
      JSON.stringify({ serverUrl: 'http://127.0.0.1:8001', apiToken: 'plaintext_leak' }),
      'utf8',
    );
    const purgeStore = new KimaiConnectionStore(connPath, allowlist, createMockCipher(true));
    expect(await purgeStore.load()).toBeNull();
    expect(purgeStore.getReconnectHint()?.reason).toBe('legacy-plaintext-purged');
    expect(await readFile(connPath, 'utf8')).not.toContain('plaintext_leak');
  });

  it('authenticates Bearer & legacy headers, runs live timer start/stop/CRUD, and enforces zero-demo-to-ledger isolation', async () => {
    server = await startIsolatedKimaiTestServer();

    // Verify Bearer auth
    const verifiedBearer = await verifyKimaiServerConnection({
      serverUrl: server.baseUrl,
      apiToken: server.bearerToken,
      authMode: 'bearer',
    });
    expect(verifiedBearer.healthy).toBe(true);
    expect(verifiedBearer.serverVersion).toBe('2.25.0');
    expect(verifiedBearer.username).toBe('dev-consultant');

    // Verify legacy X-AUTH-USER / X-AUTH-TOKEN auth
    const verifiedLegacy = await verifyKimaiServerConnection({
      serverUrl: server.baseUrl,
      apiToken: server.legacyToken,
      authMode: 'legacy-headers',
      username: server.legacyUser,
    });
    expect(verifiedLegacy.healthy).toBe(true);

    // Invalid token rejected with 401
    await expect(
      verifyKimaiServerConnection({
        serverUrl: server.baseUrl,
        apiToken: 'wrong-token',
      }),
    ).rejects.toThrow(/401/u);

    const allowlist = new KimaiServerOriginAllowlist(null, [server.baseUrl]);
    const store = new KimaiConnectionStore(null, allowlist, createMockCipher(true));
    await store.save({
      serverUrl: server.baseUrl,
      serverLabel: verifiedBearer.serverLabel,
      serverVersion: verifiedBearer.serverVersion,
      username: verifiedBearer.username,
      apiToken: server.bearerToken,
      authMode: 'bearer',
    });

    const rendererOrigin = INTERNAL_KIMAI_COMPANION_ORIGIN;
    const proxyBaseUrl = encodeKimaiProxyBaseUrl(server.baseUrl, rendererOrigin);
    const proxyFetch: typeof fetch = (input, init) => {
      const req = new Request(input instanceof Request ? input : String(input), {
        ...init,
        headers: {
          ...Object.fromEntries(new Headers(init?.headers).entries()),
          origin: rendererOrigin,
        },
      });
      return handleKimaiProxyRequest(req, {
        allowlist,
        getActiveAuthHeaders: (origin) => store.getAuthHeadersForOrigin(origin),
        getActiveServerBasePath: (origin) => store.getBasePathnameForOrigin(origin),
        rendererOrigin,
      });
    };

    // 1. Sync live customers, projects, activities, timesheets
    const synced = await syncKimaiWorkspace(proxyBaseUrl, verifiedBearer.serverOrigin, proxyFetch);
    expect(synced.customers[0]?.name).toBe('Real Client GmbH');
    expect(synced.projects[0]?.name).toBe('Platform Migration');
    expect(synced.timesheets[0]?.verifiedFromServer).toBe(true);
    expect(synced.timesheets[0]?.sourceOrigin).toBe(verifiedBearer.serverOrigin);

    const projectMap = new Map(synced.projects.map((p) => [p.id, p]));

    // 2. Start & stop real active timer via POST /api/timesheets -> PATCH /api/timesheets/{id}/stop
    const started = await startKimaiActiveTimer(
      proxyBaseUrl,
      verifiedBearer.serverOrigin,
      {
        projectId: '21',
        activityId: '31',
        description: 'Live protocol timer test',
        billable: true,
      },
      projectMap,
      proxyFetch,
    );
    expect(started.serverTimesheetId).toBeGreaterThan(500);

    const stopped = await stopKimaiActiveTimer(
      proxyBaseUrl,
      verifiedBearer.serverOrigin,
      started.serverTimesheetId!,
      projectMap,
      proxyFetch,
    );
    expect(stopped.verifiedFromServer).toBe(true);
    expect(stopped.durationSeconds).toBe(1800);

    // 3. Create & guarded-delete timesheet
    const manual = await createKimaiTimesheet(
      proxyBaseUrl,
      verifiedBearer.serverOrigin,
      {
        customerId: '11',
        projectId: '21',
        activityId: '31',
        date: '2026-12-23',
        startTime: '10:00',
        endTime: '11:00',
        durationSeconds: 3600,
        description: 'Manual logged session',
        tags: ['api'],
        billable: true,
        exported: false,
        hourlyRateOverride: 150,
      },
      projectMap,
      proxyFetch,
    );
    expect(manual.verifiedFromServer).toBe(true);

    // Delete WITHOUT confirmation header is BLOCKED (403)
    const unconfirmedDelete = await proxyFetch(`${proxyBaseUrl}/api/timesheets/${manual.serverId}`, {
      method: 'DELETE',
    });
    expect(unconfirmedDelete.status).toBe(403);

    // Administrative /api/users write is ALWAYS BLOCKED (403)
    const adminMutation = await proxyFetch(`${proxyBaseUrl}/api/users`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'attacker' }),
    });
    expect(adminMutation.status).toBe(403);

    // Confirmed delete succeeds
    await deleteKimaiTimesheetConfirmed(proxyBaseUrl, manual.serverId!, proxyFetch);

    // 4. SECURITY PRIORITY: Strict Real-Server-Only Verified Ledger Export Guard (ezBookkeeping)
    const runtimeSpy = vi.fn();

    // 4a. Disconnected -> BLOCKED BEFORE runtime call
    const blockedDisconnected = await recordIncomeInEzBookkeeping({
      amount: 375,
      currency: 'EUR',
      comment: 'Should not reach ezBookkeeping',
      verifiedServer: null,
      sourceEntries: [synced.timesheets[0]!],
      requireRuntimeFn: runtimeSpy,
    });
    expect(blockedDisconnected.status).toBe('blocked-unverified');
    if (blockedDisconnected.status === 'blocked-unverified') {
      expect(blockedDisconnected.code).toBe(KIMAI_UNVERIFIED_LEDGER_ERROR_CODE);
    }

    // 4b. Unverified/synthetic entry -> BLOCKED BEFORE runtime call
    const syntheticEntry: TimesheetEntry = {
      ...synced.timesheets[0]!,
      id: 'fake-demo-1',
      serverId: undefined,
      verifiedFromServer: false,
    };
    const blockedSynthetic = await recordIncomeInEzBookkeeping({
      amount: 375,
      currency: 'EUR',
      comment: 'Fake demo entry',
      verifiedServer: {
        sourceKind: 'live-kimai-server',
        serverOrigin: verifiedBearer.serverOrigin,
        serverLabel: verifiedBearer.serverLabel,
        serverVersion: verifiedBearer.serverVersion,
      },
      sourceEntries: [syntheticEntry],
      requireRuntimeFn: runtimeSpy,
    });
    expect(blockedSynthetic.status).toBe('blocked-unverified');

    // 4c. Cross-origin spoofed entry -> BLOCKED BEFORE runtime call
    const spoofedOriginEntry: TimesheetEntry = {
      ...synced.timesheets[0]!,
      sourceOrigin: 'https://other-server.example',
    };
    const blockedSpoofed = await recordIncomeInEzBookkeeping({
      amount: 375,
      currency: 'EUR',
      comment: 'Wrong origin',
      verifiedServer: {
        sourceKind: 'live-kimai-server',
        serverOrigin: verifiedBearer.serverOrigin,
        serverLabel: verifiedBearer.serverLabel,
        serverVersion: verifiedBearer.serverVersion,
      },
      sourceEntries: [spoofedOriginEntry],
      requireRuntimeFn: runtimeSpy,
    });
    expect(blockedSpoofed.status).toBe('blocked-unverified');

    // Confirm NONE of the blocked attempts ever invoked Nimi Runtime!
    expect(runtimeSpy).not.toHaveBeenCalled();

    // 4d. Verified live-server entry -> PERMITTED and stamps provenance!
    let capturedPayload = '';
    const okLedger = await recordIncomeInEzBookkeeping({
      amount: 375,
      currency: 'EUR',
      comment: 'Real Client GmbH verified billable hours',
      verifiedServer: {
        sourceKind: 'live-kimai-server',
        serverOrigin: verifiedBearer.serverOrigin,
        serverLabel: verifiedBearer.serverLabel,
        serverVersion: verifiedBearer.serverVersion,
      },
      sourceEntries: [synced.timesheets[0]!],
      requireRuntimeFn: async () =>
        ({
          ok: true,
          scope: {
            signal: new AbortController().signal,
            client: {
              integration: {
                listCatalog: async () => [
                  {
                    targetRef: 'ez-target',
                    integrationId: 'io.github.nimiplatform.ezbookkeeping.ledger.v1',
                    available: true,
                    permittedOperations: ['ledger.record_transaction'],
                    operations: [{ name: 'ledger.record_transaction' }],
                  },
                ],
                invoke: async (arg: { inputJson: string }) => {
                  capturedPayload = arg.inputJson;
                  return {
                    callId: 'c1',
                    status: 'completed',
                    resultJson: JSON.stringify({
                      ok: true,
                      recordedAt: '2026-12-23T00:00:00Z',
                      type: 'income',
                      amount: 375,
                      currency: 'EUR',
                      accountId: 'acc-1',
                      accountName: 'Business Checking',
                      categoryName: 'Consulting',
                      comment: 'Real Client GmbH verified billable hours',
                    }),
                  };
                },
                getCall: async () => ({ status: 'completed' }),
              },
            },
          },
        }) as never,
    });
    expect(okLedger.status).toBe('completed');
    const sent = JSON.parse(capturedPayload) as Record<string, unknown>;
    expect(sent.sourceServerOrigin).toBe(verifiedBearer.serverOrigin);
    expect(sent.verifiedServerRecordIds).toEqual([500]);

    // 5. Main-process KimaiTimesheetsCompanion provider: live only, fails closed when disconnected
    const companion = new KimaiTimesheetsCompanion(
      {
        registerProvider: async () => ({ targetRef: 't-kimai' }),
        pollProvider: async () => ({ calls: [], canceledCallIds: [] }),
        completeProvider: async () => undefined,
        unregisterProvider: async () => undefined,
      } as never,
      store,
      allowlist,
    );

    const unbilled = await companion.executeOperation(
      TIMESHEETS_LIST_UNBILLED_OP,
      '{}',
      new AbortController().signal,
    );
    expect(unbilled.verifiedFromServer).toBe(true);
    expect(unbilled.serverOrigin).toBe(verifiedBearer.serverOrigin);
    expect((unbilled.entries as unknown[]).length).toBeGreaterThanOrEqual(1);

    await store.clear();
    await expect(
      companion.executeOperation(
        TIMESHEETS_LIST_UNBILLED_OP,
        '{}',
        new AbortController().signal,
      ),
    ).rejects.toThrow('KIMAI_NOT_CONNECTED');
  });
});
