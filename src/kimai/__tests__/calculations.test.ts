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
import type { KimaiState, TimesheetEntry } from '../types';

function createFixtureState(): KimaiState {
  return {
    version: 1,
    customers: [
      {
        id: '11',
        serverId: 11,
        name: 'Fixture Client',
        company: 'Fixture Co',
        contactEmail: 'client@fixture.example',
        currency: 'USD',
        hourlyRate: 145,
        color: '#206bc4',
        visible: true,
        comment: '',
      },
    ],
    projects: [
      {
        id: '21',
        serverId: 21,
        customerId: '11',
        name: 'API Auth',
        orderNumber: 'PO-1',
        hourlyRate: 150,
        timeBudgetHours: 10,
        moneyBudget: 1500,
        color: '#2fb344',
        visible: true,
        comment: '',
      },
      {
        id: '22',
        serverId: 22,
        customerId: '11',
        name: 'Observability',
        orderNumber: '',
        hourlyRate: null,
        timeBudgetHours: null,
        moneyBudget: null,
        color: '#4263eb',
        visible: true,
        comment: '',
      },
    ],
    activities: [
      {
        id: '31',
        serverId: 31,
        projectId: null,
        name: 'Engineering',
        hourlyRate: null,
        billableDefault: true,
        color: '#206bc4',
        visible: true,
        comment: '',
      },
    ],
    timesheets: [
      {
        id: '501',
        serverId: 501,
        sourceOrigin: 'http://127.0.0.1:8001',
        verifiedFromServer: true,
        customerId: '11',
        projectId: '21',
        activityId: '31',
        date: '2026-12-16',
        startTime: '09:00',
        endTime: '17:30',
        durationSeconds: 30600, // 8.5h => 85% of 10h budget
        description: 'Auth rollout',
        tags: ['auth'],
        billable: true,
        exported: false,
        hourlyRateOverride: null,
        createdAt: '2026-12-16T09:00:00Z',
      },
    ],
    activeTimer: null,
    settings: {
      defaultCurrency: 'USD',
      defaultHourlyRate: 100,
      weekStartDay: 'monday',
      weeklyTargetHours: 40,
      theme: 'system',
    },
  };
}

describe('Kimai billable rate, budget burn, grid, and export calculations', () => {
  it('resolves hourly rates using Kimai precedence (Entry > Activity > Project > Customer > Default)', () => {
    const state = createFixtureState();
    const customer = state.customers[0]!;
    const projectWithRate = state.projects[0]!;
    const projectInheriting = state.projects[1]!;
    const globalAct = state.activities[0]!;
    const pricedAct = { ...globalAct, hourlyRate: 175 };

    expect(
      resolveHourlyRate({ hourlyRateOverride: 210 }, customer, projectWithRate, pricedAct, 100),
    ).toBe(210);
    expect(
      resolveHourlyRate({ hourlyRateOverride: null }, customer, projectWithRate, pricedAct, 100),
    ).toBe(175);
    expect(
      resolveHourlyRate({ hourlyRateOverride: null }, customer, projectWithRate, globalAct, 100),
    ).toBe(150);
    expect(
      resolveHourlyRate({ hourlyRateOverride: null }, customer, projectInheriting, globalAct, 100),
    ).toBe(145);
    expect(
      resolveHourlyRate({ hourlyRateOverride: null }, undefined, undefined, undefined, 135),
    ).toBe(135);
  });

  it('computes billable entry revenue accurately and zeroes non-billable entries', () => {
    const state = createFixtureState();
    const billableEntry: TimesheetEntry = {
      ...state.timesheets[0]!,
      durationSeconds: 9900, // 2.75 hours * $150 = $412.50
    };
    const rev = computeEntryRevenue(billableEntry, state);
    expect(rev.amount).toBe(412.5);
    expect(computeEntryRevenue({ ...billableEntry, billable: false }, state).amount).toBe(0);
  });

  it('computes budget warning health, weekly grid, filtering, and CSV/JSON exports', () => {
    const state = createFixtureState();
    const budget = computeProjectBudgetStatus(state.projects[0]!, state);
    expect(budget.hoursHealth).toBe('warning');
    expect(budget.hoursPct).toBe(85);

    const grid = computeWeeklyGrid(state, '2026-12-14');
    expect(grid.totalSeconds).toBe(30600);
    expect(formatDurationHMS(3661)).toBe('01:01:01');

    const filtered = filterTimesheets(state.timesheets, DEFAULT_TIMESHEET_FILTER, state);
    expect(filtered).toHaveLength(1);

    const summary = computeReportSummary(filtered, state);
    expect(summary.totalRevenue).toBe(1275);
    expect(exportTimesheetsToCsv(filtered, state)).toContain('Auth rollout');
    expect(exportTimesheetsToJson(filtered, state)).toContain('Fixture Client');
  });
});
