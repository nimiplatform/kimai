import { Download, FileJson, Send } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  addDaysIso,
  computeReportSummary,
  exportTimesheetsToCsv,
  exportTimesheetsToJson,
  formatMoney,
  getMondayOfWeekIso,
  getTodayIso,
  triggerFileDownload,
} from '../kimai/calculations';
import type {
  BudgetHealth,
  CurrencyCode,
  KimaiState,
  VerifiedKimaiServerContext,
} from '../kimai/types';
import { recordIncomeInEzBookkeeping } from '../nimi/ezbookkeeping-consumer';

type ReportPeriod = 'this-week' | 'last-30' | 'all' | 'unbilled';

export interface ReportsViewProps {
  readonly state: KimaiState;
  readonly verifiedServer: VerifiedKimaiServerContext | null;
}

function budgetBarColor(health: BudgetHealth): string {
  if (health === 'over') return 'bg-[var(--kimai-red)]';
  if (health === 'warning') return 'bg-[var(--kimai-amber)]';
  return 'bg-[var(--kimai-green)]';
}

function budgetBadgeColor(health: BudgetHealth): string {
  if (health === 'over') return 'bg-[var(--kimai-red)]/15 text-[var(--kimai-red)]';
  if (health === 'warning') return 'bg-[var(--kimai-amber)]/15 text-[var(--kimai-amber)]';
  return 'bg-[var(--kimai-green)]/15 text-[var(--kimai-green)]';
}

