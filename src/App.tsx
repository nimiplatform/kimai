import {
  BarChart3,
  Briefcase,
  CalendarDays,
  Clock,
  Layers,
  Monitor,
  Moon,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivitiesView } from './components/ActivitiesView';
import { AiAssistantDrawer } from './components/AiAssistantDrawer';
import { CustomersProjectsView } from './components/CustomersProjectsView';
import { EntryModal, type EntryModalPrefill } from './components/EntryModal';
import { ReportsView } from './components/ReportsView';
import { StopwatchBar, type StopwatchDraftSelection } from './components/StopwatchBar';
import { TimesheetsView } from './components/TimesheetsView';
import { WeeklyCalendarView } from './components/WeeklyCalendarView';
import {
  addSecondsToTime,
  createEntityId,
  DEFAULT_TIMESHEET_FILTER,
  formatTimeFromDate,
  getTodayIso,
} from './kimai/calculations';
import { loadKimaiState, saveKimaiState } from './kimai/storage';
import type {
  ActiveTimer,
  Activity,
  Customer,
  KimaiState,
  Project,
  ThemePreference,
  TimesheetEntry,
  TimesheetFilter,
} from './kimai/types';
import type { ParsedTimesheetDraft } from './nimi/assistant';
import { startPassiveNimiLifecycleObserver } from './nimi/runtime';
import { attachKimaiTimesheetsProvider } from './nimi/timesheets-provider';

type NavTab = 'timesheets' | 'calendar' | 'reports' | 'projects' | 'activities';

