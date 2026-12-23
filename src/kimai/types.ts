export type CurrencyCode = 'USD' | 'EUR' | 'GBP' | 'CAD' | 'AUD' | 'CHF' | 'JPY';

export const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  CAD: 'CA$',
  AUD: 'A$',
  CHF: 'CHF ',
  JPY: '¥',
};

export const KIMAI_COLOR_SWATCHES = [
  '#206bc4',
  '#2fb344',
  '#ae3ec9',
  '#f76707',
  '#0ca678',
  '#d63939',
  '#4263eb',
  '#f59f00',
  '#64748b',
] as const;

export interface Customer {
  readonly id: string;
  readonly serverId?: number;
  readonly name: string;
  readonly company: string;
  readonly contactEmail: string;
  readonly currency: CurrencyCode;
  readonly hourlyRate: number;
  readonly color: string;
  readonly visible: boolean;
  readonly comment: string;
}

export interface Project {
  readonly id: string;
  readonly serverId?: number;
  readonly customerId: string;
  readonly name: string;
  readonly orderNumber: string;
  readonly hourlyRate: number | null;
  readonly timeBudgetHours: number | null;
  readonly moneyBudget: number | null;
  readonly color: string;
  readonly visible: boolean;
  readonly comment: string;
}

export interface Activity {
  readonly id: string;
  readonly serverId?: number;
  readonly projectId: string | null;
  readonly name: string;
  readonly hourlyRate: number | null;
  readonly billableDefault: boolean;
  readonly color: string;
  readonly visible: boolean;
  readonly comment: string;
}

export interface TimesheetEntry {
  readonly id: string;
  /** Authoritative Kimai 2 numeric ID on the connected server. */
  readonly serverId?: number;
  /** Origin of the real Kimai 2 server that produced this record. */
  readonly sourceOrigin?: string;
  /** Strictly true ONLY when fetched from or confirmed persisted by a real Kimai 2 server. */
  readonly verifiedFromServer?: boolean;
  readonly customerId: string;
  readonly projectId: string;
  readonly activityId: string;
  readonly date: string; // YYYY-MM-DD
  readonly startTime: string; // HH:MM
  readonly endTime: string; // HH:MM
  readonly durationSeconds: number;
  readonly description: string;
  readonly tags: readonly string[];
  readonly billable: boolean;
  readonly exported: boolean;
  readonly hourlyRateOverride: number | null;
  readonly createdAt: string;
}

export interface ActiveTimer {
  readonly serverTimesheetId?: number;
  readonly startedAtIso: string;
  readonly customerId: string;
  readonly projectId: string;
  readonly activityId: string;
  readonly description: string;
  readonly tags: readonly string[];
  readonly billable: boolean;
}

export type ThemePreference = 'system' | 'light' | 'dark';

export interface KimaiSettings {
  readonly defaultCurrency: CurrencyCode;
  readonly defaultHourlyRate: number;
  readonly weekStartDay: 'monday' | 'sunday';
  readonly weeklyTargetHours: number;
  readonly theme: ThemePreference;
}

export interface KimaiState {
  readonly version: 1;
  readonly customers: readonly Customer[];
  readonly projects: readonly Project[];
  readonly activities: readonly Activity[];
  readonly timesheets: readonly TimesheetEntry[];
  readonly activeTimer: ActiveTimer | null;
  readonly settings: KimaiSettings;
}

export function createEmptyKimaiState(theme: ThemePreference = 'system'): KimaiState {
  return {
    version: 1,
    customers: [],
    projects: [],
    activities: [],
    timesheets: [],
    activeTimer: null,
    settings: {
      defaultCurrency: 'USD',
      defaultHourlyRate: 100,
      weekStartDay: 'monday',
      weeklyTargetHours: 40,
      theme,
    },
  };
}

export interface VerifiedKimaiServerContext {
  readonly sourceKind: 'live-kimai-server';
  readonly serverOrigin: string;
  readonly serverLabel: string;
  readonly serverVersion: string | null;
}

export interface TimesheetFilter {
  readonly search: string;
  readonly dateFrom: string;
  readonly dateTo: string;
  readonly customerId: string;
  readonly projectId: string;
  readonly activityId: string;
  readonly billable: 'all' | 'billable' | 'non-billable';
  readonly exported: 'all' | 'unbilled' | 'exported';
}

export type BudgetHealth = 'none' | 'ok' | 'warning' | 'over';

export interface ProjectBudgetStatus {
  readonly projectId: string;
  readonly hoursUsed: number;
  readonly billableHoursUsed: number;
  readonly hoursBudget: number | null;
  readonly hoursPct: number | null;
  readonly hoursRemaining: number | null;
  readonly hoursHealth: BudgetHealth;
  readonly moneyUsed: number;
  readonly moneyBudget: number | null;
  readonly moneyPct: number | null;
  readonly moneyRemaining: number | null;
  readonly moneyHealth: BudgetHealth;
  readonly currency: CurrencyCode;
}

export interface WeeklyProjectRow {
  readonly projectId: string;
  readonly projectName: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly color: string;
  readonly dailySeconds: readonly number[];
  readonly totalSeconds: number;
  readonly billableSeconds: number;
  readonly revenue: number;
  readonly currency: CurrencyCode;
}

export interface WeeklyGridData {
  readonly weekDates: readonly string[];
  readonly rows: readonly WeeklyProjectRow[];
  readonly dailyTotalSeconds: readonly number[];
  readonly dailyBillableSeconds: readonly number[];
  readonly dailyNonBillableSeconds: readonly number[];
  readonly totalSeconds: number;
  readonly billableSeconds: number;
  readonly nonBillableSeconds: number;
}

export interface CustomerRevenueRow {
  readonly customerId: string;
  readonly customerName: string;
  readonly currency: CurrencyCode;
  readonly color: string;
  readonly entryCount: number;
  readonly totalHours: number;
  readonly billableHours: number;
  readonly utilizationPct: number;
  readonly totalRevenue: number;
  readonly unbilledRevenue: number;
  readonly exportedRevenue: number;
}

export interface ProjectRevenueRow {
  readonly projectId: string;
  readonly projectName: string;
  readonly customerId: string;
  readonly customerName: string;
  readonly currency: CurrencyCode;
  readonly color: string;
  readonly entryCount: number;
  readonly totalHours: number;
  readonly billableHours: number;
  readonly totalRevenue: number;
  readonly unbilledRevenue: number;
  readonly budget: ProjectBudgetStatus;
}

export interface CurrencySummary {
  readonly currency: CurrencyCode;
  readonly totalRevenue: number;
  readonly unbilledRevenue: number;
  readonly exportedRevenue: number;
  readonly billableHours: number;
}

export interface ReportSummary {
  readonly entryCount: number;
  readonly totalSeconds: number;
  readonly billableSeconds: number;
  readonly nonBillableSeconds: number;
  readonly totalHours: number;
  readonly billableHours: number;
  readonly nonBillableHours: number;
  readonly utilizationPct: number;
  readonly totalRevenue: number;
  readonly unbilledRevenue: number;
  readonly exportedRevenue: number;
  readonly byCurrency: readonly CurrencySummary[];
  readonly byCustomer: readonly CustomerRevenueRow[];
  readonly byProject: readonly ProjectRevenueRow[];
}

export const KIMAI_THEME_STORAGE_KEY = 'nimi.kimai.theme.v1';
