import {
  CURRENCY_SYMBOLS,
  type Activity,
  type BudgetHealth,
  type CurrencyCode,
  type CurrencySummary,
  type Customer,
  type CustomerRevenueRow,
  type KimaiState,
  type Project,
  type ProjectBudgetStatus,
  type ProjectRevenueRow,
  type ReportSummary,
  type TimesheetEntry,
  type TimesheetFilter,
  type WeeklyGridData,
  type WeeklyProjectRow,
} from './types';

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function getTodayIso(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseIsoDate(dateIso: string): Date {
  const [y, m, d] = dateIso.split('-').map((n) => Number.parseInt(n, 10));
  return new Date(y || 2026, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function addDaysIso(dateIso: string, deltaDays: number): string {
  const date = parseIsoDate(dateIso);
  date.setDate(date.getDate() + deltaDays);
  return getTodayIso(date);
}

export function getMondayOfWeekIso(dateIso: string): string {
  const date = parseIsoDate(dateIso);
  const day = date.getDay(); // 0=Sun, 1=Mon, ...
  const diff = day === 0 ? -6 : 1 - day;
  date.setDate(date.getDate() + diff);
  return getTodayIso(date);
}

export function getWeekDatesIso(weekStartIso: string): readonly string[] {
  return Array.from({ length: 7 }, (_, i) => addDaysIso(weekStartIso, i));
}

export function formatDurationHMS(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
}

export function formatDurationHM(totalSeconds: number): string {
  const clamped = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  return `${hours}:${String(minutes).padStart(2, '0')} h`;
}

export function formatDecimalHours(totalSeconds: number): string {
  return `${round2(Math.max(0, totalSeconds) / 3600).toFixed(2)} h`;
}

export function formatMoney(amount: number, currency: CurrencyCode): string {
  const symbol = CURRENCY_SYMBOLS[currency] ?? `${currency} `;
  const formatted = Math.abs(amount).toLocaleString('en-US', {
    minimumFractionDigits: currency === 'JPY' ? 0 : 2,
    maximumFractionDigits: currency === 'JPY' ? 0 : 2,
  });
  return amount < 0 ? `-${symbol}${formatted}` : `${symbol}${formatted}`;
}

export function parseTimeToMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = Number.parseInt(match[1], 10);
  const m = Number.parseInt(match[2], 10);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function computeSecondsBetweenTimes(startTime: string, endTime: string): number | null {
  const start = parseTimeToMinutes(startTime);
  const end = parseTimeToMinutes(endTime);
  if (start === null || end === null) return null;
  let diffMin = end - start;
  if (diffMin <= 0) {
    diffMin += 24 * 60;
  }
  return diffMin * 60;
}

export function formatTimeFromDate(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function addSecondsToTime(startTime: string, durationSeconds: number): string {
  const startMin = parseTimeToMinutes(startTime) ?? 9 * 60;
  const totalMin = (startMin + Math.round(durationSeconds / 60)) % (24 * 60);
  const normalized = totalMin < 0 ? totalMin + 24 * 60 : totalMin;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Kimai rate resolution hierarchy:
 * Entry override -> Activity rate -> Project rate -> Customer rate -> Workspace default.
 */
export function resolveHourlyRate(
  entry: Pick<TimesheetEntry, 'hourlyRateOverride'>,
  customer: Customer | undefined,
  project: Project | undefined,
  activity: Activity | undefined,
  defaultHourlyRate: number,
): number {
  if (entry.hourlyRateOverride !== null && Number.isFinite(entry.hourlyRateOverride)) {
    return Math.max(0, entry.hourlyRateOverride);
  }
  if (activity && activity.hourlyRate !== null && Number.isFinite(activity.hourlyRate)) {
    return Math.max(0, activity.hourlyRate);
  }
  if (project && project.hourlyRate !== null && Number.isFinite(project.hourlyRate)) {
    return Math.max(0, project.hourlyRate);
  }
  if (customer && Number.isFinite(customer.hourlyRate)) {
    return Math.max(0, customer.hourlyRate);
  }
  return Math.max(0, defaultHourlyRate);
}

export function resolveEntryCurrency(
  customer: Customer | undefined,
  defaultCurrency: CurrencyCode,
): CurrencyCode {
  return customer?.currency ?? defaultCurrency;
}

export function computeEntryHours(durationSeconds: number): number {
  return round2(Math.max(0, durationSeconds) / 3600);
}

export function computeEntryRevenue(
  entry: TimesheetEntry,
  state: Pick<KimaiState, 'customers' | 'projects' | 'activities' | 'settings'>,
): { readonly hourlyRate: number; readonly currency: CurrencyCode; readonly amount: number } {
  const customer = state.customers.find((c) => c.id === entry.customerId);
  const project = state.projects.find((p) => p.id === entry.projectId);
  const activity = state.activities.find((a) => a.id === entry.activityId);
  const hourlyRate = resolveHourlyRate(
    entry,
    customer,
    project,
    activity,
    state.settings.defaultHourlyRate,
  );
  const currency = resolveEntryCurrency(customer, state.settings.defaultCurrency);
  if (!entry.billable || entry.durationSeconds <= 0) {
    return { hourlyRate, currency, amount: 0 };
  }
  const exactHours = entry.durationSeconds / 3600;
  return {
    hourlyRate,
    currency,
    amount: round2(exactHours * hourlyRate),
  };
}

function classifyBudgetHealth(pct: number | null): BudgetHealth {
  if (pct === null) return 'none';
  if (pct > 100) return 'over';
  if (pct >= 80) return 'warning';
  return 'ok';
}

export function computeProjectBudgetStatus(
  project: Project,
  state: KimaiState,
): ProjectBudgetStatus {
  const customer = state.customers.find((c) => c.id === project.customerId);
  const currency = resolveEntryCurrency(customer, state.settings.defaultCurrency);
  const projectEntries = state.timesheets.filter((t) => t.projectId === project.id);

  let totalSeconds = 0;
  let billableSeconds = 0;
  let moneyUsed = 0;

  for (const entry of projectEntries) {
    totalSeconds += Math.max(0, entry.durationSeconds);
    if (entry.billable) {
      billableSeconds += Math.max(0, entry.durationSeconds);
      moneyUsed += computeEntryRevenue(entry, state).amount;
    }
  }

  const hoursUsed = round2(totalSeconds / 3600);
  const billableHoursUsed = round2(billableSeconds / 3600);
  moneyUsed = round2(moneyUsed);

  const hoursBudget =
    project.timeBudgetHours !== null && project.timeBudgetHours > 0
      ? project.timeBudgetHours
      : null;
  const hoursPct = hoursBudget !== null ? round2((hoursUsed / hoursBudget) * 100) : null;
  const hoursRemaining = hoursBudget !== null ? round2(hoursBudget - hoursUsed) : null;

  const moneyBudget =
    project.moneyBudget !== null && project.moneyBudget > 0 ? project.moneyBudget : null;
  const moneyPct = moneyBudget !== null ? round2((moneyUsed / moneyBudget) * 100) : null;
  const moneyRemaining = moneyBudget !== null ? round2(moneyBudget - moneyUsed) : null;

  return {
    projectId: project.id,
    hoursUsed,
    billableHoursUsed,
    hoursBudget,
    hoursPct,
    hoursRemaining,
    hoursHealth: classifyBudgetHealth(hoursPct),
    moneyUsed,
    moneyBudget,
    moneyPct,
    moneyRemaining,
    moneyHealth: classifyBudgetHealth(moneyPct),
    currency,
  };
}

export const DEFAULT_TIMESHEET_FILTER: TimesheetFilter = {
  search: '',
  dateFrom: '',
  dateTo: '',
  customerId: 'all',
  projectId: 'all',
  activityId: 'all',
  billable: 'all',
  exported: 'all',
};

export function filterTimesheets(
  entries: readonly TimesheetEntry[],
  filter: TimesheetFilter,
  state: Pick<KimaiState, 'customers' | 'projects' | 'activities'>,
): readonly TimesheetEntry[] {
  const customerById = new Map(state.customers.map((c) => [c.id, c]));
  const projectById = new Map(state.projects.map((p) => [p.id, p]));
  const activityById = new Map(state.activities.map((a) => [a.id, a]));
  const needle = filter.search.trim().toLowerCase();

  return [...entries]
    .filter((entry) => {
      if (filter.dateFrom && entry.date < filter.dateFrom) return false;
      if (filter.dateTo && entry.date > filter.dateTo) return false;
      if (filter.customerId !== 'all' && entry.customerId !== filter.customerId) return false;
      if (filter.projectId !== 'all' && entry.projectId !== filter.projectId) return false;
      if (filter.activityId !== 'all' && entry.activityId !== filter.activityId) return false;
      if (filter.billable === 'billable' && !entry.billable) return false;
      if (filter.billable === 'non-billable' && entry.billable) return false;
      if (filter.exported === 'unbilled' && entry.exported) return false;
      if (filter.exported === 'exported' && !entry.exported) return false;

      if (needle) {
        const customerName = customerById.get(entry.customerId)?.name ?? '';
        const projectName = projectById.get(entry.projectId)?.name ?? '';
        const activityName = activityById.get(entry.activityId)?.name ?? '';
        const haystack = [
          entry.description,
          entry.tags.join(' '),
          customerName,
          projectName,
          activityName,
          entry.date,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(needle)) return false;
      }

      return true;
    })
    .sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      if (a.startTime !== b.startTime) return b.startTime.localeCompare(a.startTime);
      return b.createdAt.localeCompare(a.createdAt);
    });
}

export function computeWeeklyGrid(
  state: KimaiState,
  weekStartIso: string,
): WeeklyGridData {
  const weekDates = getWeekDatesIso(weekStartIso);
  const dateIndex = new Map(weekDates.map((d, i) => [d, i]));
  const customerById = new Map(state.customers.map((c) => [c.id, c]));
  const projectById = new Map(state.projects.map((p) => [p.id, p]));

  const rowMap = new Map<
    string,
    {
      projectId: string;
      projectName: string;
      customerId: string;
      customerName: string;
      color: string;
      dailySeconds: number[];
      totalSeconds: number;
      billableSeconds: number;
      revenue: number;
      currency: CurrencyCode;
    }
  >();

  // Seed visible projects so active projects can be clicked cleanly in the grid
  for (const project of state.projects) {
    if (!project.visible) continue;
    const customer = customerById.get(project.customerId);
    rowMap.set(project.id, {
      projectId: project.id,
      projectName: project.name,
      customerId: project.customerId,
      customerName: customer?.name ?? 'Unknown Client',
      color: project.color || customer?.color || '#206bc4',
      dailySeconds: [0, 0, 0, 0, 0, 0, 0],
      totalSeconds: 0,
      billableSeconds: 0,
      revenue: 0,
      currency: resolveEntryCurrency(customer, state.settings.defaultCurrency),
    });
  }

  const dailyTotalSeconds = [0, 0, 0, 0, 0, 0, 0];
  const dailyBillableSeconds = [0, 0, 0, 0, 0, 0, 0];
  const dailyNonBillableSeconds = [0, 0, 0, 0, 0, 0, 0];

  for (const entry of state.timesheets) {
    const idx = dateIndex.get(entry.date);
    if (idx === undefined) continue;
    const secs = Math.max(0, entry.durationSeconds);

    dailyTotalSeconds[idx] += secs;
    if (entry.billable) {
      dailyBillableSeconds[idx] += secs;
    } else {
      dailyNonBillableSeconds[idx] += secs;
    }

    let row = rowMap.get(entry.projectId);
    if (!row) {
      const project = projectById.get(entry.projectId);
      const customer = customerById.get(entry.customerId);
      row = {
        projectId: entry.projectId,
        projectName: project?.name ?? 'Deleted Project',
        customerId: entry.customerId,
        customerName: customer?.name ?? 'Unknown Client',
        color: project?.color || customer?.color || '#64748b',
        dailySeconds: [0, 0, 0, 0, 0, 0, 0],
        totalSeconds: 0,
        billableSeconds: 0,
        revenue: 0,
        currency: resolveEntryCurrency(customer, state.settings.defaultCurrency),
      };
      rowMap.set(entry.projectId, row);
    }

    row.dailySeconds[idx] += secs;
    row.totalSeconds += secs;
    if (entry.billable) {
      row.billableSeconds += secs;
      row.revenue = round2(row.revenue + computeEntryRevenue(entry, state).amount);
    }
  }

  const rows: WeeklyProjectRow[] = [...rowMap.values()].sort(
    (a, b) => b.totalSeconds - a.totalSeconds || a.customerName.localeCompare(b.customerName),
  );

  const totalSeconds = dailyTotalSeconds.reduce((s, n) => s + n, 0);
  const billableSeconds = dailyBillableSeconds.reduce((s, n) => s + n, 0);
  const nonBillableSeconds = dailyNonBillableSeconds.reduce((s, n) => s + n, 0);

  return {
    weekDates,
    rows,
    dailyTotalSeconds,
    dailyBillableSeconds,
    dailyNonBillableSeconds,
    totalSeconds,
    billableSeconds,
    nonBillableSeconds,
  };
}

export function computeReportSummary(
  entries: readonly TimesheetEntry[],
  state: KimaiState,
): ReportSummary {
  const customerById = new Map(state.customers.map((c) => [c.id, c]));
  const projectById = new Map(state.projects.map((p) => [p.id, p]));

  let totalSeconds = 0;
  let billableSeconds = 0;
  let nonBillableSeconds = 0;
  let totalRevenue = 0;
  let unbilledRevenue = 0;
  let exportedRevenue = 0;

  const currencyMap = new Map<
    CurrencyCode,
    { totalRevenue: number; unbilledRevenue: number; exportedRevenue: number; billableSeconds: number }
  >();
  const customerMap = new Map<
    string,
    {
      customerId: string;
      customerName: string;
      currency: CurrencyCode;
      color: string;
      entryCount: number;
      totalSeconds: number;
      billableSeconds: number;
      totalRevenue: number;
      unbilledRevenue: number;
      exportedRevenue: number;
    }
  >();
  const projectMap = new Map<
    string,
    {
      projectId: string;
      projectName: string;
      customerId: string;
      customerName: string;
      currency: CurrencyCode;
      color: string;
      entryCount: number;
      totalSeconds: number;
      billableSeconds: number;
      totalRevenue: number;
      unbilledRevenue: number;
    }
  >();

  for (const entry of entries) {
    const secs = Math.max(0, entry.durationSeconds);
    const { amount, currency } = computeEntryRevenue(entry, state);
    const customer = customerById.get(entry.customerId);
    const project = projectById.get(entry.projectId);

    totalSeconds += secs;
    if (entry.billable) {
      billableSeconds += secs;
      totalRevenue = round2(totalRevenue + amount);
      if (entry.exported) {
        exportedRevenue = round2(exportedRevenue + amount);
      } else {
        unbilledRevenue = round2(unbilledRevenue + amount);
      }

      const curAgg = currencyMap.get(currency) ?? {
        totalRevenue: 0,
        unbilledRevenue: 0,
        exportedRevenue: 0,
        billableSeconds: 0,
      };
      curAgg.totalRevenue = round2(curAgg.totalRevenue + amount);
      curAgg.billableSeconds += secs;
      if (entry.exported) {
        curAgg.exportedRevenue = round2(curAgg.exportedRevenue + amount);
      } else {
        curAgg.unbilledRevenue = round2(curAgg.unbilledRevenue + amount);
      }
      currencyMap.set(currency, curAgg);
    } else {
      nonBillableSeconds += secs;
    }

    const custAgg = customerMap.get(entry.customerId) ?? {
      customerId: entry.customerId,
      customerName: customer?.name ?? 'Unknown Client',
      currency,
      color: customer?.color ?? '#64748b',
      entryCount: 0,
      totalSeconds: 0,
      billableSeconds: 0,
      totalRevenue: 0,
      unbilledRevenue: 0,
      exportedRevenue: 0,
    };
    custAgg.entryCount += 1;
    custAgg.totalSeconds += secs;
    if (entry.billable) {
      custAgg.billableSeconds += secs;
      custAgg.totalRevenue = round2(custAgg.totalRevenue + amount);
      if (entry.exported) {
        custAgg.exportedRevenue = round2(custAgg.exportedRevenue + amount);
      } else {
        custAgg.unbilledRevenue = round2(custAgg.unbilledRevenue + amount);
      }
    }
    customerMap.set(entry.customerId, custAgg);

    const projAgg = projectMap.get(entry.projectId) ?? {
      projectId: entry.projectId,
      projectName: project?.name ?? 'Unknown Project',
      customerId: entry.customerId,
      customerName: customer?.name ?? 'Unknown Client',
      currency,
      color: project?.color ?? customer?.color ?? '#206bc4',
      entryCount: 0,
      totalSeconds: 0,
      billableSeconds: 0,
      totalRevenue: 0,
      unbilledRevenue: 0,
    };
    projAgg.entryCount += 1;
    projAgg.totalSeconds += secs;
    if (entry.billable) {
      projAgg.billableSeconds += secs;
      projAgg.totalRevenue = round2(projAgg.totalRevenue + amount);
      if (!entry.exported) {
        projAgg.unbilledRevenue = round2(projAgg.unbilledRevenue + amount);
      }
    }
    projectMap.set(entry.projectId, projAgg);
  }

  const byCurrency: CurrencySummary[] = [...currencyMap.entries()]
    .map(([currency, agg]) => ({
      currency,
      totalRevenue: agg.totalRevenue,
      unbilledRevenue: agg.unbilledRevenue,
      exportedRevenue: agg.exportedRevenue,
      billableHours: round2(agg.billableSeconds / 3600),
    }))
    .sort((a, b) => b.totalRevenue - a.totalRevenue);

  const byCustomer: CustomerRevenueRow[] = [...customerMap.values()]
    .map((agg) => ({
      customerId: agg.customerId,
      customerName: agg.customerName,
      currency: agg.currency,
      color: agg.color,
      entryCount: agg.entryCount,
      totalHours: round2(agg.totalSeconds / 3600),
      billableHours: round2(agg.billableSeconds / 3600),
      utilizationPct:
        agg.totalSeconds > 0 ? round2((agg.billableSeconds / agg.totalSeconds) * 100) : 0,
      totalRevenue: agg.totalRevenue,
      unbilledRevenue: agg.unbilledRevenue,
      exportedRevenue: agg.exportedRevenue,
    }))
    .sort((a, b) => b.totalRevenue - a.totalRevenue || b.totalHours - a.totalHours);

  const byProject: ProjectRevenueRow[] = [...projectMap.values()]
    .map((agg) => {
      const project = projectById.get(agg.projectId);
      const budget: ProjectBudgetStatus = project
        ? computeProjectBudgetStatus(project, state)
        : {
            projectId: agg.projectId,
            hoursUsed: round2(agg.totalSeconds / 3600),
            billableHoursUsed: round2(agg.billableSeconds / 3600),
            hoursBudget: null,
            hoursPct: null,
            hoursRemaining: null,
            hoursHealth: 'none',
            moneyUsed: agg.totalRevenue,
            moneyBudget: null,
            moneyPct: null,
            moneyRemaining: null,
            moneyHealth: 'none',
            currency: agg.currency,
          };
      return {
        projectId: agg.projectId,
        projectName: agg.projectName,
        customerId: agg.customerId,
        customerName: agg.customerName,
        currency: agg.currency,
        color: agg.color,
        entryCount: agg.entryCount,
        totalHours: round2(agg.totalSeconds / 3600),
        billableHours: round2(agg.billableSeconds / 3600),
        totalRevenue: agg.totalRevenue,
        unbilledRevenue: agg.unbilledRevenue,
        budget,
      };
    })
    .sort((a, b) => b.totalRevenue - a.totalRevenue || b.totalHours - a.totalHours);

  return {
    entryCount: entries.length,
    totalSeconds,
    billableSeconds,
    nonBillableSeconds,
    totalHours: round2(totalSeconds / 3600),
    billableHours: round2(billableSeconds / 3600),
    nonBillableHours: round2(nonBillableSeconds / 3600),
    utilizationPct: totalSeconds > 0 ? round2((billableSeconds / totalSeconds) * 100) : 0,
    totalRevenue,
    unbilledRevenue,
    exportedRevenue,
    byCurrency,
    byCustomer,
    byProject,
  };
}

export function escapeCsvCell(value: string | number | boolean): string {
  const raw = String(value);
  if (raw.includes('"') || raw.includes(',') || raw.includes('\n') || raw.includes('\r')) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export function exportTimesheetsToCsv(
  entries: readonly TimesheetEntry[],
  state: KimaiState,
): string {
  const customerById = new Map(state.customers.map((c) => [c.id, c]));
  const projectById = new Map(state.projects.map((p) => [p.id, p]));
  const activityById = new Map(state.activities.map((a) => [a.id, a]));

  const headers = [
    'Date',
    'Start',
    'End',
    'Duration (h)',
    'Duration (HH:MM)',
    'Customer',
    'Project',
    'Activity',
    'Description',
    'Tags',
    'Billable',
    'Exported',
    'Hourly Rate',
    'Currency',
    'Amount',
  ];

  const rows = entries.map((entry) => {
    const customer = customerById.get(entry.customerId);
    const project = projectById.get(entry.projectId);
    const activity = activityById.get(entry.activityId);
    const { hourlyRate, currency, amount } = computeEntryRevenue(entry, state);
    const hours = computeEntryHours(entry.durationSeconds).toFixed(2);
    const hm = formatDurationHM(entry.durationSeconds).replace(' h', '');

    return [
      entry.date,
      entry.startTime,
      entry.endTime,
      hours,
      hm,
      customer?.name ?? 'Unknown Client',
      project?.name ?? 'Unknown Project',
      activity?.name ?? 'Unknown Activity',
      entry.description,
      entry.tags.join('; '),
      entry.billable ? 'Yes' : 'No',
      entry.exported ? 'Yes' : 'No',
      hourlyRate.toFixed(2),
      currency,
      amount.toFixed(2),
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\r\n');
}

export function exportTimesheetsToJson(
  entries: readonly TimesheetEntry[],
  state: KimaiState,
): string {
  const customerById = new Map(state.customers.map((c) => [c.id, c]));
  const projectById = new Map(state.projects.map((p) => [p.id, p]));
  const activityById = new Map(state.activities.map((a) => [a.id, a]));

  const payload = {
    exportedAt: new Date().toISOString(),
    source: 'Kimai Nimi Edition',
    entryCount: entries.length,
    summary: computeReportSummary(entries, state),
    entries: entries.map((entry) => {
      const customer = customerById.get(entry.customerId);
      const project = projectById.get(entry.projectId);
      const activity = activityById.get(entry.activityId);
      const { hourlyRate, currency, amount } = computeEntryRevenue(entry, state);
      return {
        id: entry.id,
        date: entry.date,
        startTime: entry.startTime,
        endTime: entry.endTime,
        durationSeconds: entry.durationSeconds,
        hours: computeEntryHours(entry.durationSeconds),
        customerId: entry.customerId,
        customerName: customer?.name ?? 'Unknown Client',
        projectId: entry.projectId,
        projectName: project?.name ?? 'Unknown Project',
        activityId: entry.activityId,
        activityName: activity?.name ?? 'Unknown Activity',
        description: entry.description,
        tags: [...entry.tags],
        billable: entry.billable,
        exported: entry.exported,
        hourlyRate,
        currency,
        amount,
      };
    }),
  };

  return JSON.stringify(payload, null, 2);
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function createEntityId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${random}`;
}
