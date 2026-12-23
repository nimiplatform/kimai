import {
  AlertTriangle,
  BarChart3,
  Briefcase,
  CalendarDays,
  Clock,
  Layers,
  LogOut,
  Monitor,
  Moon,
  RefreshCw,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivitiesView } from './components/ActivitiesView';
import { AiAssistantDrawer } from './components/AiAssistantDrawer';
import { ConnectKimaiView } from './components/ConnectKimaiView';
import { CustomersProjectsView } from './components/CustomersProjectsView';
import { EntryModal, type EntryModalPrefill } from './components/EntryModal';
import { ReportsView } from './components/ReportsView';
import { StopwatchBar, type StopwatchDraftSelection } from './components/StopwatchBar';
import { TimesheetsView } from './components/TimesheetsView';
import { WeeklyCalendarView } from './components/WeeklyCalendarView';
import {
  createKimaiActivity,
  createKimaiCustomer,
  createKimaiProject,
  createKimaiTimesheet,
  deleteKimaiTimesheetConfirmed,
  startKimaiActiveTimer,
  stopKimaiActiveTimer,
  syncKimaiWorkspace,
  updateKimaiTimesheet,
} from './kimai/api';
import {
  addSecondsToTime,
  DEFAULT_TIMESHEET_FILTER,
  getTodayIso,
} from './kimai/calculations';
import {
  createEmptyKimaiState,
  KIMAI_THEME_STORAGE_KEY,
  type ActiveTimer,
  type Activity,
  type Customer,
  type KimaiState,
  type Project,
  type ThemePreference,
  type TimesheetEntry,
  type TimesheetFilter,
  type VerifiedKimaiServerContext,
} from './kimai/types';
import type { ParsedTimesheetDraft } from './nimi/assistant';
import { attachPassiveNimiLifecycle } from './nimi/runtime';
import type {
  KimaiHostConnectionProfile,
  KimaiHostReconnectHint,
} from './nimi-elements';

type NavTab = 'timesheets' | 'calendar' | 'reports' | 'projects' | 'activities';

function loadInitialTheme(): ThemePreference {
  if (typeof window === 'undefined' || !window.localStorage) return 'system';
  const stored = window.localStorage.getItem(KIMAI_THEME_STORAGE_KEY);
  if (stored === 'light' || stored === 'dark' || stored === 'system') return stored;
  return 'system';
}

function buildStopwatchDraft(state: KimaiState): StopwatchDraftSelection {
  const customerId = state.customers[0]?.id ?? '';
  const projectId =
    state.projects.find((p) => p.customerId === customerId)?.id
    ?? state.projects[0]?.id
    ?? '';
  const activity = state.activities[0];
  return {
    customerId,
    projectId,
    activityId: activity?.id ?? '',
    description: '',
    billable: activity?.billableDefault ?? true,
  };
}

