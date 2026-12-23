import {
  CheckCircle2,
  Copy,
  Download,
  FileJson,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Send,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  computeEntryHours,
  computeEntryRevenue,
  computeReportSummary,
  DEFAULT_TIMESHEET_FILTER,
  exportTimesheetsToCsv,
  exportTimesheetsToJson,
  filterTimesheets,
  formatDurationHM,
  formatMoney,
  getTodayIso,
  triggerFileDownload,
} from '../kimai/calculations';
import type {
  CurrencyCode,
  KimaiState,
  TimesheetEntry,
  TimesheetFilter,
  VerifiedKimaiServerContext,
} from '../kimai/types';
import { recordIncomeInEzBookkeeping } from '../nimi/ezbookkeeping-consumer';

export interface TimesheetsViewProps {
  readonly state: KimaiState;
  readonly verifiedServer: VerifiedKimaiServerContext | null;
  readonly filter: TimesheetFilter;
  readonly onChangeFilter: (next: TimesheetFilter) => void;
  readonly onOpenCreate: () => void;
  readonly onOpenEdit: (entry: TimesheetEntry) => void;
  readonly onDuplicateEntry: (entry: TimesheetEntry) => void;
  readonly onDeleteEntry: (entryId: string) => void;
  readonly onToggleExported: (entryId: string) => void;
  readonly onMarkEntriesExported: (entryIds: readonly string[], exported: boolean) => void;
  readonly onRestartTimerFromEntry: (entry: TimesheetEntry) => void;
}

