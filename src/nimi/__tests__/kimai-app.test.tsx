import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import {
  advanceAccountEpoch,
  createPassiveNimiLifecycleController,
  getAccountEpoch,
} from '../runtime';

describe('Kimai Companion UI & App Shell 0.28.0 Lifecycle', () => {
  afterEach(() => {
    delete window.kimaiNimiHost;
  });

  it('starts honestly disconnected with ZERO fake demo customers or timesheets', async () => {
    window.kimaiNimiHost = {
      getConnection: vi.fn().mockResolvedValue(null),
      getReconnectHint: vi.fn().mockResolvedValue(null),
      testConnection: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
      openExternal: vi.fn(),
    };

    render(<App />);
    expect(await screen.findByText('Kimai Companion')).toBeInTheDocument();
    expect(screen.getByTestId('kimai-connect-url')).toBeInTheDocument();
    expect(screen.queryByText(/Acme Cloud Systems/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Nordic FinTech Lab/i)).not.toBeInTheDocument();
  });

  it('loads real server data when connected and renders live timesheets', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('/api/customers')) {
        return Response.json([
          { id: 11, name: 'Connected Corp', currency: 'USD', hourlyRate: 150, visible: true },
        ]);
      }
      if (url.includes('/api/projects')) {
        return Response.json([
          { id: 21, customer: 11, name: 'Core API', hourlyRate: 150, visible: true },
        ]);
      }
      if (url.includes('/api/activities')) {
        return Response.json([
          { id: 31, project: null, name: 'Development', billable: true, visible: true },
        ]);
      }
      if (url.includes('/api/timesheets/active')) {
        return Response.json([]);
      }
      if (url.includes('/api/timesheets')) {
        return Response.json([
          {
            id: 900,
            project: { id: 21, name: 'Core API', customer: { id: 11, name: 'Connected Corp', currency: 'USD' } },
            activity: { id: 31, name: 'Development' },
            begin: '2026-12-23T09:00:00Z',
            end: '2026-12-23T11:00:00Z',
            duration: 7200,
            description: 'Live server timesheet row',
            rate: 300,
            hourlyRate: 150,
            billable: true,
            exported: false,
            tags: [],
          },
        ]);
      }
      return Response.json([]);
    });

    window.kimaiNimiHost = {
      getConnection: vi.fn().mockResolvedValue({
        serverUrl: 'http://127.0.0.1:8001',
        serverOrigin: 'http://127.0.0.1:8001',
        serverLabel: '127.0.0.1:8001',
        serverVersion: '2.25.0',
        username: 'dev',
        userDisplayName: 'Dev User',
        userId: 7,
        authMode: 'bearer',
        connectedAt: '2026-12-23T00:00:00Z',
        sessionOnly: false,
        proxyBaseUrl: 'https://kimai.invalid/_kimai_proxy/http/127.0.0.1:8001',
      }),
      getReconnectHint: vi.fn().mockResolvedValue(null),
      testConnection: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn().mockResolvedValue({ ok: true }),
      openExternal: vi.fn(),
    };

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText('Live server timesheet row')).toBeInTheDocument();
    });

    fetchSpy.mockRestore();
  });

  it('implements Shell 0.28.0 hard-cut lifecycle: view===null is NOT revocation; revocation/switch advances epoch', () => {
    const events: string[] = [];
    const target = new EventTarget();
    const fakeShell = Object.assign(target, {
      snapshot: {
        revoked: false,
        identity: { status: 'signed-in', viewKey: 'view-1' },
        view: { viewKey: 'view-1', scope: { signal: new AbortController().signal } },
      },
    });
    const epoch0 = getAccountEpoch();
    const ctrl = createPassiveNimiLifecycleController({
      shell: fakeShell as never,
      onTransientDisconnect: () => events.push('transient'),
      onAccountSessionCleared: (r) => events.push(`cleared:${r}`),
    });

    (fakeShell as { snapshot: unknown }).snapshot = {
      revoked: false,
      identity: { status: 'signed-in', viewKey: 'view-1' },
      view: null,
    };
    target.dispatchEvent(new Event('nimi:state-change'));
    expect(ctrl.isRevocationLatched()).toBe(false);
    expect(events).toEqual(['transient']);
    expect(getAccountEpoch()).toBe(epoch0);

    (fakeShell as { snapshot: unknown }).snapshot = {
      revoked: true,
      identity: { status: 'signed-out' },
      view: null,
      issue: { reasonCode: 'REVOKED' },
    };
    target.dispatchEvent(new Event('nimi:state-change'));
    expect(ctrl.isRevocationLatched()).toBe(true);
    expect(events).toContain('cleared:revoked');
    expect(getAccountEpoch()).toBe(epoch0 + 1);

    ctrl.dispose();
    advanceAccountEpoch();
  });
});
