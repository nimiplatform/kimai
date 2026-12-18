import { X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  addSecondsToTime,
  computeSecondsBetweenTimes,
  formatMoney,
  getTodayIso,
  resolveEntryCurrency,
  resolveHourlyRate,
  round2,
} from '../kimai/calculations';
import type { KimaiState, TimesheetEntry } from '../kimai/types';

export interface EntryModalPrefill {
  readonly customerId?: string;
  readonly projectId?: string;
  readonly activityId?: string;
  readonly date?: string;
}

export interface EntryModalProps {
  readonly open: boolean;
  readonly state: KimaiState;
  readonly editing: TimesheetEntry | null;
  readonly prefill?: EntryModalPrefill | null;
  readonly onClose: () => void;
  readonly onSave: (
    entry: Omit<TimesheetEntry, 'id' | 'createdAt'>,
    editingId: string | null,
  ) => void;
}

export function EntryModal({
  open,
  state,
  editing,
  prefill,
  onClose,
  onSave,
}: EntryModalProps) {
  const defaultCustomer =
    editing?.customerId ??
    prefill?.customerId ??
    state.customers[0]?.id ??
    '';
  const defaultProject =
    editing?.projectId ??
    prefill?.projectId ??
    state.projects.find((p) => p.customerId === defaultCustomer)?.id ??
    state.projects[0]?.id ??
    '';
  const defaultActivity =
    editing?.activityId ??
    prefill?.activityId ??
    state.activities[0]?.id ??
    '';

  const [date, setDate] = useState(editing?.date ?? prefill?.date ?? getTodayIso());
  const [startTime, setStartTime] = useState(editing?.startTime ?? '09:00');
  const [endTime, setEndTime] = useState(editing?.endTime ?? '10:30');
  const [durationHoursInput, setDurationHoursInput] = useState(
    editing ? String(round2(editing.durationSeconds / 3600)) : '1.5',
  );
  const [customerId, setCustomerId] = useState(defaultCustomer);
  const [projectId, setProjectId] = useState(defaultProject);
  const [activityId, setActivityId] = useState(defaultActivity);
  const [description, setDescription] = useState(editing?.description ?? '');
  const [tagsText, setTagsText] = useState(editing?.tags.join(', ') ?? '');
  const [billable, setBillable] = useState(editing?.billable ?? true);
  const [exported, setExported] = useState(editing?.exported ?? false);
  const [rateOverrideText, setRateOverrideText] = useState(
    editing?.hourlyRateOverride !== null && editing?.hourlyRateOverride !== undefined
      ? String(editing.hourlyRateOverride)
      : '',
  );
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const custId =
      editing?.customerId ?? prefill?.customerId ?? state.customers[0]?.id ?? '';
    const projId =
      editing?.projectId ??
      prefill?.projectId ??
      state.projects.find((p) => p.customerId === custId)?.id ??
      state.projects[0]?.id ??
      '';
    const actId =
      editing?.activityId ?? prefill?.activityId ?? state.activities[0]?.id ?? '';

    setDate(editing?.date ?? prefill?.date ?? getTodayIso());
    setStartTime(editing?.startTime ?? '09:00');
    setEndTime(editing?.endTime ?? '10:30');
    setDurationHoursInput(
      editing ? String(round2(editing.durationSeconds / 3600)) : '1.5',
    );
    setCustomerId(custId);
    setProjectId(projId);
    setActivityId(actId);
    setDescription(editing?.description ?? '');
    setTagsText(editing?.tags.join(', ') ?? '');
    setBillable(editing?.billable ?? true);
    setExported(editing?.exported ?? false);
    setRateOverrideText(
      editing?.hourlyRateOverride !== null && editing?.hourlyRateOverride !== undefined
        ? String(editing.hourlyRateOverride)
        : '',
    );
    setError('');
  }, [open, editing, prefill, state.customers, state.projects, state.activities]);

  const customerProjects = useMemo(
    () => state.projects.filter((p) => p.customerId === customerId),
    [state.projects, customerId],
  );

  const availableActivities = useMemo(
    () =>
      state.activities.filter(
        (a) => a.projectId === null || a.projectId === projectId,
      ),
    [state.activities, projectId],
  );

  if (!open) return null;

  const parsedDurationHours = Number.parseFloat(durationHoursInput);
  const durationSeconds =
    Number.isFinite(parsedDurationHours) && parsedDurationHours > 0
      ? Math.round(parsedDurationHours * 3600)
      : 0;

  const parsedOverride =
    rateOverrideText.trim() !== '' && Number.isFinite(Number(rateOverrideText))
      ? Number(rateOverrideText)
      : null;

  const customer = state.customers.find((c) => c.id === customerId);
  const project = state.projects.find((p) => p.id === projectId);
  const activity = state.activities.find((a) => a.id === activityId);
  const effectiveRate = resolveHourlyRate(
    { hourlyRateOverride: parsedOverride },
    customer,
    project,
    activity,
    state.settings.defaultHourlyRate,
  );
  const currency = resolveEntryCurrency(customer, state.settings.defaultCurrency);
  const previewAmount = billable ? round2((durationSeconds / 3600) * effectiveRate) : 0;

  const handleTimeRangeChange = (nextStart: string, nextEnd: string) => {
    setStartTime(nextStart);
    setEndTime(nextEnd);
    const secs = computeSecondsBetweenTimes(nextStart, nextEnd);
    if (secs !== null && secs > 0) {
      setDurationHoursInput(String(round2(secs / 3600)));
    }
  };

  const handleDurationInputChange = (val: string) => {
    setDurationHoursInput(val);
    const hours = Number.parseFloat(val);
    if (Number.isFinite(hours) && hours > 0) {
      setEndTime(addSecondsToTime(startTime, Math.round(hours * 3600)));
    }
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!customerId || !projectId || !activityId) {
      setError('Select a customer, project, and activity.');
      return;
    }
    if (durationSeconds < 60) {
      setError('Duration must be at least 1 minute (0.02 h).');
      return;
    }

    const tags = tagsText
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);

    onSave(
      {
        customerId,
        projectId,
        activityId,
        date,
        startTime,
        endTime,
        durationSeconds,
        description: description.trim() || `${activity?.name ?? 'Work'} session`,
        tags,
        billable,
        exported,
        hourlyRateOverride: parsedOverride,
      },
      editing?.id ?? null,
    );
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kimai-entry-modal-title"
        data-testid="kimai-entry-modal"
        className="w-full max-w-lg rounded-xl border border-[var(--kimai-border)] bg-[var(--kimai-surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--kimai-border)] px-5 py-3.5">
          <h2 id="kimai-entry-modal-title" className="text-sm font-bold">
            {editing ? 'Edit Timesheet Entry' : 'Log Time Entry'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close entry dialog"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--kimai-muted)] hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 px-5 py-4 text-xs">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-[var(--kimai-red)]/40 bg-[var(--kimai-red)]/10 px-3 py-2 text-[var(--kimai-red)]"
            >
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="col-span-2 sm:col-span-1">
              <label htmlFor="entry-date" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                Date
              </label>
              <input
                id="entry-date"
                data-testid="kimai-entry-date"
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
              />
            </div>
            <div>
              <label htmlFor="entry-start" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                Start
              </label>
              <input
                id="entry-start"
                data-testid="kimai-entry-start"
                type="time"
                value={startTime}
                onChange={(e) => handleTimeRangeChange(e.target.value, endTime)}
                className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
              />
            </div>
            <div>
              <label htmlFor="entry-end" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                End
              </label>
              <input
                id="entry-end"
                data-testid="kimai-entry-end"
                type="time"
                value={endTime}
                onChange={(e) => handleTimeRangeChange(startTime, e.target.value)}
                className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
              />
            </div>
            <div>
              <label htmlFor="entry-hours" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                Hours
              </label>
              <input
                id="entry-hours"
                data-testid="kimai-entry-hours"
                type="number"
                step="0.05"
                min="0.05"
                max="24"
                required
                value={durationHoursInput}
                onChange={(e) => handleDurationInputChange(e.target.value)}
                className="tabular-nums w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="entry-customer" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                Customer
              </label>
              <select
                id="entry-customer"
                data-testid="kimai-entry-customer"
                value={customerId}
                onChange={(e) => {
                  const nextCust = e.target.value;
                  setCustomerId(nextCust);
                  const firstProj = state.projects.find((p) => p.customerId === nextCust);
                  setProjectId(firstProj?.id ?? '');
                }}
                className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
              >
                {state.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({formatMoney(c.hourlyRate, c.currency)}/h)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="entry-project" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                Project
              </label>
              <select
                id="entry-project"
                data-testid="kimai-entry-project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
              >
                {customerProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="entry-activity" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                Activity
              </label>
              <select
                id="entry-activity"
                data-testid="kimai-entry-activity"
                value={activityId}
                onChange={(e) => {
                  setActivityId(e.target.value);
                  const act = state.activities.find((a) => a.id === e.target.value);
                  if (act && !editing) {
                    setBillable(act.billableDefault);
                  }
                }}
                className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
              >
                {availableActivities.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="entry-rate-override" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                Hourly Rate Override ({currency})
              </label>
              <input
                id="entry-rate-override"
                data-testid="kimai-entry-rate-override"
                type="number"
                step="0.01"
                min="0"
                placeholder={`Inherited: ${effectiveRate}`}
                value={rateOverrideText}
                onChange={(e) => setRateOverrideText(e.target.value)}
                className="tabular-nums w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
              />
            </div>
          </div>

          <div>
            <label htmlFor="entry-description" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
              Description
            </label>
            <textarea
              id="entry-description"
              data-testid="kimai-entry-description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Summarize deliverables, tickets, or milestones completed..."
              className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
            />
          </div>

          <div>
            <label htmlFor="entry-tags" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
              Tags (comma-separated)
            </label>
            <input
              id="entry-tags"
              data-testid="kimai-entry-tags"
              type="text"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder="oauth2, backend, sprint-4"
              className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-3 py-2.5">
            <div className="flex items-center gap-4">
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
                <input
                  type="checkbox"
                  data-testid="kimai-entry-billable"
                  checked={billable}
                  onChange={(e) => setBillable(e.target.checked)}
                />
                <span>Billable</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
                <input
                  type="checkbox"
                  data-testid="kimai-entry-exported"
                  checked={exported}
                  onChange={(e) => setExported(e.target.checked)}
                />
                <span>Exported / Billed</span>
              </label>
            </div>
            <div className="tabular-nums text-right">
              <span className="text-[var(--kimai-muted)]">Estimated revenue: </span>
              <strong className="text-sm text-[var(--kimai-green)]">
                {formatMoney(previewAmount, currency)}
              </strong>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[var(--kimai-border)] px-3.5 py-2 font-semibold text-[var(--kimai-muted)] hover:text-[var(--kimai-text)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="kimai-entry-save-btn"
              className="rounded-md bg-[var(--kimai-brand)] px-4 py-2 font-semibold text-white hover:bg-[var(--kimai-brand-hover)]"
            >
              {editing ? 'Save Changes' : 'Log Entry'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