export function TimesheetsView({
  state,
  verifiedServer,
  filter,
  onChangeFilter,
  onOpenCreate,
  onOpenEdit,
  onDuplicateEntry,
  onDeleteEntry,
  onToggleExported,
  onMarkEntriesExported,
  onRestartTimerFromEntry,
}: TimesheetsViewProps) {
  const [ledgerBusy, setLedgerBusy] = useState(false);
  const [ledgerFeedback, setLedgerFeedback] = useState<{
    readonly tone: 'success' | 'info' | 'error';
    readonly text: string;
  } | null>(null);

  const customerById = useMemo(
    () => new Map(state.customers.map((c) => [c.id, c])),
    [state.customers],
  );
  const projectById = useMemo(
    () => new Map(state.projects.map((p) => [p.id, p])),
    [state.projects],
  );
  const activityById = useMemo(
    () => new Map(state.activities.map((a) => [a.id, a])),
    [state.activities],
  );

  const filteredEntries = useMemo(
    () => filterTimesheets(state.timesheets, filter, state),
    [state, filter],
  );

  const summary = useMemo(
    () => computeReportSummary(filteredEntries, state),
    [filteredEntries, state],
  );

  const filterProjects = useMemo(
    () =>
      filter.customerId === 'all'
        ? state.projects
        : state.projects.filter((p) => p.customerId === filter.customerId),
    [state.projects, filter.customerId],
  );

  const unbilledFiltered = useMemo(
    () => filteredEntries.filter((e) => e.billable && !e.exported),
    [filteredEntries],
  );

  const primaryCurrencySummary =
    summary.byCurrency.find((c) => c.unbilledRevenue > 0) ??
    summary.byCurrency[0] ??
    null;

  const hasActiveFilters =
    filter.search !== '' ||
    filter.dateFrom !== '' ||
    filter.dateTo !== '' ||
    filter.customerId !== 'all' ||
    filter.projectId !== 'all' ||
    filter.activityId !== 'all' ||
    filter.billable !== 'all' ||
    filter.exported !== 'all';

  const handleExportCsv = () => {
    const csv = exportTimesheetsToCsv(filteredEntries, state);
    triggerFileDownload(`kimai-timesheets-${getTodayIso()}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const handleExportJson = () => {
    const json = exportTimesheetsToJson(filteredEntries, state);
    triggerFileDownload(
      `kimai-timesheets-${getTodayIso()}.json`,
      json,
      'application/json;charset=utf-8',
    );
  };

  const handleRecordIncomeInEzBookkeeping = async () => {
    if (!primaryCurrencySummary) {
      setLedgerFeedback({
        tone: 'error',
        text: 'No billable entries in the current view to record as income.',
      });
      return;
    }

    const currency: CurrencyCode = primaryCurrencySummary.currency;
    const targetAmount =
      primaryCurrencySummary.unbilledRevenue > 0
        ? primaryCurrencySummary.unbilledRevenue
        : primaryCurrencySummary.totalRevenue;

    if (targetAmount <= 0) {
      setLedgerFeedback({
        tone: 'error',
        text: 'Filtered billable revenue must be greater than zero.',
      });
      return;
    }

    const selectedCustomer =
      filter.customerId !== 'all' ? customerById.get(filter.customerId)?.name : null;
    const scopeLabel = selectedCustomer ?? `${filteredEntries.length} logged session(s)`;
    const comment = `Kimai Freelance Income: ${scopeLabel} (${primaryCurrencySummary.billableHours.toFixed(2)}h)`;

    const supportingEntries =
      primaryCurrencySummary.unbilledRevenue > 0
        ? unbilledFiltered.filter((e) => {
            const cust = customerById.get(e.customerId);
            return (cust?.currency ?? state.settings.defaultCurrency) === currency;
          })
        : filteredEntries.filter((e) => {
            const cust = customerById.get(e.customerId);
            return e.billable && (cust?.currency ?? state.settings.defaultCurrency) === currency;
          });

    setLedgerBusy(true);
    setLedgerFeedback(null);
    const outcome = await recordIncomeInEzBookkeeping({
      amount: targetAmount,
      currency,
      comment,
      date: getTodayIso(),
      verifiedServer,
      sourceEntries: supportingEntries,
    });
    setLedgerBusy(false);

    if (outcome.status === 'connection-required') {
      return;
    }
    if (outcome.status === 'completed') {
      setLedgerFeedback({
        tone: 'success',
        text: `Recorded ${formatMoney(outcome.entry.amount, currency)} income in ezBookkeeping (${outcome.entry.accountName} · ${outcome.entry.categoryName}).`,
      });
      return;
    }
    setLedgerFeedback({
      tone: outcome.status === 'failed' || outcome.status === 'blocked-unverified' ? 'error' : 'info',
      text: outcome.message,
    });
  };

  return (
    <div className="space-y-4" data-testid="kimai-timesheets-view">
      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--kimai-muted)]">
            Logged Hours
          </div>
          <div
            data-testid="kimai-kpi-hours"
            className="tabular-nums mt-1 text-xl font-bold tracking-tight"
          >
            {summary.totalHours.toFixed(2)} h
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--kimai-muted)]">
            {summary.entryCount} entries · {formatDurationHM(summary.totalSeconds)}
          </div>
        </div>

        <div className="rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--kimai-muted)]">
            Billable Utilization
          </div>
          <div
            data-testid="kimai-kpi-utilization"
            className="tabular-nums mt-1 text-xl font-bold tracking-tight text-[var(--kimai-green)]"
          >
            {summary.utilizationPct.toFixed(1)}%
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--kimai-muted)]">
            {summary.billableHours.toFixed(2)}h billable / {summary.nonBillableHours.toFixed(2)}h internal
          </div>
        </div>

        <div className="rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--kimai-muted)]">
            Unbilled Revenue
          </div>
          <div
            data-testid="kimai-kpi-unbilled"
            className="tabular-nums mt-1 text-xl font-bold tracking-tight text-[var(--kimai-brand)]"
          >
            {summary.byCurrency.length === 0
              ? formatMoney(0, state.settings.defaultCurrency)
              : summary.byCurrency
                  .map((c) => formatMoney(c.unbilledRevenue, c.currency))
                  .join(' · ')}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--kimai-muted)]">
            {unbilledFiltered.length} unbilled billable entries
          </div>
        </div>

        <div className="rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--kimai-muted)]">
            Total Billable Value
          </div>
          <div
            data-testid="kimai-kpi-revenue"
            className="tabular-nums mt-1 text-xl font-bold tracking-tight"
          >
            {summary.byCurrency.length === 0
              ? formatMoney(0, state.settings.defaultCurrency)
              : summary.byCurrency
                  .map((c) => formatMoney(c.totalRevenue, c.currency))
                  .join(' · ')}
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--kimai-muted)]">
            Billed:{' '}
            {summary.byCurrency.length === 0
              ? formatMoney(0, state.settings.defaultCurrency)
              : summary.byCurrency
                  .map((c) => formatMoney(c.exportedRevenue, c.currency))
                  .join(' · ')}
          </div>
        </div>
      </div>

      {/* Filters & Actions Card */}
      <div className="rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--kimai-muted)]"
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search timesheets"
              data-testid="kimai-filter-search"
              value={filter.search}
              onChange={(e) => onChangeFilter({ ...filter, search: e.target.value })}
              placeholder="Search description, tag, client, project..."
              className="h-8 w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] pr-2.5 pl-8 text-xs focus:border-[var(--kimai-brand)] focus:outline-none"
            />
          </div>

          <input
            type="date"
            aria-label="Filter start date"
            data-testid="kimai-filter-from"
            value={filter.dateFrom}
            onChange={(e) => onChangeFilter({ ...filter, dateFrom: e.target.value })}
            className="h-8 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2 text-xs"
          />
          <span className="text-xs text-[var(--kimai-muted)]">to</span>
          <input
            type="date"
            aria-label="Filter end date"
            data-testid="kimai-filter-to"
            value={filter.dateTo}
            onChange={(e) => onChangeFilter({ ...filter, dateTo: e.target.value })}
            className="h-8 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2 text-xs"
          />

          <select
            aria-label="Filter by customer"
            data-testid="kimai-filter-customer"
            value={filter.customerId}
            onChange={(e) =>
              onChangeFilter({
                ...filter,
                customerId: e.target.value,
                projectId: 'all',
              })
            }
            className="h-8 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2 text-xs"
          >
            <option value="all">All Customers</option>
            {state.customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by project"
            data-testid="kimai-filter-project"
            value={filter.projectId}
            onChange={(e) => onChangeFilter({ ...filter, projectId: e.target.value })}
            className="h-8 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2 text-xs"
          >
            <option value="all">All Projects</option>
            {filterProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by billable status"
            data-testid="kimai-filter-billable"
            value={filter.billable}
            onChange={(e) =>
              onChangeFilter({
                ...filter,
                billable: e.target.value as TimesheetFilter['billable'],
              })
            }
            className="h-8 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2 text-xs"
          >
            <option value="all">All Billability</option>
            <option value="billable">Billable Only</option>
            <option value="non-billable">Non-billable</option>
          </select>

          <select
            aria-label="Filter by exported status"
            data-testid="kimai-filter-exported"
            value={filter.exported}
            onChange={(e) =>
              onChangeFilter({
                ...filter,
                exported: e.target.value as TimesheetFilter['exported'],
              })
            }
            className="h-8 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2 text-xs"
          >
            <option value="all">All Status</option>
            <option value="unbilled">Unbilled</option>
            <option value="exported">Exported / Billed</option>
          </select>

          {hasActiveFilters && (
            <button
              type="button"
              data-testid="kimai-filter-reset"
              onClick={() => onChangeFilter(DEFAULT_TIMESHEET_FILTER)}
              className="inline-flex h-8 items-center gap-1 rounded-md border border-[var(--kimai-border)] px-2.5 text-xs font-medium text-[var(--kimai-muted)] hover:text-[var(--kimai-text)]"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Reset</span>
            </button>
          )}
        </div>

        {/* Toolbar actions */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--kimai-border)] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="kimai-add-entry-btn"
              onClick={onOpenCreate}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--kimai-brand)] px-3 text-xs font-semibold text-white hover:bg-[var(--kimai-brand-hover)]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Log Time</span>
            </button>

            {unbilledFiltered.length > 0 && (
              <button
                type="button"
                data-testid="kimai-mark-billed-btn"
                onClick={() =>
                  onMarkEntriesExported(
                    unbilledFiltered.map((e) => e.id),
                    true,
                  )
                }
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2.5 text-xs font-medium text-[var(--kimai-text)] hover:border-[var(--kimai-brand)]"
              >
                <CheckCircle2 className="h-3.5 w-3.5 text-[var(--kimai-green)]" aria-hidden="true" />
                <span>Mark {unbilledFiltered.length} Billed</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="kimai-export-csv-btn"
              onClick={handleExportCsv}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2.5 text-xs font-medium hover:border-[var(--kimai-brand)]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              data-testid="kimai-export-json-btn"
              onClick={handleExportJson}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2.5 text-xs font-medium hover:border-[var(--kimai-brand)]"
            >
              <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              data-testid="kimai-send-ezbookkeeping-btn"
              disabled={ledgerBusy || !primaryCurrencySummary}
              onClick={handleRecordIncomeInEzBookkeeping}
              title="Send reviewed billable income to ezBookkeeping via Nimi local integration"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2.5 text-xs font-medium text-[var(--kimai-text)] hover:border-[var(--kimai-green)] hover:text-[var(--kimai-green)] disabled:opacity-45"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{ledgerBusy ? 'Sending...' : 'Record Income in ezBookkeeping'}</span>
            </button>
          </div>
        </div>

        {ledgerFeedback && (
          <div
            role={ledgerFeedback.tone === 'error' ? 'alert' : 'status'}
            data-testid="kimai-ezbookkeeping-feedback"
            className={`mt-2.5 rounded-md border px-3 py-2 text-xs font-medium ${
              ledgerFeedback.tone === 'success'
                ? 'border-[var(--kimai-green)]/40 bg-[var(--kimai-green)]/10 text-[var(--kimai-green)]'
                : ledgerFeedback.tone === 'error'
                  ? 'border-[var(--kimai-red)]/40 bg-[var(--kimai-red)]/10 text-[var(--kimai-red)]'
                  : 'border-[var(--kimai-brand)]/40 bg-[var(--kimai-brand)]/10 text-[var(--kimai-brand)]'
            }`}
          >
            {ledgerFeedback.text}
          </div>
        )}
      </div>

      {/* Timesheet Data Table */}
      <div className="overflow-hidden rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)]">
        <div className="overflow-x-auto">
          <table
            data-testid="kimai-timesheet-table"
            className="w-full border-collapse text-left text-xs"
          >
            <thead>
              <tr className="border-b border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] text-[11px] font-semibold uppercase tracking-wide text-[var(--kimai-muted)]">
                <th className="px-3.5 py-2.5">Date &amp; Time</th>
                <th className="px-3.5 py-2.5">Customer &amp; Project</th>
                <th className="px-3.5 py-2.5">Activity</th>
                <th className="px-3.5 py-2.5">Description</th>
                <th className="px-3.5 py-2.5 text-right">Duration</th>
                <th className="px-3.5 py-2.5 text-right">Rate</th>
                <th className="px-3.5 py-2.5 text-right">Amount</th>
                <th className="px-3.5 py-2.5">Status</th>
                <th className="px-3.5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--kimai-border)]">
              {filteredEntries.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-4 py-10 text-center text-sm text-[var(--kimai-muted)]"
                  >
                    No timesheet entries match your filters. Start the stopwatch above or click{' '}
                    <strong>Log Time</strong>.
                  </td>
                </tr>
              ) : (
                filteredEntries.map((entry) => {
                  const customer = customerById.get(entry.customerId);
                  const project = projectById.get(entry.projectId);
                  const activity = activityById.get(entry.activityId);
                  const { hourlyRate, currency, amount } = computeEntryRevenue(entry, state);
                  const hours = computeEntryHours(entry.durationSeconds);

                  return (
                    <tr
                      key={entry.id}
                      data-testid={`kimai-timesheet-row-${entry.id}`}
                      className="transition-colors hover:bg-[var(--kimai-surface-subtle)]/70"
                    >
                      <td className="tabular-nums whitespace-nowrap px-3.5 py-2.5 align-top">
                        <div className="font-semibold">{entry.date}</div>
                        <div className="text-[11px] text-[var(--kimai-muted)]">
                          {entry.startTime} – {entry.endTime}
                        </div>
                      </td>

                      <td className="px-3.5 py-2.5 align-top">
                        <div className="flex items-center gap-1.5 font-semibold">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: project?.color ?? customer?.color ?? '#206bc4' }}
                            aria-hidden="true"
                          />
                          <span>{project?.name ?? 'Unknown Project'}</span>
                        </div>
                        <div className="mt-0.5 pl-4 text-[11px] text-[var(--kimai-muted)]">
                          {customer?.name ?? 'Unknown Client'}
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-3.5 py-2.5 align-top">
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2 py-0.5 text-[11px] font-medium">
                          <span
                            className="h-1.5 w-1.5 rounded-full"
                            style={{ backgroundColor: activity?.color ?? '#64748b' }}
                            aria-hidden="true"
                          />
                          {activity?.name ?? 'Activity'}
                        </span>
                      </td>

                      <td className="max-w-[300px] px-3.5 py-2.5 align-top">
                        <p className="line-clamp-2 leading-relaxed">{entry.description}</p>
                        {entry.tags.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {entry.tags.map((tag) => (
                              <span
                                key={tag}
                                className="rounded bg-[var(--kimai-brand)]/10 px-1.5 py-0.5 text-[10px] font-medium text-[var(--kimai-brand)]"
                              >
                                #{tag}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="tabular-nums whitespace-nowrap px-3.5 py-2.5 text-right align-top">
                        <div className="font-semibold">{formatDurationHM(entry.durationSeconds)}</div>
                        <div className="text-[11px] text-[var(--kimai-muted)]">
                          {hours.toFixed(2)} h
                        </div>
                      </td>

                      <td className="tabular-nums whitespace-nowrap px-3.5 py-2.5 text-right align-top text-[var(--kimai-muted)]">
                        {entry.billable ? `${formatMoney(hourlyRate, currency)}/h` : '—'}
                      </td>

                      <td className="tabular-nums whitespace-nowrap px-3.5 py-2.5 text-right align-top font-semibold">
                        {entry.billable ? (
                          <span className="text-[var(--kimai-green)]">
                            {formatMoney(amount, currency)}
                          </span>
                        ) : (
                          <span className="text-[var(--kimai-muted)]">—</span>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-3.5 py-2.5 align-top">
                        {!entry.billable ? (
                          <span className="inline-flex rounded-full bg-[var(--kimai-surface-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--kimai-muted)]">
                            Non-billable
                          </span>
                        ) : (
                          <button
                            type="button"
                            data-testid={`kimai-entry-toggle-exported-${entry.id}`}
                            onClick={() => onToggleExported(entry.id)}
                            title="Toggle Billed / Unbilled status"
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                              entry.exported
                                ? 'bg-[var(--kimai-green)]/15 text-[var(--kimai-green)] hover:bg-[var(--kimai-green)]/25'
                                : 'bg-[var(--kimai-amber)]/15 text-[var(--kimai-amber)] hover:bg-[var(--kimai-amber)]/25'
                            }`}
                          >
                            {entry.exported ? 'Billed' : 'Unbilled'}
                          </button>
                        )}
                      </td>

                      <td className="whitespace-nowrap px-3.5 py-2.5 text-right align-top">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            data-testid={`kimai-entry-restart-${entry.id}`}
                            onClick={() => onRestartTimerFromEntry(entry)}
                            title="Restart stopwatch with this project & description"
                            aria-label={`Restart timer for ${entry.description}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--kimai-muted)] hover:bg-[var(--kimai-green)]/12 hover:text-[var(--kimai-green)]"
                          >
                            <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            data-testid={`kimai-entry-edit-${entry.id}`}
                            onClick={() => onOpenEdit(entry)}
                            title="Edit entry"
                            aria-label={`Edit ${entry.description}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--kimai-muted)] hover:bg-[var(--kimai-brand)]/12 hover:text-[var(--kimai-brand)]"
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            data-testid={`kimai-entry-duplicate-${entry.id}`}
                            onClick={() => onDuplicateEntry(entry)}
                            title="Duplicate entry"
                            aria-label={`Duplicate ${entry.description}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--kimai-muted)] hover:bg-[var(--kimai-brand)]/12 hover:text-[var(--kimai-brand)]"
                          >
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            data-testid={`kimai-entry-delete-${entry.id}`}
                            onClick={() => onDeleteEntry(entry.id)}
                            title="Delete entry"
                            aria-label={`Delete ${entry.description}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--kimai-muted)] hover:bg-[var(--kimai-red)]/12 hover:text-[var(--kimai-red)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
