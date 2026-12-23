import {
  Check,
  ClipboardCopy,
  FileText,
  ListChecks,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  addDaysIso,
  getMondayOfWeekIso,
  getTodayIso,
} from '../kimai/calculations';
import type { KimaiState } from '../kimai/types';
import {
  streamClientReport,
  streamParseWorkLog,
  type ClientReportMode,
  type ParsedTimesheetDraft,
} from '../nimi/assistant';

export type AiDrawerTab = 'parse' | 'report';

export interface AiAssistantDrawerProps {
  readonly open: boolean;
  readonly sessionResetNonce?: number;
  readonly initialTab?: AiDrawerTab;
  readonly state: KimaiState;
  readonly onClose: () => void;
  readonly onCommitDrafts: (drafts: readonly ParsedTimesheetDraft[]) => void;
}

const SAMPLE_WORK_LOG =
  'Spent 2.5h today refactoring API auth and 45m on client sync';

export function AiAssistantDrawer({
  open,
  sessionResetNonce = 0,
  initialTab = 'parse',
  state,
  onClose,
  onCommitDrafts,
}: AiAssistantDrawerProps) {
  const [tab, setTab] = useState<AiDrawerTab>(initialTab);
  const [workNotes, setWorkNotes] = useState('');
  const [parseBusy, setParseBusy] = useState(false);
  const [parseRaw, setParseRaw] = useState('');
  const [drafts, setDrafts] = useState<ParsedTimesheetDraft[]>([]);
  const [loggedNotice, setLoggedNotice] = useState('');

  const [reportCustomerId, setReportCustomerId] = useState<string>('all');
  const [reportScope, setReportScope] = useState<'unbilled' | 'this-week' | 'all'>('unbilled');
  const [reportMode, setReportMode] = useState<ClientReportMode>('weekly-status');
  const [reportNote, setReportNote] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportOutput, setReportOutput] = useState('');
  const [copied, setCopied] = useState(false);

  const [errorMessage, setErrorMessage] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const anyBusy = parseBusy || reportBusy;

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setParseBusy(false);
    setReportBusy(false);
    setParseRaw('');
    setDrafts([]);
    setReportOutput('');
    setLoggedNotice('');
    setErrorMessage('');
  }, [sessionResetNonce]);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setErrorMessage('');
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (document.activeElement?.tagName.toUpperCase() === 'NIMI-SHELL') return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const stopActive = () => {
    abortRef.current?.abort();
    abortRef.current = null;
  };

  const todayIso = getTodayIso();
  const mondayIso = getMondayOfWeekIso(todayIso);
  const sundayIso = addDaysIso(mondayIso, 6);

  const scopedReportEntries = useMemo(() => {
    return state.timesheets.filter((entry) => {
      if (reportCustomerId !== 'all' && entry.customerId !== reportCustomerId) return false;
      if (reportScope === 'unbilled') return entry.billable && !entry.exported;
      if (reportScope === 'this-week') return entry.date >= mondayIso && entry.date <= sundayIso;
      return true;
    });
  }, [state.timesheets, reportCustomerId, reportScope, mondayIso, sundayIso]);

  if (!open) return null;

  const selectedDrafts = drafts.filter((d) => d.selected);

  const handleParseWorkLog = async () => {
    if (!workNotes.trim()) return;
    stopActive();
    const controller = new AbortController();
    abortRef.current = controller;
    setParseBusy(true);
    setErrorMessage('');
    setParseRaw('');
    setDrafts([]);
    setLoggedNotice('');

    const outcome = await streamParseWorkLog({
      workNotes,
      state,
      todayIso,
      signal: controller.signal,
      onDelta: (_delta, accumulated) => setParseRaw(accumulated),
    });

    if (abortRef.current === controller) abortRef.current = null;
    setParseBusy(false);

    if (outcome.status === 'connection-required' || outcome.status === 'cancelled') return;
    if (outcome.status === 'failed') {
      setErrorMessage(outcome.message);
      return;
    }
    setDrafts([...outcome.drafts]);
  };

  const handleGenerateReport = async () => {
    stopActive();
    const controller = new AbortController();
    abortRef.current = controller;
    setReportBusy(true);
    setErrorMessage('');
    setReportOutput('');
    setCopied(false);

    const periodLabel =
      reportScope === 'unbilled'
        ? 'Unbilled Billable Entries'
        : reportScope === 'this-week'
          ? `Week of ${mondayIso} to ${sundayIso}`
          : 'All Logged Timesheets';

    const outcome = await streamClientReport({
      entries: scopedReportEntries,
      state,
      mode: reportMode,
      periodLabel,
      audienceNote: reportNote.trim() || undefined,
      signal: controller.signal,
      onDelta: (_delta, accumulated) => setReportOutput(accumulated),
    });

    if (abortRef.current === controller) abortRef.current = null;
    setReportBusy(false);

    if (outcome.status === 'connection-required' || outcome.status === 'cancelled') return;
    if (outcome.status === 'failed') {
      setErrorMessage(outcome.message);
      return;
    }
    setReportOutput(outcome.report);
  };

  const handleCopyReport = async () => {
    if (!reportOutput) return;
    try {
      await navigator.clipboard.writeText(reportOutput);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored if clipboard unavailable in test/browser context
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/45 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="kimai-ai-drawer-title"
        data-testid="kimai-ai-drawer"
        className="flex h-full w-full max-w-xl flex-col border-l border-[var(--kimai-border)] bg-[var(--kimai-surface)] shadow-2xl"
      >
        {/* Header with single on-demand <nimi-model-pill> */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--kimai-border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[var(--kimai-brand)]" aria-hidden="true" />
            <h2 id="kimai-ai-drawer-title" className="text-sm font-bold">
              AI Timesheet &amp; Client Report Assistant
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <nimi-model-pill slot-id="billing_assistant" />
            <button
              type="button"
              data-testid="kimai-ai-close-btn"
              onClick={() => {
                stopActive();
                onClose();
              }}
              aria-label="Close AI Timesheet Assistant"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--kimai-muted)] hover:bg-black/5 hover:text-[var(--kimai-text)] dark:hover:bg-white/10"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Drawer Tabs */}
        <div className="flex border-b border-[var(--kimai-border)] px-4 pt-2">
          <button
            type="button"
            data-testid="kimai-ai-tab-parse"
            onClick={() => {
              setErrorMessage('');
              setTab('parse');
            }}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
              tab === 'parse'
                ? 'border-[var(--kimai-brand)] text-[var(--kimai-brand)]'
                : 'border-transparent text-[var(--kimai-muted)] hover:text-[var(--kimai-text)]'
            }`}
          >
            <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Parse Work Log</span>
          </button>
          <button
            type="button"
            data-testid="kimai-ai-tab-report"
            onClick={() => {
              setErrorMessage('');
              setTab('report');
            }}
            className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
              tab === 'report'
                ? 'border-[var(--kimai-brand)] text-[var(--kimai-brand)]'
                : 'border-transparent text-[var(--kimai-muted)] hover:text-[var(--kimai-text)]'
            }`}
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Client Report &amp; Invoice Copy</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          <p className="rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-3 py-2 text-[11px] text-[var(--kimai-muted)]">
            AI output runs on demand through your chosen Nimi Runtime model. Review parsed
            durations, projects, and client billing narratives before logging or sending to a
            customer.
          </p>

          {errorMessage && (
            <div
              role="alert"
              className="rounded-md border border-[var(--kimai-red)]/40 bg-[var(--kimai-red)]/10 px-3 py-2 font-medium text-[var(--kimai-red)]"
            >
              {errorMessage}
            </div>
          )}

          {tab === 'parse' && (
            <div className="space-y-3.5">
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label htmlFor="kimai-ai-log-input" className="font-semibold text-[var(--kimai-muted)]">
                    Describe your work in plain language
                  </label>
                  <button
                    type="button"
                    data-testid="kimai-ai-sample-log-btn"
                    onClick={() => setWorkNotes(SAMPLE_WORK_LOG)}
                    className="font-medium text-[var(--kimai-brand)] underline"
                  >
                    Try sample note
                  </button>
                </div>
                <textarea
                  id="kimai-ai-log-input"
                  data-testid="kimai-ai-log-input"
                  rows={4}
                  value={workNotes}
                  onChange={(e) => setWorkNotes(e.target.value)}
                  placeholder='e.g. "Spent 2.5h today refactoring Acme API auth and 45m on client sync"'
                  className="w-full rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-2.5 text-xs focus:border-[var(--kimai-brand)] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="kimai-ai-parse-run-btn"
                  disabled={anyBusy || !workNotes.trim()}
                  onClick={handleParseWorkLog}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[var(--kimai-brand)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--kimai-brand-hover)] disabled:opacity-45"
                >
                  <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{parseBusy ? 'Parsing work log...' : 'Parse Work Log'}</span>
                </button>
                {parseBusy && (
                  <button
                    type="button"
                    data-testid="kimai-ai-stop-btn"
                    onClick={stopActive}
                    className="inline-flex items-center gap-1 rounded-md bg-[var(--kimai-red)] px-3 py-2 text-xs font-semibold text-white"
                  >
                    <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                )}
              </div>

              {parseBusy && parseRaw && (
                <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] p-3 font-mono text-[11px]">
                  {parseRaw}
                </pre>
              )}

              {loggedNotice && (
                <div
                  role="status"
                  className="rounded-md border border-[var(--kimai-green)]/40 bg-[var(--kimai-green)]/10 px-3 py-2 font-medium text-[var(--kimai-green)]"
                >
                  {loggedNotice}
                </div>
              )}

              {drafts.length > 0 && (
                <div className="space-y-2.5 rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">
                      Parsed Timesheet Entries ({selectedDrafts.length}/{drafts.length} selected)
                    </span>
                    <button
                      type="button"
                      data-testid="kimai-ai-log-entries-btn"
                      disabled={selectedDrafts.length === 0}
                      onClick={() => {
                        onCommitDrafts(selectedDrafts);
                        setLoggedNotice(
                          `Logged ${selectedDrafts.length} timesheet ${selectedDrafts.length === 1 ? 'entry' : 'entries'} into Kimai.`,
                        );
                        setDrafts([]);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-[var(--kimai-green)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[var(--kimai-green-hover)] disabled:opacity-45"
                    >
                      <ListChecks className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Log Entries ({selectedDrafts.length})</span>
                    </button>
                  </div>

                  <ul className="space-y-2">
                    {drafts.map((draft) => {
                      const projList = state.projects.filter(
                        (p) => p.customerId === draft.customerId,
                      );
                      return (
                        <li
                          key={draft.id}
                          className="space-y-2 rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <label className="flex cursor-pointer items-center gap-2 font-semibold">
                              <input
                                type="checkbox"
                                checked={draft.selected}
                                onChange={(e) =>
                                  setDrafts((prev) =>
                                    prev.map((d) =>
                                      d.id === draft.id ? { ...d, selected: e.target.checked } : d,
                                    ),
                                  )
                                }
                              />
                              <span>{draft.description}</span>
                            </label>
                            <span className="tabular-nums shrink-0 rounded bg-[var(--kimai-brand)]/10 px-1.5 py-0.5 font-bold text-[var(--kimai-brand)]">
                              {(draft.durationMinutes / 60).toFixed(2)} h
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <select
                              aria-label="Draft customer"
                              value={draft.customerId}
                              onChange={(e) => {
                                const cid = e.target.value;
                                const firstProj = state.projects.find((p) => p.customerId === cid);
                                setDrafts((prev) =>
                                  prev.map((d) =>
                                    d.id === draft.id
                                      ? {
                                          ...d,
                                          customerId: cid,
                                          projectId: firstProj?.id ?? d.projectId,
                                        }
                                      : d,
                                  ),
                                );
                              }}
                              className="rounded border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2 py-1"
                            >
                              {state.customers.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>

                            <select
                              aria-label="Draft project"
                              value={draft.projectId}
                              onChange={(e) =>
                                setDrafts((prev) =>
                                  prev.map((d) =>
                                    d.id === draft.id ? { ...d, projectId: e.target.value } : d,
                                  ),
                                )
                              }
                              className="rounded border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2 py-1"
                            >
                              {(projList.length > 0 ? projList : state.projects).map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="grid grid-cols-3 gap-2">
                            <input
                              type="date"
                              aria-label="Draft date"
                              value={draft.date}
                              onChange={(e) =>
                                setDrafts((prev) =>
                                  prev.map((d) =>
                                    d.id === draft.id ? { ...d, date: e.target.value } : d,
                                  ),
                                )
                              }
                              className="rounded border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2 py-1"
                            />
                            <input
                              type="number"
                              min="5"
                              step="5"
                              aria-label="Draft duration minutes"
                              value={draft.durationMinutes}
                              onChange={(e) =>
                                setDrafts((prev) =>
                                  prev.map((d) =>
                                    d.id === draft.id
                                      ? {
                                          ...d,
                                          durationMinutes: Math.max(
                                            5,
                                            Number.parseInt(e.target.value, 10) || 15,
                                          ),
                                        }
                                      : d,
                                  ),
                                )
                              }
                              className="tabular-nums rounded border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2 py-1"
                            />
                            <label className="inline-flex cursor-pointer items-center justify-end gap-1.5 font-medium">
                              <input
                                type="checkbox"
                                checked={draft.billable}
                                onChange={(e) =>
                                  setDrafts((prev) =>
                                    prev.map((d) =>
                                      d.id === draft.id
                                        ? { ...d, billable: e.target.checked }
                                        : d,
                                    ),
                                  )
                                }
                              />
                              <span>Billable</span>
                            </label>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}

          {tab === 'report' && (
            <div className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ai-report-customer" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                    Client Filter
                  </label>
                  <select
                    id="ai-report-customer"
                    data-testid="kimai-ai-report-customer"
                    value={reportCustomerId}
                    onChange={(e) => setReportCustomerId(e.target.value)}
                    className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                  >
                    <option value="all">All Clients</option>
                    {state.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="ai-report-scope" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                    Time Log Scope ({scopedReportEntries.length} entries)
                  </label>
                  <select
                    id="ai-report-scope"
                    data-testid="kimai-ai-report-scope"
                    value={reportScope}
                    onChange={(e) =>
                      setReportScope(e.target.value as 'unbilled' | 'this-week' | 'all')
                    }
                    className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                  >
                    <option value="unbilled">Unbilled Billable Entries</option>
                    <option value="this-week">Current Week</option>
                    <option value="all">All Logged Entries</option>
                  </select>
                </div>
              </div>

              <div>
                <span className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                  Output Style
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setReportMode('weekly-status')}
                    className={`rounded-md border px-3 py-2 text-left font-semibold ${
                      reportMode === 'weekly-status'
                        ? 'border-[var(--kimai-brand)] bg-[var(--kimai-brand)]/10 text-[var(--kimai-brand)]'
                        : 'border-[var(--kimai-border)] text-[var(--kimai-muted)]'
                    }`}
                  >
                    Weekly Status Summary
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportMode('invoice-narratives')}
                    className={`rounded-md border px-3 py-2 text-left font-semibold ${
                      reportMode === 'invoice-narratives'
                        ? 'border-[var(--kimai-brand)] bg-[var(--kimai-brand)]/10 text-[var(--kimai-brand)]'
                        : 'border-[var(--kimai-border)] text-[var(--kimai-muted)]'
                    }`}
                  >
                    Invoice Line-Item Copy
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="ai-report-note" className="mb-1 block font-semibold text-[var(--kimai-muted)]">
                  Optional focus or tone instruction
                </label>
                <input
                  id="ai-report-note"
                  type="text"
                  value={reportNote}
                  onChange={(e) => setReportNote(e.target.value)}
                  placeholder="e.g. Executive-friendly bullet points highlighting production rollout"
                  className="w-full rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2.5 py-1.5"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="kimai-ai-report-run-btn"
                  disabled={anyBusy || scopedReportEntries.length === 0}
                  onClick={handleGenerateReport}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[var(--kimai-brand)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--kimai-brand-hover)] disabled:opacity-45"
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{reportBusy ? 'Drafting report...' : 'Generate Client Report'}</span>
                </button>
                {reportBusy && (
                  <button
                    type="button"
                    data-testid="kimai-ai-stop-btn"
                    onClick={stopActive}
                    className="inline-flex items-center gap-1 rounded-md bg-[var(--kimai-red)] px-3 py-2 text-xs font-semibold text-white"
                  >
                    <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                    <span>Stop</span>
                  </button>
                )}
              </div>

              {reportOutput && (
                <div className="space-y-2 rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-[var(--kimai-brand)]">
                      AI Draft (Review before sending)
                    </span>
                    <button
                      type="button"
                      data-testid="kimai-ai-copy-report-btn"
                      onClick={handleCopyReport}
                      className="inline-flex items-center gap-1 rounded border border-[var(--kimai-border)] bg-[var(--kimai-surface)] px-2 py-1 text-[11px] font-semibold hover:border-[var(--kimai-brand)]"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3 w-3 text-[var(--kimai-green)]" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <ClipboardCopy className="h-3 w-3" aria-hidden="true" />
                          <span>Copy Report</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div
                    data-testid="kimai-ai-report-output"
                    className="max-h-[420px] overflow-y-auto whitespace-pre-wrap rounded-md border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-3 text-xs leading-relaxed"
                  >
                    {reportOutput}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