export function App() {
  const [booting, setBooting] = useState(true);
  const [connection, setConnection] = useState<KimaiHostConnectionProfile | null>(null);
  const [reconnectHint, setReconnectHint] = useState<KimaiHostReconnectHint | null>(null);
  const [state, setState] = useState<KimaiState>(() => createEmptyKimaiState(loadInitialTheme()));

  const [activeTab, setActiveTab] = useState<NavTab>('timesheets');
  const [filter, setFilter] = useState<TimesheetFilter>(DEFAULT_TIMESHEET_FILTER);
  const [stopwatchDraft, setStopwatchDraft] = useState<StopwatchDraftSelection>(() =>
    buildStopwatchDraft(state),
  );

  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TimesheetEntry | null>(null);
  const [entryPrefill, setEntryPrefill] = useState<EntryModalPrefill | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [sessionResetNonce, setSessionResetNonce] = useState(0);

  const syncVersionRef = useRef(0);
  const hostAvailable = typeof window !== 'undefined' && Boolean(window.kimaiNimiHost);

  const projectMap = useMemo(
    () => new Map(state.projects.map((p) => [p.id, p])),
    [state.projects],
  );

  const verifiedServer: VerifiedKimaiServerContext | null = useMemo(() => {
    if (!connection) return null;
    return {
      sourceKind: 'live-kimai-server',
      serverOrigin: connection.serverOrigin,
      serverLabel: connection.serverLabel,
      serverVersion: connection.serverVersion,
    };
  }, [connection]);

  // Apply light/dark/system surface tone
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (state.settings.theme === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', state.settings.theme);
    try {
      window.localStorage.setItem(KIMAI_THEME_STORAGE_KEY, state.settings.theme);
    } catch {
      // Ignore storage error
    }
  }, [state.settings.theme]);

  // Hard-cut App Shell 0.28.0 passive lifecycle observer
  useEffect(() => {
    return attachPassiveNimiLifecycle({
      onAccountSessionCleared: () => {
        setSessionResetNonce((n) => n + 1);
      },
    });
  }, []);

  const refreshFromServer = useCallback(async (profile: KimaiHostConnectionProfile) => {
    const version = ++syncVersionRef.current;
    setSyncing(true);
    setSyncError(null);
    try {
      const synced = await syncKimaiWorkspace(profile.proxyBaseUrl, profile.serverOrigin);
      if (version !== syncVersionRef.current) return;
      setState((prev) => {
        const next: KimaiState = {
          ...prev,
          customers: synced.customers,
          projects: synced.projects,
          activities: synced.activities,
          timesheets: synced.timesheets,
          activeTimer: synced.activeTimer,
        };
        setStopwatchDraft((currentDraft) =>
          currentDraft.projectId && next.projects.some((p) => p.id === currentDraft.projectId)
            ? currentDraft
            : buildStopwatchDraft(next),
        );
        return next;
      });
    } catch (err) {
      if (version !== syncVersionRef.current) return;
      setSyncError(err instanceof Error ? err.message : 'Failed to sync with Kimai 2 server.');
    } finally {
      if (version === syncVersionRef.current) setSyncing(false);
    }
  }, []);

  // Honest initial connection probe (zero fake customers or timesheets!)
  useEffect(() => {
    let active = true;
    const init = async () => {
      if (!window.kimaiNimiHost) {
        setBooting(false);
        return;
      }
      try {
        const [existing, hint] = await Promise.all([
          window.kimaiNimiHost.getConnection(),
          window.kimaiNimiHost.getReconnectHint(),
        ]);
        if (!active) return;
        setReconnectHint(hint);
        if (existing) {
          setConnection(existing);
          void refreshFromServer(existing);
        }
      } finally {
        if (active) setBooting(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [refreshFromServer]);

  const handleConnected = useCallback(
    (profile: KimaiHostConnectionProfile) => {
      setConnection(profile);
      setReconnectHint(null);
      void refreshFromServer(profile);
    },
    [refreshFromServer],
  );

  const handleDisconnect = useCallback(async () => {
    syncVersionRef.current += 1;
    try {
      await window.kimaiNimiHost?.disconnect();
    } catch {
      // Ignore disconnect error
    }
    setConnection(null);
    setState((prev) => createEmptyKimaiState(prev.settings.theme));
    setSyncError(null);
    setAiDrawerOpen(false);
    setEntryModalOpen(false);
    setPendingDeleteId(null);
  }, []);

  const cycleTheme = () => {
    const order: ThemePreference[] = ['system', 'light', 'dark'];
    setState((prev) => {
      const idx = order.indexOf(prev.settings.theme);
      return { ...prev, settings: { ...prev.settings, theme: order[(idx + 1) % order.length]! } };
    });
  };

  // Real Kimai 2 server timer handlers
  const handleStartTimer = useCallback(
    async (draft: StopwatchDraftSelection) => {
      if (!connection || !draft.projectId || !draft.activityId) return;
      setSyncError(null);
      try {
        const activeTimer = await startKimaiActiveTimer(
          connection.proxyBaseUrl,
          connection.serverOrigin,
          draft,
          projectMap,
        );
        setState((prev) => ({ ...prev, activeTimer }));
      } catch (err) {
        setSyncError(err instanceof Error ? err.message : 'Failed to start timer on Kimai server.');
      }
    },
    [connection, projectMap],
  );

  const handleUpdateActiveTimer = useCallback((patch: Partial<ActiveTimer>) => {
    setState((prev) =>
      prev.activeTimer ? { ...prev, activeTimer: { ...prev.activeTimer, ...patch } } : prev,
    );
  }, []);

  const handleStopAndLogTimer = useCallback(async () => {
    if (!connection || !state.activeTimer?.serverTimesheetId) return;
    setSyncError(null);
    try {
      const stopped = await stopKimaiActiveTimer(
        connection.proxyBaseUrl,
        connection.serverOrigin,
        state.activeTimer.serverTimesheetId,
        projectMap,
      );
      setState((prev) => ({
        ...prev,
        activeTimer: null,
        timesheets: [stopped, ...prev.timesheets.filter((t) => t.id !== stopped.id)],
      }));
      setStopwatchDraft((prev) => ({ ...prev, description: '' }));
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to stop active timer.');
    }
  }, [connection, projectMap, state.activeTimer]);

  const handleDiscardTimer = useCallback(async () => {
    if (!connection || !state.activeTimer?.serverTimesheetId) {
      setState((prev) => ({ ...prev, activeTimer: null }));
      return;
    }
    try {
      await deleteKimaiTimesheetConfirmed(
        connection.proxyBaseUrl,
        state.activeTimer.serverTimesheetId,
      );
      setState((prev) => ({ ...prev, activeTimer: null }));
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to discard active timer.');
    }
  }, [connection, state.activeTimer]);

  const handleRestartTimerFromEntry = useCallback(
    (entry: TimesheetEntry) => {
      const nextDraft: StopwatchDraftSelection = {
        customerId: entry.customerId,
        projectId: entry.projectId,
        activityId: entry.activityId,
        description: entry.description,
        billable: entry.billable,
      };
      setStopwatchDraft(nextDraft);
      void handleStartTimer(nextDraft);
    },
    [handleStartTimer],
  );

  // Timesheet CRUD against real Kimai 2 REST API
  const handleSaveEntry = useCallback(
    async (entryData: Omit<TimesheetEntry, 'id' | 'createdAt'>, editingId: string | null) => {
      if (!connection) return;
      setSyncError(null);
      try {
        if (editingId) {
          const numericId = Number.parseInt(editingId, 10);
          const updated = await updateKimaiTimesheet(
            connection.proxyBaseUrl,
            connection.serverOrigin,
            numericId,
            entryData,
            projectMap,
          );
          setState((prev) => ({
            ...prev,
            timesheets: prev.timesheets.map((item) => (item.id === editingId ? updated : item)),
          }));
        } else {
          const created = await createKimaiTimesheet(
            connection.proxyBaseUrl,
            connection.serverOrigin,
            entryData,
            projectMap,
          );
          setState((prev) => ({
            ...prev,
            timesheets: [created, ...prev.timesheets],
          }));
        }
      } catch (err) {
        setSyncError(err instanceof Error ? err.message : 'Failed to save timesheet to Kimai.');
      }
    },
    [connection, projectMap],
  );

  const handleDuplicateEntry = useCallback(
    async (entry: TimesheetEntry) => {
      await handleSaveEntry(
        {
          customerId: entry.customerId,
          projectId: entry.projectId,
          activityId: entry.activityId,
          date: getTodayIso(),
          startTime: entry.startTime,
          endTime: entry.endTime,
          durationSeconds: entry.durationSeconds,
          description: entry.description,
          tags: entry.tags,
          billable: entry.billable,
          exported: false,
          hourlyRateOverride: entry.hourlyRateOverride,
        },
        null,
      );
    },
    [handleSaveEntry],
  );

  const handleConfirmDeleteEntry = useCallback(async () => {
    if (!connection || !pendingDeleteId) return;
    const numericId = Number.parseInt(pendingDeleteId, 10);
    setSyncError(null);
    try {
      await deleteKimaiTimesheetConfirmed(connection.proxyBaseUrl, numericId);
      setState((prev) => ({
        ...prev,
        timesheets: prev.timesheets.filter((t) => t.id !== pendingDeleteId),
      }));
      setPendingDeleteId(null);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Failed to delete timesheet.');
    }
  }, [connection, pendingDeleteId]);

  const handleToggleExported = useCallback(
    async (entryId: string) => {
      if (!connection) return;
      const target = state.timesheets.find((t) => t.id === entryId);
      if (!target?.serverId) return;
      try {
        const updated = await updateKimaiTimesheet(
          connection.proxyBaseUrl,
          connection.serverOrigin,
          target.serverId,
          { exported: !target.exported },
          projectMap,
        );
        setState((prev) => ({
          ...prev,
          timesheets: prev.timesheets.map((t) => (t.id === entryId ? updated : t)),
        }));
      } catch (err) {
        setSyncError(err instanceof Error ? err.message : 'Failed to update exported status.');
      }
    },
    [connection, projectMap, state.timesheets],
  );

  const handleMarkEntriesExported = useCallback(
    async (entryIds: readonly string[], exported: boolean) => {
      if (!connection) return;
      for (const id of entryIds) {
        const numericId = Number.parseInt(id, 10);
        if (!Number.isSafeInteger(numericId)) continue;
        try {
          const updated = await updateKimaiTimesheet(
            connection.proxyBaseUrl,
            connection.serverOrigin,
            numericId,
            { exported },
            projectMap,
          );
          setState((prev) => ({
            ...prev,
            timesheets: prev.timesheets.map((t) => (t.id === id ? updated : t)),
          }));
        } catch (err) {
          setSyncError(err instanceof Error ? err.message : 'Failed to update exported state.');
          break;
        }
      }
    },
    [connection, projectMap],
  );

  const handleCommitAiDrafts = useCallback(
    async (drafts: readonly ParsedTimesheetDraft[]) => {
      if (!connection) return;
      for (const draft of drafts) {
        await handleSaveEntry(
          {
            customerId: draft.customerId,
            projectId: draft.projectId,
            activityId: draft.activityId,
            date: draft.date,
            startTime: draft.startTime,
            endTime: addSecondsToTime(draft.startTime, draft.durationMinutes * 60),
            durationSeconds: Math.max(60, Math.round(draft.durationMinutes * 60)),
            description: draft.description,
            tags: [...draft.tags],
            billable: draft.billable,
            exported: false,
            hourlyRateOverride: null,
          },
          null,
        );
      }
    },
    [connection, handleSaveEntry],
  );

  const handleSaveCustomer = useCallback(
    async (data: Omit<Customer, 'id'>, editingId: string | null) => {
      if (!connection || editingId) return;
      try {
        const created = await createKimaiCustomer(connection.proxyBaseUrl, data);
        setState((prev) => ({ ...prev, customers: [...prev.customers, created] }));
      } catch (err) {
        setSyncError(err instanceof Error ? err.message : 'Failed to create customer.');
      }
    },
    [connection],
  );

  const handleSaveProject = useCallback(
    async (data: Omit<Project, 'id'>, editingId: string | null) => {
      if (!connection || editingId) return;
      try {
        const created = await createKimaiProject(connection.proxyBaseUrl, data);
        setState((prev) => ({ ...prev, projects: [...prev.projects, created] }));
      } catch (err) {
        setSyncError(err instanceof Error ? err.message : 'Failed to create project.');
      }
    },
    [connection],
  );

  const handleSaveActivity = useCallback(
    async (data: Omit<Activity, 'id'>, editingId: string | null) => {
      if (!connection || editingId) return;
      try {
        const created = await createKimaiActivity(connection.proxyBaseUrl, data);
        setState((prev) => ({ ...prev, activities: [...prev.activities, created] }));
      } catch (err) {
        setSyncError(err instanceof Error ? err.message : 'Failed to create activity.');
      }
    },
    [connection],
  );

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--kimai-canvas)] text-sm text-[var(--kimai-muted)]">
        Initializing Kimai Companion...
      </div>
    );
  }

  if (!connection) {
    return (
      <ConnectKimaiView
        reconnectHint={reconnectHint}
        hostAvailable={hostAvailable}
        onConnected={handleConnected}
      />
    );
  }

  const navItems: readonly {
    readonly id: NavTab;
    readonly label: string;
    readonly testId: string;
    readonly icon: typeof Clock;
  }[] = [
    { id: 'timesheets', label: 'Timesheets', testId: 'kimai-nav-timesheets', icon: Clock },
    { id: 'calendar', label: 'Weekly Calendar', testId: 'kimai-nav-calendar', icon: CalendarDays },
    { id: 'reports', label: 'Reports', testId: 'kimai-nav-reports', icon: BarChart3 },
    {
      id: 'projects',
      label: 'Customers & Projects',
      testId: 'kimai-nav-projects',
      icon: Briefcase,
    },
    { id: 'activities', label: 'Activities', testId: 'kimai-nav-activities', icon: Layers },
  ];

  const ThemeIcon =
    state.settings.theme === 'dark' ? Moon : state.settings.theme === 'light' ? Sun : Monitor;

  return (
    <div className="flex min-h-screen flex-col bg-[var(--kimai-canvas)] text-[var(--kimai-text)]">
      <header className="sticky top-0 z-30 border-b border-[var(--kimai-border)] bg-[var(--kimai-surface)]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <div className="flex items-center gap-5">
            <div className="flex items-center gap-2.5">
              <img src="./favicon.png" alt="Kimai" className="h-7 w-7 rounded-full" />
              <div className="leading-tight">
                <span className="text-sm font-extrabold tracking-tight">Kimai</span>
                <span className="ml-1.5 hidden text-[11px] font-medium text-[var(--kimai-muted)] md:inline">
                  {connection.serverLabel} · {connection.userDisplayName}
                </span>
              </div>
            </div>

            <nav aria-label="Workspace navigation" className="flex flex-wrap items-center gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={item.testId}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setActiveTab(item.id)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[var(--kimai-brand)]/12 text-[var(--kimai-brand)]'
                        : 'text-[var(--kimai-muted)] hover:bg-[var(--kimai-surface-subtle)] hover:text-[var(--kimai-text)]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={syncing}
              onClick={() => void refreshFromServer(connection)}
              title="Sync from Kimai server"
              className="inline-flex h-8 items-center gap-1 rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-2.5 text-xs font-medium text-[var(--kimai-muted)] hover:text-[var(--kimai-text)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Sync</span>
            </button>

            <button
              type="button"
              data-testid="kimai-open-ai-btn"
              onClick={() => setAiDrawerOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--kimai-brand)]/40 bg-[var(--kimai-brand)]/10 px-3 text-xs font-semibold text-[var(--kimai-brand)] transition-colors hover:bg-[var(--kimai-brand)]/18"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>AI Assistant</span>
            </button>

            <button
              type="button"
              data-testid="kimai-disconnect-btn"
              onClick={() => void handleDisconnect()}
              title="Disconnect Kimai server"
              aria-label="Disconnect Kimai server"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] text-[var(--kimai-red)] hover:opacity-80"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              data-testid="kimai-theme-toggle"
              onClick={cycleTheme}
              title={`Theme: ${state.settings.theme}`}
              aria-label={`Switch theme (current: ${state.settings.theme})`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] text-[var(--kimai-muted)] hover:text-[var(--kimai-text)]"
            >
              <ThemeIcon className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {syncError && (
        <div
          role="alert"
          className="flex items-center justify-between border-b border-[var(--kimai-red)]/35 bg-[var(--kimai-red)]/10 px-6 py-2 text-xs text-[var(--kimai-red)]"
        >
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {syncError}
          </span>
          <button type="button" onClick={() => setSyncError(null)} className="font-semibold underline">
            Dismiss
          </button>
        </div>
      )}

      <StopwatchBar
        state={state}
        draft={stopwatchDraft}
        onChangeDraft={setStopwatchDraft}
        onStart={(draft) => void handleStartTimer(draft)}
        onStopAndLog={() => void handleStopAndLogTimer()}
        onDiscard={() => void handleDiscardTimer()}
        onUpdateActiveTimer={handleUpdateActiveTimer}
      />

      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-5 sm:px-6">
        {activeTab === 'timesheets' && (
          <TimesheetsView
            state={state}
            verifiedServer={verifiedServer}
            filter={filter}
            onChangeFilter={setFilter}
            onOpenCreate={() => {
              setEditingEntry(null);
              setEntryPrefill(null);
              setEntryModalOpen(true);
            }}
            onOpenEdit={(entry) => {
              setEditingEntry(entry);
              setEntryPrefill(null);
              setEntryModalOpen(true);
            }}
            onDuplicateEntry={(entry) => void handleDuplicateEntry(entry)}
            onDeleteEntry={(id) => setPendingDeleteId(id)}
            onToggleExported={(id) => void handleToggleExported(id)}
            onMarkEntriesExported={(ids, exp) => void handleMarkEntriesExported(ids, exp)}
            onRestartTimerFromEntry={handleRestartTimerFromEntry}
          />
        )}

        {activeTab === 'calendar' && (
          <WeeklyCalendarView
            state={state}
            onQuickLogCell={(prefill) => {
              setEditingEntry(null);
              setEntryPrefill(prefill);
              setEntryModalOpen(true);
            }}
          />
        )}

        {activeTab === 'reports' && (
          <ReportsView state={state} verifiedServer={verifiedServer} />
        )}

        {activeTab === 'projects' && (
          <CustomersProjectsView
            state={state}
            onSaveCustomer={(data, id) => void handleSaveCustomer(data, id)}
            onDeleteCustomer={() =>
              setSyncError('Customer deletion must be performed in Kimai Web Admin.')
            }
            onSaveProject={(data, id) => void handleSaveProject(data, id)}
            onDeleteProject={() =>
              setSyncError('Project deletion must be performed in Kimai Web Admin.')
            }
          />
        )}

        {activeTab === 'activities' && (
          <ActivitiesView
            state={state}
            onSaveActivity={(data, id) => void handleSaveActivity(data, id)}
            onDeleteActivity={() =>
              setSyncError('Activity deletion must be performed in Kimai Web Admin.')
            }
          />
        )}
      </main>

      <EntryModal
        open={entryModalOpen}
        state={state}
        editing={editingEntry}
        prefill={entryPrefill}
        onClose={() => {
          setEntryModalOpen(false);
          setEditingEntry(null);
          setEntryPrefill(null);
        }}
        onSave={(data, id) => void handleSaveEntry(data, id)}
      />

      <AiAssistantDrawer
        open={aiDrawerOpen}
        sessionResetNonce={sessionResetNonce}
        state={state}
        onClose={() => setAiDrawerOpen(false)}
        onCommitDrafts={(drafts) => void handleCommitAiDrafts(drafts)}
      />

      {pendingDeleteId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete timesheet"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-sm space-y-4 rounded-xl border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-5 shadow-xl">
            <h2 className="text-sm font-bold">Delete Kimai Timesheet?</h2>
            <p className="text-xs text-[var(--kimai-muted)]">
              This permanently deletes timesheet #{pendingDeleteId} from your connected Kimai 2
              server.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteId(null)}
                className="rounded-md border border-[var(--kimai-border)] px-3 py-1.5 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="kimai-confirm-delete-btn"
                onClick={() => void handleConfirmDeleteEntry()}
                className="rounded-md bg-[var(--kimai-red)] px-3 py-1.5 text-xs font-semibold text-white"
              >
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