function buildInitialStopwatchDraft(state: KimaiState): StopwatchDraftSelection {
  const customerId = state.customers[0]?.id ?? '';
  const projectId =
    state.projects.find((p) => p.customerId === customerId)?.id ??
    state.projects[0]?.id ??
    '';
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
  const [state, setState] = useState<KimaiState>(() => loadKimaiState());
  const stateRef = useRef<KimaiState>(state);
  stateRef.current = state;

  const [activeTab, setActiveTab] = useState<NavTab>('timesheets');
  const [filter, setFilter] = useState<TimesheetFilter>(DEFAULT_TIMESHEET_FILTER);
  const [stopwatchDraft, setStopwatchDraft] = useState<StopwatchDraftSelection>(() =>
    buildInitialStopwatchDraft(state),
  );

  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<TimesheetEntry | null>(null);
  const [entryPrefill, setEntryPrefill] = useState<EntryModalPrefill | null>(null);

  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);

  // Persist workspace to localStorage whenever state updates
  useEffect(() => {
    saveKimaiState(state);
  }, [state]);

  // Apply light/dark/system theme attribute for surface_tone: auto compatibility
  useEffect(() => {
    const root = document.documentElement;
    if (state.settings.theme === 'system') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', state.settings.theme);
    }
  }, [state.settings.theme]);

  // Passively wire `<nimi-shell>` lifecycle & `io.github.nimiplatform.kimai.timesheets.v1` provider.
  // Never calls `requireNimiRuntime()` on startup and never clears local timesheets on disconnect.
  useEffect(() => {
    const stopLifecycle = startPassiveNimiLifecycleObserver();
    const stopProvider = attachKimaiTimesheetsProvider({
      readState: () => stateRef.current,
    });
    return () => {
      stopProvider();
      stopLifecycle();
    };
  }, []);

  const cycleTheme = () => {
    const order: ThemePreference[] = ['system', 'light', 'dark'];
    setState((prev) => {
      const idx = order.indexOf(prev.settings.theme);
      const next = order[(idx + 1) % order.length];
      return { ...prev, settings: { ...prev.settings, theme: next } };
    });
  };

  // Stopwatch handlers
  const handleStartTimer = useCallback((draft: StopwatchDraftSelection) => {
    setState((prev) => ({
      ...prev,
      activeTimer: {
        startedAtIso: new Date().toISOString(),
        customerId: draft.customerId,
        projectId: draft.projectId,
        activityId: draft.activityId,
        description: draft.description,
        tags: [],
        billable: draft.billable,
      },
    }));
  }, []);

  const handleUpdateActiveTimer = useCallback((patch: Partial<ActiveTimer>) => {
    setState((prev) => {
      if (!prev.activeTimer) return prev;
      return {
        ...prev,
        activeTimer: { ...prev.activeTimer, ...patch },
      };
    });
  }, []);

  const handleStopAndLogTimer = useCallback(() => {
    setState((prev) => {
      const active = prev.activeTimer;
      if (!active) return prev;
      const startedDate = new Date(active.startedAtIso);
      const now = new Date();
      const rawSeconds = Math.floor((now.getTime() - startedDate.getTime()) / 1000);
      // Enforce minimum 1 minute so instant stopwatch taps still record a clean entry
      const durationSeconds = Math.max(60, Number.isFinite(rawSeconds) ? rawSeconds : 60);
      const startTime = formatTimeFromDate(
        Number.isFinite(startedDate.getTime()) ? startedDate : now,
      );
      const endTime = addSecondsToTime(startTime, durationSeconds);
      const activity = prev.activities.find((a) => a.id === active.activityId);

      const newEntry: TimesheetEntry = {
        id: createEntityId('ts'),
        customerId: active.customerId,
        projectId: active.projectId,
        activityId: active.activityId,
        date: getTodayIso(now),
        startTime,
        endTime,
        durationSeconds,
        description:
          active.description.trim() || `${activity?.name ?? 'Timed'} session`,
        tags: [...active.tags],
        billable: active.billable,
        exported: false,
        hourlyRateOverride: null,
        createdAt: now.toISOString(),
      };

      return {
        ...prev,
        activeTimer: null,
        timesheets: [newEntry, ...prev.timesheets],
      };
    });
    setStopwatchDraft((prev) => ({ ...prev, description: '' }));
  }, []);

  const handleDiscardTimer = useCallback(() => {
    setState((prev) => ({ ...prev, activeTimer: null }));
  }, []);

  const handleRestartTimerFromEntry = useCallback((entry: TimesheetEntry) => {
    const nextDraft: StopwatchDraftSelection = {
      customerId: entry.customerId,
      projectId: entry.projectId,
      activityId: entry.activityId,
      description: entry.description,
      billable: entry.billable,
    };
    setStopwatchDraft(nextDraft);
    setState((prev) => ({
      ...prev,
      activeTimer: {
        startedAtIso: new Date().toISOString(),
        customerId: entry.customerId,
        projectId: entry.projectId,
        activityId: entry.activityId,
        description: entry.description,
        tags: [...entry.tags],
        billable: entry.billable,
      },
    }));
  }, []);

  // Timesheet CRUD handlers
  const handleSaveEntry = useCallback(
    (entryData: Omit<TimesheetEntry, 'id' | 'createdAt'>, editingId: string | null) => {
      setState((prev) => {
        if (editingId) {
          return {
            ...prev,
            timesheets: prev.timesheets.map((item) =>
              item.id === editingId ? { ...item, ...entryData } : item,
            ),
          };
        }
        const created: TimesheetEntry = {
          ...entryData,
          id: createEntityId('ts'),
          createdAt: new Date().toISOString(),
        };
        return {
          ...prev,
          timesheets: [created, ...prev.timesheets],
        };
      });
    },
    [],
  );

  const handleDuplicateEntry = useCallback((entry: TimesheetEntry) => {
    setState((prev) => {
      const duplicate: TimesheetEntry = {
        ...entry,
        id: createEntityId('ts'),
        date: getTodayIso(),
        exported: false,
        createdAt: new Date().toISOString(),
      };
      return {
        ...prev,
        timesheets: [duplicate, ...prev.timesheets],
      };
    });
  }, []);

  const handleDeleteEntry = useCallback((entryId: string) => {
    setState((prev) => ({
      ...prev,
      timesheets: prev.timesheets.filter((t) => t.id !== entryId),
    }));
  }, []);

  const handleToggleExported = useCallback((entryId: string) => {
    setState((prev) => ({
      ...prev,
      timesheets: prev.timesheets.map((t) =>
        t.id === entryId ? { ...t, exported: !t.exported } : t,
      ),
    }));
  }, []);

  const handleMarkEntriesExported = useCallback(
    (entryIds: readonly string[], exported: boolean) => {
      const idSet = new Set(entryIds);
      setState((prev) => ({
        ...prev,
        timesheets: prev.timesheets.map((t) =>
          idSet.has(t.id) ? { ...t, exported } : t,
        ),
      }));
    },
    [],
  );

  const handleCommitAiDrafts = useCallback((drafts: readonly ParsedTimesheetDraft[]) => {
    const nowIso = new Date().toISOString();
    const created: TimesheetEntry[] = drafts.map((draft) => ({
      id: createEntityId('ts'),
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
      createdAt: nowIso,
    }));

    setState((prev) => ({
      ...prev,
      timesheets: [...created, ...prev.timesheets],
    }));
  }, []);

  // Customer / Project / Activity CRUD handlers
  const handleSaveCustomer = useCallback(
    (data: Omit<Customer, 'id'>, editingId: string | null) => {
      setState((prev) => {
        if (editingId) {
          return {
            ...prev,
            customers: prev.customers.map((c) =>
              c.id === editingId ? { ...c, ...data } : c,
            ),
          };
        }
        return {
          ...prev,
          customers: [...prev.customers, { ...data, id: createEntityId('cust') }],
        };
      });
    },
    [],
  );

  const handleDeleteCustomer = useCallback((customerId: string) => {
    setState((prev) => {
      if (prev.customers.length <= 1) return prev;
      const remainingCustomers = prev.customers.filter((c) => c.id !== customerId);
      const removedProjectIds = new Set(
        prev.projects.filter((p) => p.customerId === customerId).map((p) => p.id),
      );
      return {
        ...prev,
        customers: remainingCustomers,
        projects: prev.projects.filter((p) => p.customerId !== customerId),
        timesheets: prev.timesheets.filter(
          (t) => t.customerId !== customerId && !removedProjectIds.has(t.projectId),
        ),
        activeTimer:
          prev.activeTimer?.customerId === customerId ? null : prev.activeTimer,
      };
    });
  }, []);

  const handleSaveProject = useCallback(
    (data: Omit<Project, 'id'>, editingId: string | null) => {
      setState((prev) => {
        if (editingId) {
          return {
            ...prev,
            projects: prev.projects.map((p) =>
              p.id === editingId ? { ...p, ...data } : p,
            ),
          };
        }
        return {
          ...prev,
          projects: [...prev.projects, { ...data, id: createEntityId('proj') }],
        };
      });
    },
    [],
  );

  const handleDeleteProject = useCallback((projectId: string) => {
    setState((prev) => {
      if (prev.projects.length <= 1) return prev;
      return {
        ...prev,
        projects: prev.projects.filter((p) => p.id !== projectId),
        timesheets: prev.timesheets.filter((t) => t.projectId !== projectId),
        activeTimer:
          prev.activeTimer?.projectId === projectId ? null : prev.activeTimer,
      };
    });
  }, []);

  const handleSaveActivity = useCallback(
    (data: Omit<Activity, 'id'>, editingId: string | null) => {
      setState((prev) => {
        if (editingId) {
          return {
            ...prev,
            activities: prev.activities.map((a) =>
              a.id === editingId ? { ...a, ...data } : a,
            ),
          };
        }
        return {
          ...prev,
          activities: [...prev.activities, { ...data, id: createEntityId('act') }],
        };
      });
    },
    [],
  );

  const handleDeleteActivity = useCallback((activityId: string) => {
    setState((prev) => {
      if (prev.activities.length <= 1) return prev;
      return {
        ...prev,
        activities: prev.activities.filter((a) => a.id !== activityId),
      };
    });
  }, []);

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
    state.settings.theme === 'dark'
      ? Moon
      : state.settings.theme === 'light'
        ? Sun
        : Monitor;

  return (
    <div className="flex min-h-screen flex-col bg-[var(--kimai-canvas)] text-[var(--kimai-text)]">
      {/* Compact Brand Header & Tab Navigation */}
      <header className="sticky top-0 z-30 border-b border-[var(--kimai-border)] bg-[var(--kimai-surface)]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <div className="flex items-center gap-5">
            <div className="flex items-center gap-2.5">
              <img
                src="./favicon.png"
                alt="Kimai"
                className="h-7 w-7 rounded-full"
              />
              <div className="leading-tight">
                <span className="text-sm font-extrabold tracking-tight">Kimai</span>
                <span className="ml-1.5 hidden text-[11px] font-medium text-[var(--kimai-muted)] md:inline">
                  Time &amp; Billing Studio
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
              data-testid="kimai-open-ai-btn"
              onClick={() => setAiDrawerOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--kimai-brand)]/40 bg-[var(--kimai-brand)]/10 px-3 text-xs font-semibold text-[var(--kimai-brand)] transition-colors hover:bg-[var(--kimai-brand)]/18"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>AI Assistant</span>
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

      {/* Persistent Live Stopwatch Bar */}
      <StopwatchBar
        state={state}
        draft={stopwatchDraft}
        onChangeDraft={setStopwatchDraft}
        onStart={handleStartTimer}
        onStopAndLog={handleStopAndLogTimer}
        onDiscard={handleDiscardTimer}
        onUpdateActiveTimer={handleUpdateActiveTimer}
      />

      {/* Active Workspace View */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-5 sm:px-6">
        {activeTab === 'timesheets' && (
          <TimesheetsView
            state={state}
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
            onDuplicateEntry={handleDuplicateEntry}
            onDeleteEntry={handleDeleteEntry}
            onToggleExported={handleToggleExported}
            onMarkEntriesExported={handleMarkEntriesExported}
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

        {activeTab === 'reports' && <ReportsView state={state} />}

        {activeTab === 'projects' && (
          <CustomersProjectsView
            state={state}
            onSaveCustomer={handleSaveCustomer}
            onDeleteCustomer={handleDeleteCustomer}
            onSaveProject={handleSaveProject}
            onDeleteProject={handleDeleteProject}
          />
        )}

        {activeTab === 'activities' && (
          <ActivitiesView
            state={state}
            onSaveActivity={handleSaveActivity}
            onDeleteActivity={handleDeleteActivity}
          />
        )}
      </main>

      {/* Create / Edit Timesheet Modal */}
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
        onSave={handleSaveEntry}
      />

      {/* On-Demand AI Timesheet & Client Report Assistant Drawer */}
      <AiAssistantDrawer
        open={aiDrawerOpen}
        state={state}
        onClose={() => setAiDrawerOpen(false)}
        onCommitDrafts={handleCommitAiDrafts}
      />
    </div>
  );
}

export default App;
