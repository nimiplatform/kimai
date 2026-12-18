import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  addDaysIso,
  computeWeeklyGrid,
  formatDurationHM,
  formatMoney,
  getMondayOfWeekIso,
  getTodayIso,
  parseIsoDate,
  round2,
} from '../kimai/calculations';
import type { KimaiState } from '../kimai/types';
import type { EntryModalPrefill } from './EntryModal';

const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

export interface WeeklyCalendarViewProps {
  readonly state: KimaiState;
  readonly onQuickLogCell: (prefill: EntryModalPrefill) => void;
}

function formatShortDate(dateIso: string): string {
  const d = parseIsoDate(dateIso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function WeeklyCalendarView({ state, onQuickLogCell }: WeeklyCalendarViewProps) {
  const todayIso = getTodayIso();
  const [weekStartIso, setWeekStartIso] = useState(() => getMondayOfWeekIso(todayIso));

  const grid = useMemo(
    () => computeWeeklyGrid(state, weekStartIso),
    [state, weekStartIso],
  );

  const weekEndIso = grid.weekDates[6];
  const weeklyHours = round2(grid.totalSeconds / 3600);
  const targetHours = Math.max(1, state.settings.weeklyTargetHours);
  const targetPct = Math.min(100, round2((weeklyHours / targetHours) * 100));
  const utilizationPct =
    grid.totalSeconds > 0 ? round2((grid.billableSeconds / grid.totalSeconds) * 100) : 0;

  const maxDaySeconds = Math.max(
    4 * 3600,
    ...grid.dailyTotalSeconds,
  );

  return (
    <div className="space-y-4" data-testid="kimai-calendar-view">
      {/* Week Header & Target Progress */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="kimai-calendar-prev-btn"
            onClick={() => setWeekStartIso((prev) => addDaysIso(prev, -7))}
            aria-label="Previous week"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] hover:border-[var(--kimai-brand)]"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            data-testid="kimai-calendar-today-btn"
            onClick={() => setWeekStartIso(getMondayOfWeekIso(todayIso))}
            className="h-8 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-3 text-xs font-semibold hover:border-[var(--kimai-brand)]"
          >
            This Week
          </button>
          <button
            type="button"
            data-testid="kimai-calendar-next-btn"
            onClick={() => setWeekStartIso((prev) => addDaysIso(prev, 7))}
            aria-label="Next week"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] hover:border-[var(--kimai-brand)]"
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
          <span
            data-testid="kimai-calendar-week-label"
            className="ml-2 text-sm font-bold"
          >
            {formatShortDate(weekStartIso)} – {formatShortDate(weekEndIso)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-5 text-xs">
          <div className="min-w-[180px]">
            <div className="flex justify-between font-medium">
              <span className="text-[var(--kimai-muted)]">Weekly Target</span>
              <span className="tabular-nums font-bold">
                {weeklyHours.toFixed(2)} / {targetHours} h
              </span>
            </div>
            <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-[var(--kimai-surface-subtle)]">
              <div
                className="h-full rounded-full bg-[var(--kimai-brand)] transition-all"
                style={{ width: `${targetPct}%` }}
              />
            </div>
          </div>

          <div className="text-right">
            <div className="text-[11px] text-[var(--kimai-muted)]">Billable Utilization</div>
            <div className="tabular-nums text-sm font-bold text-[var(--kimai-green)]">
              {utilizationPct.toFixed(1)}%
            </div>
          </div>
        </div>
      </div>

      {/* Daily Stacked Bar Visual */}
      <div className="rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--kimai-muted)]">
            Daily Hours Split
          </h2>
          <div className="flex items-center gap-4 text-[11px] text-[var(--kimai-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-[var(--kimai-green)]" aria-hidden="true" />
              Billable ({round2(grid.billableSeconds / 3600).toFixed(2)} h)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-slate-400 dark:bg-slate-600" aria-hidden="true" />
              Non-billable ({round2(grid.nonBillableSeconds / 3600).toFixed(2)} h)
            </span>
          </div>
        </div>
        <div className="grid grid-cols-7 gap-3">
          {grid.weekDates.map((dateIso, i) => {
            const total = grid.dailyTotalSeconds[i];
            const billable = grid.dailyBillableSeconds[i];
            const nonBillable = grid.dailyNonBillableSeconds[i];
            const billablePct = (billable / maxDaySeconds) * 100;
            const nonBillablePct = (nonBillable / maxDaySeconds) * 100;
            const isToday = dateIso === todayIso;
            const isWeekend = i >= 5;

            return (
              <div key={dateIso} className="flex flex-col items-center">
                <div className="tabular-nums mb-1 text-[11px] font-semibold text-[var(--kimai-muted)]">
                  {total > 0 ? `${round2(total / 3600).toFixed(1)}h` : '—'}
                </div>
                <div
                  className={`flex h-24 w-full max-w-[42px] flex-col justify-end overflow-hidden rounded-md border ${
                    isToday
                      ? 'border-[var(--kimai-brand)] bg-[var(--kimai-brand)]/5'
                      : isWeekend
                        ? 'border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)]/70'
                        : 'border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)]'
                  }`}
                >
                  {nonBillable > 0 && (
                    <div
                      className="w-full bg-slate-400 dark:bg-slate-600"
                      style={{ height: `${nonBillablePct}%` }}
                    />
                  )}
                  {billable > 0 && (
                    <div
                      className="w-full bg-[var(--kimai-green)]"
                      style={{ height: `${billablePct}%` }}
                    />
                  )}
                </div>
                <div
                  className={`mt-1.5 text-[11px] font-semibold ${
                    isToday ? 'text-[var(--kimai-brand)]' : 'text-[var(--kimai-muted)]'
                  }`}
                >
                  {DAY_LABELS[i]}
                </div>
                <div className="text-[10px] text-[var(--kimai-muted)]">
                  {dateIso.slice(5)}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Kimai Weekly Hours Grid by Project */}
      <div className="overflow-hidden rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)]">
        <div className="flex items-center justify-between border-b border-[var(--kimai-border)] px-4 py-2.5">
          <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--kimai-muted)]">
            Weekly Hours Grid by Project
          </h2>
          <span className="text-[11px] text-[var(--kimai-muted)]">
            Click any cell to log hours directly into that project &amp; day
          </span>
        </div>
        <div className="overflow-x-auto">
          <table
            data-testid="kimai-weekly-grid"
            className="w-full border-collapse text-xs"
          >
            <thead>
              <tr className="border-b border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] text-[11px] font-semibold uppercase tracking-wide text-[var(--kimai-muted)]">
                <th className="min-w-[220px] px-3.5 py-2.5 text-left">Customer · Project</th>
                {grid.weekDates.map((d, i) => (
                  <th
                    key={d}
                    className={`px-2 py-2.5 text-center ${
                      d === todayIso ? 'text-[var(--kimai-brand)]' : ''
                    } ${i >= 5 ? 'bg-black/[0.02] dark:bg-white/[0.02]' : ''}`}
                  >
                    <div>{DAY_LABELS[i]}</div>
                    <div className="font-normal">{d.slice(5)}</div>
                  </th>
                ))}
                <th className="px-3.5 py-2.5 text-right">Week Total</th>
                <th className="px-3.5 py-2.5 text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--kimai-border)]">
              {grid.rows.map((row) => (
                <tr
                  key={row.projectId}
                  className="hover:bg-[var(--kimai-surface-subtle)]/50"
                >
                  <td className="px-3.5 py-2.5">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: row.color }}
                        aria-hidden="true"
                      />
                      <div>
                        <div className="font-semibold">{row.projectName}</div>
                        <div className="text-[11px] text-[var(--kimai-muted)]">
                          {row.customerName}
                        </div>
                      </div>
                    </div>
                  </td>

                  {row.dailySeconds.map((secs, dayIndex) => {
                    const cellDate = grid.weekDates[dayIndex];
                    const isWeekend = dayIndex >= 5;
                    return (
                      <td
                        key={cellDate}
                        className={`p-1.5 text-center ${
                          isWeekend ? 'bg-black/[0.02] dark:bg-white/[0.02]' : ''
                        }`}
                      >
                        <button
                          type="button"
                          data-testid={`kimai-grid-cell-${row.projectId}-${cellDate}`}
                          onClick={() =>
                            onQuickLogCell({
                              customerId: row.customerId,
                              projectId: row.projectId,
                              date: cellDate,
                            })
                          }
                          title={`Log time for ${row.projectName} on ${cellDate}`}
                          className={`group tabular-nums inline-flex h-8 w-full min-w-[54px] items-center justify-center rounded-md border text-xs transition-colors ${
                            secs > 0
                              ? 'border-[var(--kimai-brand)]/35 bg-[var(--kimai-brand)]/10 font-semibold text-[var(--kimai-text)] hover:border-[var(--kimai-brand)]'
                              : 'border-transparent text-[var(--kimai-muted)]/60 hover:border-[var(--kimai-border)] hover:bg-[var(--kimai-surface-subtle)] hover:text-[var(--kimai-text)]'
                          }`}
                        >
                          {secs > 0 ? (
                            formatDurationHM(secs).replace(' h', '')
                          ) : (
                            <Plus className="h-3 w-3 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
                          )}
                        </button>
                      </td>
                    );
                  })}

                  <td className="tabular-nums whitespace-nowrap px-3.5 py-2.5 text-right font-bold">
                    {row.totalSeconds > 0 ? formatDurationHM(row.totalSeconds) : '0:00 h'}
                  </td>
                  <td className="tabular-nums whitespace-nowrap px-3.5 py-2.5 text-right font-semibold text-[var(--kimai-green)]">
                    {row.revenue > 0 ? formatMoney(row.revenue, row.currency) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] font-bold">
                <td className="px-3.5 py-2.5">Daily Totals</td>
                {grid.dailyTotalSeconds.map((secs, idx) => (
                  <td
                    key={grid.weekDates[idx]}
                    className="tabular-nums px-2 py-2.5 text-center"
                  >
                    {secs > 0 ? formatDurationHM(secs).replace(' h', '') : '—'}
                  </td>
                ))}
                <td className="tabular-nums whitespace-nowrap px-3.5 py-2.5 text-right text-[var(--kimai-brand)]">
                  {formatDurationHM(grid.totalSeconds)}
                </td>
                <td className="tabular-nums whitespace-nowrap px-3.5 py-2.5 text-right text-[var(--kimai-muted)]">
                  {round2(grid.totalSeconds / 3600).toFixed(2)} h
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
