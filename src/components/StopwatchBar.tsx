import { DollarSign, Play, Square, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  formatDurationHMS,
  formatMoney,
  resolveEntryCurrency,
  resolveHourlyRate,
} from '../kimai/calculations';
import type { ActiveTimer, KimaiState } from '../kimai/types';

export interface StopwatchDraftSelection {
  readonly customerId: string;
  readonly projectId: string;
  readonly activityId: string;
  readonly description: string;
  readonly billable: boolean;
}

export interface StopwatchBarProps {
  readonly state: KimaiState;
  readonly draft: StopwatchDraftSelection;
  readonly onChangeDraft: (next: StopwatchDraftSelection) => void;
  readonly onStart: (draft: StopwatchDraftSelection) => void;
  readonly onStopAndLog: () => void;
  readonly onDiscard: () => void;
  readonly onUpdateActiveTimer: (patch: Partial<ActiveTimer>) => void;
}

export function StopwatchBar({
  state,
  draft,
  onChangeDraft,
  onStart,
  onStopAndLog,
  onDiscard,
  onUpdateActiveTimer,
}: StopwatchBarProps) {
  const active = state.activeTimer;
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [active]);

  const currentCustomerId = active?.customerId ?? draft.customerId;
  const currentProjectId = active?.projectId ?? draft.projectId;
  const currentActivityId = active?.activityId ?? draft.activityId;
  const currentDescription = active?.description ?? draft.description;
  const currentBillable = active?.billable ?? draft.billable;

  const customerProjects = useMemo(
    () =>
      state.projects.filter(
        (p) => p.visible && (!currentCustomerId || p.customerId === currentCustomerId),
      ),
    [state.projects, currentCustomerId],
  );

  const availableActivities = useMemo(
    () =>
      state.activities.filter(
        (a) => a.visible && (a.projectId === null || a.projectId === currentProjectId),
      ),
    [state.activities, currentProjectId],
  );

  const elapsedSeconds = useMemo(() => {
    if (!active) return 0;
    const startedMs = Date.parse(active.startedAtIso);
    if (!Number.isFinite(startedMs)) return 0;
    return Math.max(0, Math.floor((nowMs - startedMs) / 1000));
  }, [active, nowMs]);

  const customer = state.customers.find((c) => c.id === currentCustomerId);
  const project = state.projects.find((p) => p.id === currentProjectId);
  const activity = state.activities.find((a) => a.id === currentActivityId);

  const effectiveRate = resolveHourlyRate(
    { hourlyRateOverride: null },
    customer,
    project,
    activity,
    state.settings.defaultHourlyRate,
  );
  const currency = resolveEntryCurrency(customer, state.settings.defaultCurrency);
  const liveValue = currentBillable ? (elapsedSeconds / 3600) * effectiveRate : 0;

  const handleCustomerChange = (nextCustomerId: string) => {
    const firstProject =
      state.projects.find((p) => p.visible && p.customerId === nextCustomerId) ??
      state.projects.find((p) => p.customerId === nextCustomerId);
    const nextProjectId = firstProject?.id ?? '';
    const nextActivity =
      state.activities.find(
        (a) => a.visible && (a.projectId === null || a.projectId === nextProjectId),
      ) ?? state.activities[0];
    const nextActivityId = nextActivity?.id ?? currentActivityId;

    if (active) {
      onUpdateActiveTimer({
        customerId: nextCustomerId,
        projectId: nextProjectId,
        activityId: nextActivityId,
      });
    } else {
      onChangeDraft({
        ...draft,
        customerId: nextCustomerId,
        projectId: nextProjectId,
        activityId: nextActivityId,
      });
    }
  };

  const handleProjectChange = (nextProjectId: string) => {
    const selectedProj = state.projects.find((p) => p.id === nextProjectId);
    const nextCustomerId = selectedProj?.customerId ?? currentCustomerId;
    if (active) {
      onUpdateActiveTimer({ customerId: nextCustomerId, projectId: nextProjectId });
    } else {
      onChangeDraft({ ...draft, customerId: nextCustomerId, projectId: nextProjectId });
    }
  };

  const handleActivityChange = (nextActivityId: string) => {
    const act = state.activities.find((a) => a.id === nextActivityId);
    const billable = act ? act.billableDefault : currentBillable;
    if (active) {
      onUpdateActiveTimer({ activityId: nextActivityId, billable });
    } else {
      onChangeDraft({ ...draft, activityId: nextActivityId, billable });
    }
  };

  const handleDescriptionChange = (value: string) => {
    if (active) {
      onUpdateActiveTimer({ description: value });
    } else {
      onChangeDraft({ ...draft, description: value });
    }
  };

  const handleBillableToggle = () => {
    if (active) {
      onUpdateActiveTimer({ billable: !active.billable });
    } else {
      onChangeDraft({ ...draft, billable: !draft.billable });
    }
  };

  const canStart = Boolean(currentCustomerId && currentProjectId && currentActivityId);

  return (
    <section
      aria-label="Live Stopwatch"
      data-testid="kimai-stopwatch-bar"
      className={`border-b transition-colors ${
        active
          ? 'border-[var(--kimai-green)]/40 bg-[var(--kimai-green)]/5'
          : 'border-[var(--kimai-border)] bg-[var(--kimai-surface)]'
      }`}
    >
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-2 px-4 py-2.5 sm:px-6">
        {/* Customer */}
        <select
          aria-label="Stopwatch customer"
          data-testid="kimai-timer-customer"
          value={currentCustomerId}
          onChange={(e) => handleCustomerChange(e.target.value)}
          className="h-9 min-w-[145px] max-w-[185px] rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 text-xs font-medium text-[var(--kimai-text)] focus:border-[var(--kimai-brand)] focus:outline-none"
        >
          {state.customers
            .filter((c) => c.visible || c.id === currentCustomerId)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>

        {/* Project */}
        <select
          aria-label="Stopwatch project"
          data-testid="kimai-timer-project"
          value={currentProjectId}
          onChange={(e) => handleProjectChange(e.target.value)}
          className="h-9 min-w-[165px] max-w-[220px] rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 text-xs font-medium text-[var(--kimai-text)] focus:border-[var(--kimai-brand)] focus:outline-none"
        >
          {customerProjects.length === 0 ? (
            <option value="">No project</option>
          ) : (
            customerProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))
          )}
        </select>

        {/* Activity */}
        <select
          aria-label="Stopwatch activity"
          data-testid="kimai-timer-activity"
          value={currentActivityId}
          onChange={(e) => handleActivityChange(e.target.value)}
          className="h-9 min-w-[155px] max-w-[205px] rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 text-xs font-medium text-[var(--kimai-text)] focus:border-[var(--kimai-brand)] focus:outline-none"
        >
          {availableActivities.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>

        {/* Description */}
        <input
          type="text"
          aria-label="Stopwatch work description"
          data-testid="kimai-timer-description"
          value={currentDescription}
          onChange={(e) => handleDescriptionChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !active && canStart) {
              onStart({
                customerId: currentCustomerId,
                projectId: currentProjectId,
                activityId: currentActivityId,
                description: currentDescription,
                billable: currentBillable,
              });
            }
          }}
          placeholder="What are you working on?"
          className="h-9 min-w-[180px] flex-1 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-3 text-xs text-[var(--kimai-text)] placeholder:text-[var(--kimai-muted)] focus:border-[var(--kimai-brand)] focus:outline-none"
        />

        {/* Billable Toggle */}
        <button
          type="button"
          data-testid="kimai-timer-billable"
          aria-pressed={currentBillable}
          onClick={handleBillableToggle}
          title={
            currentBillable
              ? `Billable at ${formatMoney(effectiveRate, currency)}/h`
              : 'Non-billable time'
          }
          className={`inline-flex h-9 items-center gap-1 rounded-md border px-2.5 text-xs font-semibold transition-colors ${
            currentBillable
              ? 'border-[var(--kimai-green)]/50 bg-[var(--kimai-green)]/12 text-[var(--kimai-green)]'
              : 'border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] text-[var(--kimai-muted)]'
          }`}
        >
          <DollarSign className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{currentBillable ? 'Billable' : 'Non-billable'}</span>
        </button>

        {/* Elapsed Readout */}
        <div className="flex items-center gap-2 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-3 py-1.5">
          <span
            aria-hidden="true"
            className={`h-2 w-2 rounded-full ${
              active ? 'kimai-ticktac-dot bg-[var(--kimai-green)]' : 'bg-[var(--kimai-muted)]/40'
            }`}
          />
          <span
            data-testid="kimai-timer-elapsed"
            className="tabular-nums font-mono text-sm font-bold tracking-tight"
          >
            {formatDurationHMS(elapsedSeconds)}
          </span>
          {active && currentBillable && effectiveRate > 0 && (
            <span className="tabular-nums hidden text-[11px] font-medium text-[var(--kimai-muted)] sm:inline">
              · {formatMoney(liveValue, currency)}
            </span>
          )}
        </div>

        {/* Controls */}
        {!active ? (
          <button
            type="button"
            data-testid="kimai-timer-start-btn"
            disabled={!canStart}
            onClick={() =>
              onStart({
                customerId: currentCustomerId,
                projectId: currentProjectId,
                activityId: currentActivityId,
                description: currentDescription,
                billable: currentBillable,
              })
            }
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--kimai-green)] px-3.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[var(--kimai-green-hover)] disabled:opacity-45"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            <span>Start</span>
          </button>
        ) : (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="kimai-timer-stop-btn"
              onClick={onStopAndLog}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[var(--kimai-red)] px-3.5 text-xs font-semibold text-white shadow-xs transition-colors hover:brightness-95"
            >
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              <span>Stop &amp; Log</span>
            </button>
            <button
              type="button"
              data-testid="kimai-timer-discard-btn"
              onClick={onDiscard}
              aria-label="Discard running timer"
              title="Discard running timer without logging"
              className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] text-[var(--kimai-muted)] hover:border-[var(--kimai-red)]/50 hover:text-[var(--kimai-red)]"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
