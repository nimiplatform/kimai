import { describe, expect, it } from 'vitest';
import {
  computeEntryRevenue,
  computeProjectBudgetStatus,
  computeReportSummary,
  computeWeeklyGrid,
  DEFAULT_TIMESHEET_FILTER,
  exportTimesheetsToCsv,
  exportTimesheetsToJson,
  filterTimesheets,
  formatDurationHMS,
  resolveHourlyRate,
} from '../calculations';
import { createStarterState } from '../starterData';
import type { TimesheetEntry } from '../types';

describe('Kimai billable rate, budget burn, grid, and export calculations', () => {
  it('resolves hourly rates using authentic Kimai precedence (Entry > Activity > Project > Customer > Default)', () => {
    const state = createStarterState('2026-12-16');
    const customer = state.customers.find((c) => c.id === 'cust-acme')!; // 145
    const projectWithRate = state.projects.find((p) => p.id === 'proj-acme-auth')!; // 150
    const projectInheriting = state.projects.find((p) => p.id === 'proj-acme-obs')!; // null
    const globalAct = state.activities.find((a) => a.id === 'act-eng')!; // null
    const pricedAct = { ...globalAct, hourlyRate: 175 };

    // 1. Entry override wins
    expect(
      resolveHourlyRate({ hourlyRateOverride: 210 }, customer, projectWithRate, pricedAct, 100),
    ).toBe(210);
    // 2. Activity rate beats project & customer
    expect(
      resolveHourlyRate({ hourlyRateOverride: null }, customer, projectWithRate, pricedAct, 100),
    ).toBe(175);
    // 3. Project rate beats customer
    expect(
      resolveHourlyRate({ hourlyRateOverride: null }, customer, projectWithRate, globalAct, 100),
    ).toBe(150);
    // 4. Customer rate when project & activity are null
    expect(
      resolveHourlyRate({ hourlyRateOverride: null }, customer, projectInheriting, globalAct, 100),
    ).toBe(145);
    // 5. Workspace default fallback
    expect(
      resolveHourlyRate({ hourlyRateOverride: null }, undefined, undefined, undefined, 135),
    ).toBe(135);
  });

  it('computes billable entry revenue accurately and zeroes non-billable entries', () => {
    const state = createStarterState('2026-12-16');
    const billableEntry: TimesheetEntry = {
      id: 'ts-test-1',
      customerId: 'cust-acme',
      projectId: 'proj-acme-auth', // $150/hr
      activityId: 'act-eng',
      date: '2026-12-16',
      startTime: '09:00',
      endTime: '11:45',
      durationSeconds: 9900, // 2.75 hours
      description: 'Gateway hardening',
      tags: ['auth'],
      billable: true,
      exported: false,
      hourlyRateOverride: null,
      createdAt: '2026-12-16T11:45:00.000Z',
    };

    const rev = computeEntryRevenue(billableEntry, state);
    expect(rev).toEqual({ hourlyRate: 150, currency: 'USD', amount: 412.5 });

    const nonBillable = computeEntryRevenue({ ...billableEntry, billable: false }, state);
    expect(nonBillable).toEqual({ hourlyRate: 150, currency: 'USD', amount: 0 });
  });

  it('computes hours & money budget burn and classifies ok / warning / over / none health states', () => {
    const state = createStarterState('2026-12-16');

    // Acme API Auth: 4 + 3.5 + 3.5 + 1 + 2.5 = 14.5h out of 24h (60.42%) -> ok
    const acmeAuth = state.projects.find((p) => p.id === 'proj-acme-auth')!;
    const acmeStatus = computeProjectBudgetStatus(acmeAuth, state);
    expect(acmeStatus.hoursUsed).toBe(14.5);
    expect(acmeStatus.hoursBudget).toBe(24);
    expect(acmeStatus.hoursPct).toBeCloseTo(60.42, 1);
    expect(acmeStatus.hoursHealth).toBe('ok');
    expect(acmeStatus.moneyUsed).toBe(2175);
    expect(acmeStatus.moneyBudget).toBe(3600);
    expect(acmeStatus.moneyHealth).toBe('ok');

    // Nordic Checkout DS: 4 + 4.5 + 3.5 = 12h out of 14h (85.71%) -> warning (>= 80%)
    const nordicDs = state.projects.find((p) => p.id === 'proj-nordic-ds')!;
    const nordicStatus = computeProjectBudgetStatus(nordicDs, state);
    expect(nordicStatus.hoursUsed).toBe(12);
    expect(nordicStatus.hoursHealth).toBe('warning');
    expect(nordicStatus.moneyUsed).toBe(1620);
    expect(nordicStatus.moneyHealth).toBe('warning');
    expect(nordicStatus.currency).toBe('EUR');

    // Solstice Brand Refresh: 4.5 + 4.25 = 8.75h out of 8h (109.38%) -> over (> 100%)
    const solstice = state.projects.find((p) => p.id === 'proj-solstice-brand')!;
    const solsticeStatus = computeProjectBudgetStatus(solstice, state);
    expect(solsticeStatus.hoursUsed).toBe(8.75);
    expect(solsticeStatus.hoursHealth).toBe('over');
    expect(solsticeStatus.hoursRemaining).toBe(-0.75);
    expect(solsticeStatus.moneyUsed).toBe(1050);
    expect(solsticeStatus.moneyHealth).toBe('over');

    // Internal ops: no budgets -> none
    const internal = state.projects.find((p) => p.id === 'proj-internal-ops')!;
    const internalStatus = computeProjectBudgetStatus(internal, state);
    expect(internalStatus.hoursHealth).toBe('none');
    expect(internalStatus.moneyHealth).toBe('none');
  });

  it('computes weekly project grid and billable utilization summary accurately', () => {
    const state = createStarterState('2026-12-16');
    const grid = computeWeeklyGrid(state, '2026-12-14'); // Mon Dec 14, 2026
    expect(grid.weekDates).toHaveLength(7);
    expect(grid.weekDates[0]).toBe('2026-12-14');
    expect(grid.weekDates[6]).toBe('2026-12-20');

    // Current week entries: Mon 3.5+1=4.5, Tue 4.5+4.5=9, Wed 3.75+4.25=8, Thu 3.5+2.5=6, Fri 1.5 (non-billable)
    expect(grid.totalSeconds).toBe(29 * 3600);
    expect(grid.billableSeconds).toBe(27.5 * 3600);
    expect(grid.nonBillableSeconds).toBe(1.5 * 3600);

    const report = computeReportSummary(state.timesheets, state);
    expect(report.totalHours).toBe(40.5);
    expect(report.billableHours).toBe(39);
    expect(report.nonBillableHours).toBe(1.5);
    expect(report.utilizationPct).toBeCloseTo(96.3, 1);
    expect(report.byCurrency).toHaveLength(2); // USD and EUR
  });

  it('filters timesheets by customer, billable, exported, date range, and search query', () => {
    const state = createStarterState('2026-12-16');
    const unbilledAcme = filterTimesheets(
      state.timesheets,
      {
        ...DEFAULT_TIMESHEET_FILTER,
        customerId: 'cust-acme',
        billable: 'billable',
        exported: 'unbilled',
      },
      state,
    );
    expect(unbilledAcme.length).toBe(4);
    expect(unbilledAcme.every((e) => e.customerId === 'cust-acme' && e.billable && !e.exported)).toBe(
      true,
    );

    const searchHits = filterTimesheets(
      state.timesheets,
      { ...DEFAULT_TIMESHEET_FILTER, search: 'storybook' },
      state,
    );
    expect(searchHits).toHaveLength(1);
    expect(searchHits[0].id).toBe('ts-010');
  });

  it('exports RFC 4180 escaped CSV and structured JSON snapshots', () => {
    const state = createStarterState('2026-12-16');
    const specialEntry: TimesheetEntry = {
      ...state.timesheets[3],
      description: 'Fixed "OAuth2", refresh, and token\nrotation',
    };
    const csv = exportTimesheetsToCsv([specialEntry], state);
    const lines = csv.split('\r\n');
    expect(lines[0]).toContain('Date,Start,End,Duration (h)');
    expect(csv).toContain('"Fixed ""OAuth2"", refresh, and token\nrotation"');
    expect(csv).toContain('3.50');
    expect(csv).toContain('525.00');

    const json = JSON.parse(exportTimesheetsToJson([specialEntry], state)) as {
      entryCount: number;
      entries: Array<{ amount: number; hourlyRate: number; currency: string }>;
    };
    expect(json.entryCount).toBe(1);
    expect(json.entries[0].hourlyRate).toBe(150);
    expect(json.entries[0].amount).toBe(525);
    expect(json.entries[0].currency).toBe('USD');
    expect(formatDurationHMS(3661)).toBe('01:01:01');
  });
});
