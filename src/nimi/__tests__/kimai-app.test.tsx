import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { KIMAI_STORAGE_KEY } from '../../kimai/storage';
import {
  EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  EZBOOKKEEPING_RECORD_OPERATION,
} from '../ezbookkeeping-consumer';
import {
  getActiveNimiOperationCount,
  registerActiveNimiOperation,
  setRequireRuntimeOverride,
} from '../runtime';

describe('Kimai Nimi App UI, Stopwatch, AI Drawer, and Transient Disconnect Safety', () => {
  let shellEl: HTMLElement;

  beforeEach(() => {
    window.localStorage.clear();
    setRequireRuntimeOverride(null);
    shellEl = document.createElement('nimi-shell');
    shellEl.setAttribute('app-id', 'io.github.nimiplatform.kimai');
    document.body.appendChild(shellEl);
  });

  afterEach(() => {
    setRequireRuntimeOverride(null);
    shellEl.remove();
  });

  it('opens immediately in guest-preview with zero <nimi-model-pill> outside the AI drawer', () => {
    render(<App />);

    expect(screen.getByTestId('kimai-stopwatch-bar')).toBeInTheDocument();
    expect(screen.getByTestId('kimai-timesheet-table')).toBeInTheDocument();
    expect(document.querySelectorAll('nimi-model-pill')).toHaveLength(0);

    // Open on-demand AI drawer -> mounts the single <nimi-model-pill slot-id="billing_assistant" />
    fireEvent.click(screen.getByTestId('kimai-open-ai-btn'));
    expect(screen.getByTestId('kimai-ai-drawer')).toBeInTheDocument();
    const pills = document.querySelectorAll('nimi-model-pill');
    expect(pills).toHaveLength(1);
    expect(pills[0].getAttribute('slot-id')).toBe('billing_assistant');

    // Close drawer -> pill unmounts
    fireEvent.click(screen.getByTestId('kimai-ai-close-btn'));
    expect(document.querySelectorAll('nimi-model-pill')).toHaveLength(0);
  });

  it('runs the live stopwatch Start -> Stop & Log and persists new entries to localStorage', () => {
    render(<App />);
    const initialRows = screen.getAllByTestId(/^kimai-timesheet-row-/).length;

    fireEvent.change(screen.getByTestId('kimai-timer-description'), {
      target: { value: 'Live stopwatch billing verification' },
    });
    fireEvent.click(screen.getByTestId('kimai-timer-start-btn'));
    expect(screen.getByTestId('kimai-timer-stop-btn')).toBeInTheDocument();
    expect(screen.getByTestId('kimai-timer-discard-btn')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('kimai-timer-stop-btn'));
    expect(screen.getByTestId('kimai-timer-start-btn')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^kimai-timesheet-row-/).length).toBe(initialRows + 1);
    expect(screen.getByText('Live stopwatch billing verification')).toBeInTheDocument();

    const stored = window.localStorage.getItem(KIMAI_STORAGE_KEY);
    expect(stored).toContain('Live stopwatch billing verification');
  });

  it('NEVER clears local timesheets on transient nimi:scope-change({ scope: null, retained: true })', () => {
    render(<App />);
    const beforeCount = screen.getAllByTestId(/^kimai-timesheet-row-/).length;
    const cancelSpy = vi.fn();
    registerActiveNimiOperation(cancelSpy);
    expect(getActiveNimiOperationCount()).toBe(1);

    shellEl.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: { scope: null, retained: true, reason: 'transient-disconnect' },
      }),
    );

    // Active AI operation cancelled cleanly, but local timesheets remain completely intact
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(getActiveNimiOperationCount()).toBe(0);
    expect(screen.getAllByTestId(/^kimai-timesheet-row-/).length).toBe(beforeCount);
    expect(window.localStorage.getItem(KIMAI_STORAGE_KEY)).toBeTruthy();
  });

  it('triggers Record Income in ezBookkeeping via subtle button and shows confirmation', async () => {
    const invoke = vi.fn().mockResolvedValue({
      callId: 'c-1',
      status: 'completed',
      resultJson: JSON.stringify({
        ok: true,
        recordedAt: '2026-12-18T14:00:00.000Z',
        type: 'income',
        amount: 2643.75,
        currency: 'USD',
        accountId: 'acc-1',
        accountName: 'Studio Checking',
        categoryName: 'Freelance Income',
        comment: 'Kimai Freelance Income',
      }),
      errorCode: '',
    });

    const requireMock = vi.fn().mockResolvedValue({
      ok: true,
      scope: {
        signal: new AbortController().signal,
        client: {
          integration: {
            listCatalog: vi.fn().mockResolvedValue([
              {
                targetRef: 'ezb-target',
                integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
                available: true,
                permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
                operations: [{ name: EZBOOKKEEPING_RECORD_OPERATION }],
              },
            ]),
            invoke,
            getCall: vi.fn(),
          },
        },
      },
    });
    setRequireRuntimeOverride(requireMock);

    render(<App />);
    fireEvent.click(screen.getByTestId('kimai-send-ezbookkeeping-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('kimai-ezbookkeeping-feedback')).toHaveTextContent(
        'Studio Checking',
      );
    });

    const guardArg = requireMock.mock.calls[0][0] as Record<string, unknown>;
    expect(guardArg.feature).toBe('Record in ezBookkeeping');
    expect('action' in guardArg).toBe(false);
  });

  it('navigates across Weekly Calendar, Reports, Customers & Projects budgets, and Activities', () => {
    render(<App />);

    fireEvent.click(screen.getByTestId('kimai-nav-calendar'));
    expect(screen.getByTestId('kimai-weekly-grid')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('kimai-nav-reports'));
    expect(screen.getByTestId('kimai-reports-view')).toBeInTheDocument();
    expect(screen.getByTestId('kimai-report-utilization')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('kimai-nav-projects'));
    expect(screen.getByTestId('kimai-projects-view')).toBeInTheDocument();
    expect(screen.getByTestId('kimai-project-budget-proj-acme-auth')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('kimai-nav-activities'));
    expect(screen.getByTestId('kimai-activities-view')).toBeInTheDocument();
  });
});