export function ReportsView({ state, verifiedServer }: ReportsViewProps) {
  const [period, setPeriod] = useState<ReportPeriod>('all');
  const [sendingCustomerId, setSendingCustomerId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    readonly tone: 'success' | 'info' | 'error';
    readonly text: string;
  } | null>(null);

  const todayIso = getTodayIso();
  const mondayIso = getMondayOfWeekIso(todayIso);
  const sundayIso = addDaysIso(mondayIso, 6);
  const thirtyDaysAgo = addDaysIso(todayIso, -30);

  const scopedEntries = useMemo(() => {
    return state.timesheets.filter((entry) => {
      if (period === 'this-week') {
        return entry.date >= mondayIso && entry.date <= sundayIso;
      }
      if (period === 'last-30') {
        return entry.date >= thirtyDaysAgo;
      }
      if (period === 'unbilled') {
        return entry.billable && !entry.exported;
      }
      return true;
    });
  }, [state.timesheets, period, mondayIso, sundayIso, thirtyDaysAgo]);

  const summary = useMemo(
    () => computeReportSummary(scopedEntries, state),
    [scopedEntries, state],
  );

  const handleExportCsv = () => {
    const csv = exportTimesheetsToCsv(scopedEntries, state);
    triggerFileDownload(`kimai-report-${period}-${todayIso}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const handleExportJson = () => {
    const json = exportTimesheetsToJson(scopedEntries, state);
    triggerFileDownload(
      `kimai-report-${period}-${todayIso}.json`,
      json,
      'application/json;charset=utf-8',
    );
  };

  const handleRecordCustomerIncome = async (
    customerId: string,
    customerName: string,
    amount: number,
    currency: CurrencyCode,
    billableHours: number,
  ) => {
    setSendingCustomerId(customerId);
    setFeedback(null);
    const customerEntries = scopedEntries.filter(
      (entry) => entry.customerId === customerId && entry.billable,
    );
    const unbilledCustomerEntries = customerEntries.filter((entry) => !entry.exported);
    const supportingEntries =
      unbilledCustomerEntries.length > 0 ? unbilledCustomerEntries : customerEntries;

    const outcome = await recordIncomeInEzBookkeeping({
      amount,
      currency,
      comment: `Kimai Freelance Income: ${customerName} (${billableHours.toFixed(2)}h billable)`,
      date: todayIso,
      verifiedServer,
      sourceEntries: supportingEntries,
    });
    setSendingCustomerId(null);

    if (outcome.status === 'connection-required') return;
    if (outcome.status === 'completed') {
      setFeedback({
        tone: 'success',
        text: `Recorded ${formatMoney(outcome.entry.amount, currency)} income for ${customerName} in ezBookkeeping (${outcome.entry.accountName}).`,
      });
      return;
    }
    setFeedback({
      tone: outcome.status === 'failed' || outcome.status === 'blocked-unverified' ? 'error' : 'info',
      text: outcome.message,
    });
  };

  return (
    <div className="space-y-4" data-testid="kimai-reports-view">
      {/* Period Selector & Exports */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'this-week', label: 'This Week' },
              { id: 'last-30', label: 'Last 30 Days' },
              { id: 'unbilled', label: 'Unbilled Only' },
              { id: 'all', label: 'All Time' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`kimai-report-period-${item.id}`}
              onClick={() => setPeriod(item.id)}
              className={`h-8 rounded-md px-3 text-xs font-semibold transition-colors ${
                period === item.id
                  ? 'bg-[var(--kimai-brand)] text-white'
                  : 'border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] text-[var(--kimai-muted)] hover:text-[var(--kimai-text)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="kimai-report-export-csv"
            onClick={handleExportCsv}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2.5 text-xs font-medium hover:border-[var(--kimai-brand)]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            data-testid="kimai-report-export-json"
            onClick={handleExportJson}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2.5 text-xs font-medium hover:border-[var(--kimai-brand)]"
          >
            <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export JSON</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.tone === 'error' ? 'alert' : 'status'}
          className={`rounded-md border px-3.5 py-2.5 text-xs font-medium ${
            feedback.tone === 'success'
              ? 'border-[var(--kimai-green)]/40 bg-[var(--kimai-green)]/10 text-[var(--kimai-green)]'
              : feedback.tone === 'error'
                ? 'border-[var(--kimai-red)]/40 bg-[var(--kimai-red)]/10 text-[var(--kimai-red)]'
                : 'border-[var(--kimai-brand)]/40 bg-[var(--kimai-brand)]/10 text-[var(--kimai-brand)]'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Billable vs Non-billable Utilization & Revenue Rollup */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-4">
          <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--kimai-muted)]">
            Billable vs. Non-Billable Utilization
          </h2>
          <div className="mt-3 flex items-baseline justify-between">
            <span
              data-testid="kimai-report-utilization"
              className="tabular-nums text-3xl font-bold text-[var(--kimai-green)]"
            >
              {summary.utilizationPct.toFixed(1)}%
            </span>
            <span className="tabular-nums text-xs text-[var(--kimai-muted)]">
              {summary.totalHours.toFixed(2)} h total
            </span>
          </div>
          <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-[var(--kimai-surface-subtle)]">
            <div
              className="h-full bg-[var(--kimai-green)] transition-all"
              style={{ width: `${summary.utilizationPct}%` }}
            />
            <div
              className="h-full bg-slate-400 dark:bg-slate-600 transition-all"
              style={{ width: `${Math.max(0, 100 - summary.utilizationPct)}%` }}
            />
          </div>
          <div className="mt-2.5 flex justify-between text-xs">
            <span className="font-medium text-[var(--kimai-green)]">
              Billable: {summary.billableHours.toFixed(2)} h
            </span>
            <span className="text-[var(--kimai-muted)]">
              Non-billable: {summary.nonBillableHours.toFixed(2)} h
            </span>
          </div>
        </div>

        <div className="rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-4 lg:col-span-2">
          <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--kimai-muted)]">
            Revenue by Currency
          </h2>
          {summary.byCurrency.length === 0 ? (
            <p className="mt-3 text-xs text-[var(--kimai-muted)]">
              No billable entries in this reporting period.
            </p>
          ) : (
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {summary.byCurrency.map((item) => (
                <div
                  key={item.currency}
                  className="rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] p-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="rounded bg-[var(--kimai-brand)]/12 px-2 py-0.5 text-[11px] font-bold text-[var(--kimai-brand)]">
                      {item.currency}
                    </span>
                    <span className="tabular-nums text-[11px] text-[var(--kimai-muted)]">
                      {item.billableHours.toFixed(2)} billable h
                    </span>
                  </div>
                  <div className="tabular-nums mt-2 text-lg font-bold">
                    {formatMoney(item.totalRevenue, item.currency)}
                  </div>
                  <div className="mt-1 flex justify-between text-[11px]">
                    <span className="text-[var(--kimai-amber)]">
                      Unbilled: {formatMoney(item.unbilledRevenue, item.currency)}
                    </span>
                    <span className="text-[var(--kimai-green)]">
                      Billed: {formatMoney(item.exportedRevenue, item.currency)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Revenue Summary by Customer */}
      <div className="overflow-hidden rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)]">
        <div className="border-b border-[var(--kimai-border)] px-4 py-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--kimai-muted)]">
            Revenue Summary by Customer
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] text-[11px] font-semibold uppercase tracking-wide text-[var(--kimai-muted)]">
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5 text-right">Entries</th>
                <th className="px-4 py-2.5 text-right">Total Hours</th>
                <th className="px-4 py-2.5 text-right">Billable %</th>
                <th className="px-4 py-2.5 text-right">Unbilled</th>
                <th className="px-4 py-2.5 text-right">Billed</th>
                <th className="px-4 py-2.5 text-right">Total Revenue</th>
                <th className="px-4 py-2.5 text-right">Ledger</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--kimai-border)]">
              {summary.byCustomer.map((row) => {
                const sendAmount =
                  row.unbilledRevenue > 0 ? row.unbilledRevenue : row.totalRevenue;
                return (
                  <tr key={row.customerId} className="hover:bg-[var(--kimai-surface-subtle)]/60">
                    <td className="px-4 py-2.5 font-semibold">
                      <span className="inline-flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: row.color }}
                          aria-hidden="true"
                        />
                        {row.customerName}
                      </span>
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right text-[var(--kimai-muted)]">
                      {row.entryCount}
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right font-medium">
                      {row.totalHours.toFixed(2)} h
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right">
                      {row.utilizationPct.toFixed(0)}%
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right text-[var(--kimai-amber)]">
                      {formatMoney(row.unbilledRevenue, row.currency)}
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right text-[var(--kimai-muted)]">
                      {formatMoney(row.exportedRevenue, row.currency)}
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right font-bold text-[var(--kimai-green)]">
                      {formatMoney(row.totalRevenue, row.currency)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {sendAmount > 0 ? (
                        <button
                          type="button"
                          data-testid={`kimai-report-ezbookkeeping-${row.customerId}`}
                          disabled={sendingCustomerId === row.customerId}
                          onClick={() =>
                            handleRecordCustomerIncome(
                              row.customerId,
                              row.customerName,
                              sendAmount,
                              row.currency,
                              row.billableHours,
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2 py-1 text-[11px] font-medium hover:border-[var(--kimai-green)] hover:text-[var(--kimai-green)] disabled:opacity-45"
                        >
                          <Send className="h-3 w-3" aria-hidden="true" />
                          <span>
                            {sendingCustomerId === row.customerId
                              ? 'Sending...'
                              : 'ezBookkeeping'}
                          </span>
                        </button>
                      ) : (
                        <span className="text-[var(--kimai-muted)]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Project Revenue & Budget Burn */}
      <div className="overflow-hidden rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)]">
        <div className="border-b border-[var(--kimai-border)] px-4 py-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--kimai-muted)]">
            Project Revenue &amp; Budget Burn
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] text-[11px] font-semibold uppercase tracking-wide text-[var(--kimai-muted)]">
                <th className="px-4 py-2.5">Project</th>
                <th className="px-4 py-2.5 text-right">Hours</th>
                <th className="px-4 py-2.5 text-right">Revenue</th>
                <th className="min-w-[190px] px-4 py-2.5">Hours Budget</th>
                <th className="min-w-[190px] px-4 py-2.5">Money Budget</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--kimai-border)]">
              {summary.byProject.map((row) => (
                <tr key={row.projectId} className="hover:bg-[var(--kimai-surface-subtle)]/60">
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2 font-semibold">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: row.color }}
                        aria-hidden="true"
                      />
                      <span>{row.projectName}</span>
                    </div>
                    <div className="pl-4 text-[11px] text-[var(--kimai-muted)]">
                      {row.customerName}
                    </div>
                  </td>
                  <td className="tabular-nums px-4 py-2.5 text-right font-medium">
                    {row.totalHours.toFixed(2)} h
                  </td>
                  <td className="tabular-nums px-4 py-2.5 text-right font-semibold text-[var(--kimai-green)]">
                    {formatMoney(row.totalRevenue, row.currency)}
                  </td>
                  <td className="px-4 py-2.5">
                    {row.budget.hoursBudget !== null && row.budget.hoursPct !== null ? (
                      <div>
                        <div className="mb-1 flex items-center justify-between text-[11px]">
                          <span className="tabular-nums">
                            {row.budget.hoursUsed.toFixed(1)} / {row.budget.hoursBudget} h
                          </span>
                          <span
                            className={`tabular-nums rounded px-1.5 py-0.5 text-[10px] font-bold ${budgetBadgeColor(row.budget.hoursHealth)}`}
                          >
                            {row.budget.hoursPct.toFixed(0)}%
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--kimai-surface-subtle)]">
                          <div
                            className={`h-full rounded-full ${budgetBarColor(row.budget.hoursHealth)}`}
                            style={{ width: `${Math.min(100, row.budget.hoursPct)}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <span className="text-[var(--kimai-muted)]">No hours budget</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    {row.budget.moneyBudget !== null && row.budget.moneyPct !== null ? (
                      <div>
                        <div className="mb-1 flex items-center justify-between text-[11px]">
                          <span className="tabular-nums">
                            {formatMoney(row.budget.moneyUsed, row.budget.currency)} /{' '}
                            {formatMoney(row.budget.moneyBudget, row.budget.currency)}
                          </span>
                          <span
                            className={`tabular-nums rounded px-1.5 py-0.5 text-[10px] font-bold ${budgetBadgeColor(row.budget.moneyHealth)}`}
                          >
                            {row.budget.moneyPct.toFixed(0)}%
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--kimai-surface-subtle)]">
                          <div
                            className={`h-full rounded-full ${budgetBarColor(row.budget.moneyHealth)}`}
                            style={{ width: `${Math.min(100, row.budget.moneyPct)}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <span className="text-[var(--kimai-muted)]">No money budget</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
