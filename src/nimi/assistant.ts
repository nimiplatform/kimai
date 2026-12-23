import type {
  NimiLocalAppTextMessage,
  NimiLocalAppTextTurnEvent,
} from '@nimiplatform/sdk/app';
import {
  addDaysIso,
  addSecondsToTime,
  computeEntryHours,
  computeEntryRevenue,
  createEntityId,
  formatMoney,
  getTodayIso,
} from '../kimai/calculations';
import type { KimaiState, TimesheetEntry } from '../kimai/types';
import {
  getAccountEpoch,
  isNimiConnectionRequiredResult,
  registerActiveNimiOperation,
  requireNimiRuntime,
  type RequireRuntimeFn,
} from './runtime';

export const SLOT_BILLING_ASSISTANT = 'billing_assistant';

export interface ParsedTimesheetDraft {
  readonly id: string;
  readonly selected: boolean;
  readonly date: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly durationMinutes: number;
  readonly customerId: string;
  readonly projectId: string;
  readonly activityId: string;
  readonly description: string;
  readonly billable: boolean;
  readonly tags: readonly string[];
}

export type ClientReportMode = 'weekly-status' | 'invoice-narratives';

export type StreamWorkLogParseOutcome =
  | {
      readonly status: 'completed';
      readonly drafts: readonly ParsedTimesheetDraft[];
      readonly rawText: string;
    }
  | { readonly status: 'connection-required' }
  | { readonly status: 'cancelled' }
  | { readonly status: 'failed'; readonly message: string };

export type StreamClientReportOutcome =
  | { readonly status: 'completed'; readonly report: string }
  | { readonly status: 'connection-required' }
  | { readonly status: 'cancelled' }
  | { readonly status: 'failed'; readonly message: string };

function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function tokenOverlapScore(query: string, candidate: string): number {
  const qNorm = normalizeToken(query);
  const cNorm = normalizeToken(candidate);
  if (!qNorm || !cNorm) return 0;
  if (cNorm === qNorm) return 100;
  if (cNorm.includes(qNorm) || qNorm.includes(cNorm)) return 60;
  const qTokens = qNorm.split(' ').filter((t) => t.length >= 2);
  const cTokens = new Set(cNorm.split(' ').filter((t) => t.length >= 2));
  let hits = 0;
  for (const token of qTokens) {
    if (cTokens.has(token)) {
      hits += 1;
    } else {
      for (const ct of cTokens) {
        if (ct.startsWith(token) || token.startsWith(ct)) {
          hits += 0.6;
          break;
        }
      }
    }
  }
  return hits * 15;
}

function resolveBestContext(
  state: KimaiState,
  hints: {
    readonly customerHint?: string;
    readonly projectHint?: string;
    readonly activityHint?: string;
    readonly description?: string;
  },
): {
  readonly customerId: string;
  readonly projectId: string;
  readonly activityId: string;
  readonly billableDefault: boolean;
} {
  const combined = [
    hints.customerHint ?? '',
    hints.projectHint ?? '',
    hints.description ?? '',
  ]
    .join(' ')
    .trim();

  let project = state.projects.find((p) => p.id === hints.projectHint);
  let customer = state.customers.find((c) => c.id === hints.customerHint);

  if (!project) {
    let bestScore = 0;
    for (const candidate of state.projects) {
      const cust = state.customers.find((c) => c.id === candidate.customerId);
      const score =
        tokenOverlapScore(hints.projectHint ?? '', candidate.name) * 2
        + tokenOverlapScore(combined, `${cust?.name ?? ''} ${candidate.name}`);
      if (score > bestScore) {
        bestScore = score;
        project = candidate;
      }
    }
  }

  if (!customer && project) {
    customer = state.customers.find((c) => c.id === project!.customerId);
  }
  if (!customer && hints.customerHint) {
    let bestScore = 0;
    for (const candidate of state.customers) {
      const score = tokenOverlapScore(hints.customerHint, candidate.name);
      if (score > bestScore) {
        bestScore = score;
        customer = candidate;
      }
    }
  }

  const fallbackCustomer = customer ?? state.customers[0];
  const fallbackProject =
    project
    ?? state.projects.find((p) => p.customerId === fallbackCustomer?.id)
    ?? state.projects[0];

  const finalCustomerId = fallbackProject?.customerId ?? fallbackCustomer?.id ?? '';
  const finalProjectId = fallbackProject?.id ?? '';

  let activity = state.activities.find((a) => a.id === hints.activityHint);
  if (!activity) {
    const activityQuery = `${hints.activityHint ?? ''} ${hints.description ?? ''}`.trim();
    let bestScore = 0;
    for (const candidate of state.activities) {
      if (candidate.projectId && candidate.projectId !== finalProjectId) continue;
      let score = tokenOverlapScore(activityQuery, candidate.name);
      const descLower = activityQuery.toLowerCase();
      if (/sync|call|meeting|standup|demo|workshop|discovery/.test(descLower) && /sync|discovery/i.test(candidate.name)) {
        score += 45;
      }
      if (/review|qa|test|bug|audit/.test(descLower) && /review|qa/i.test(candidate.name)) {
        score += 40;
      }
      if (/ui|css|design|frontend|component|layout/.test(descLower) && /frontend|ui/i.test(candidate.name)) {
        score += 40;
      }
      if (/api|auth|backend|refactor|database|migration|server/.test(descLower) && /architecture|engineering|dev/i.test(candidate.name)) {
        score += 35;
      }
      if (score > bestScore) {
        bestScore = score;
        activity = candidate;
      }
    }
  }

  const finalActivity =
    activity
    ?? state.activities.find((a) => a.projectId === null || a.projectId === finalProjectId)
    ?? state.activities[0];

  return {
    customerId: finalCustomerId,
    projectId: finalProjectId,
    activityId: finalActivity?.id ?? '',
    billableDefault: finalActivity?.billableDefault ?? true,
  };
}

function extractJsonPayload(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    const arrStart = candidate.indexOf('[');
    const arrEnd = candidate.lastIndexOf(']');
    if (arrStart !== -1 && arrEnd > arrStart) {
      try {
        return JSON.parse(candidate.slice(arrStart, arrEnd + 1)) as unknown;
      } catch {
        // continue
      }
    }
    const objStart = candidate.indexOf('{');
    const objEnd = candidate.lastIndexOf('}');
    if (objStart !== -1 && objEnd > objStart) {
      try {
        return JSON.parse(candidate.slice(objStart, objEnd + 1)) as unknown;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function normalizeIsoDate(raw: unknown, fallbackDate: string): string {
  if (typeof raw !== 'string') return fallbackDate;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  if (/yesterday/i.test(trimmed)) return addDaysIso(fallbackDate, -1);
  return fallbackDate;
}

export function parseNaturalLanguageWorkLog(
  workNotes: string,
  state: KimaiState,
  todayIso: string = getTodayIso(),
): readonly ParsedTimesheetDraft[] {
  const cleaned = workNotes.trim();
  if (!cleaned) return [];

  const isYesterday = /\byesterday\b/i.test(cleaned);
  const defaultDate = isYesterday ? addDaysIso(todayIso, -1) : todayIso;
  const clauses = cleaned
    .split(/\r?\n|;|(?:\s+and\s+(?=(?:spent\s+)?\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m)\b))/i)
    .map((s) => s.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean);

  const drafts: ParsedTimesheetDraft[] = [];
  let cursorStart = '09:00';
  let lastCustomerId: string | undefined;
  let lastProjectId: string | undefined;

  for (const clause of clauses) {
    const combinedMatch = /\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\s*(?:(\d+)\s*(?:minutes?|mins?|m))?\b/i.exec(
      clause,
    );
    const minutesOnlyMatch = /\b(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m)\b/i.exec(clause);

    let durationMinutes = 0;
    if (combinedMatch) {
      const hours = Number.parseFloat(combinedMatch[1]!);
      const extraMins = combinedMatch[2] ? Number.parseInt(combinedMatch[2], 10) : 0;
      durationMinutes = Math.round(hours * 60 + extraMins);
    } else if (minutesOnlyMatch) {
      durationMinutes = Math.round(Number.parseFloat(minutesOnlyMatch[1]!));
    }
    if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) continue;

    const clauseDate = /\byesterday\b/i.test(clause)
      ? addDaysIso(todayIso, -1)
      : /\btoday\b/i.test(clause)
        ? todayIso
        : defaultDate;

    const description = clause
      .replace(/^(?:spent|logged|worked|did)\s+/i, '')
      .replace(/\b\d+(?:\.\d+)?\s*(?:hours?|hrs?|h)(?:\s*\d+\s*(?:minutes?|mins?|m))?\b/gi, '')
      .replace(/\b\d+(?:\.\d+)?\s*(?:minutes?|mins?|m)\b/gi, '')
      .replace(/\b(?:today|yesterday)\b/gi, '')
      .replace(/^(?:on|for|doing)\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim();

    const finalDesc = description
      ? description.charAt(0).toUpperCase() + description.slice(1)
      : 'Logged work session';

    const resolved = resolveBestContext(state, {
      description: finalDesc,
      customerHint: lastCustomerId,
      projectHint: lastProjectId,
    });

    const explicitMatchFound =
      state.projects.some((p) => tokenOverlapScore(finalDesc, p.name) > 0)
      || state.customers.some((c) => tokenOverlapScore(finalDesc, c.name) > 0);

    const customerId = explicitMatchFound ? resolved.customerId : (lastCustomerId ?? resolved.customerId);
    const projectId = explicitMatchFound ? resolved.projectId : (lastProjectId ?? resolved.projectId);
    lastCustomerId = customerId;
    lastProjectId = projectId;

    const nonBillableHint = /\b(non[- ]?billable|unbillable|internal|admin)\b/i.test(clause);
    const billable = nonBillableHint ? false : resolved.billableDefault;

    const endTime = addSecondsToTime(cursorStart, durationMinutes * 60);
    drafts.push({
      id: createEntityId('draft'),
      selected: true,
      date: clauseDate,
      startTime: cursorStart,
      endTime,
      durationMinutes,
      customerId,
      projectId,
      activityId: resolved.activityId,
      description: finalDesc,
      billable,
      tags: ['ai-parsed'],
    });
    cursorStart = endTime;
  }
  return drafts;
}

export function parseAiWorkLogResponse(
  rawText: string,
  state: KimaiState,
  todayIso: string = getTodayIso(),
  originalNotes = '',
): readonly ParsedTimesheetDraft[] {
  const parsed = extractJsonPayload(rawText);
  const rawItems: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { entries?: unknown[] }).entries)
      ? (parsed as { entries: unknown[] }).entries
      : [];

  const drafts: ParsedTimesheetDraft[] = [];
  let cursorStart = '09:00';

  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    let durationMinutes = 0;
    if (typeof obj.durationMinutes === 'number' && Number.isFinite(obj.durationMinutes)) {
      durationMinutes = Math.round(obj.durationMinutes);
    } else if (typeof obj.hours === 'number' && Number.isFinite(obj.hours)) {
      durationMinutes = Math.round(obj.hours * 60);
    } else if (typeof obj.durationHours === 'number' && Number.isFinite(obj.durationHours)) {
      durationMinutes = Math.round(obj.durationHours * 60);
    } else if (typeof obj.durationSeconds === 'number' && Number.isFinite(obj.durationSeconds)) {
      durationMinutes = Math.round(obj.durationSeconds / 60);
    }
    if (durationMinutes <= 0 || durationMinutes > 24 * 60) continue;

    const description =
      typeof obj.description === 'string' && obj.description.trim()
        ? obj.description.trim()
        : 'Work session';

    const resolved = resolveBestContext(state, {
      customerHint:
        typeof obj.customerId === 'string'
          ? obj.customerId
          : typeof obj.customer === 'string'
            ? obj.customer
            : typeof obj.customerName === 'string'
              ? obj.customerName
              : undefined,
      projectHint:
        typeof obj.projectId === 'string'
          ? obj.projectId
          : typeof obj.project === 'string'
            ? obj.project
            : typeof obj.projectName === 'string'
              ? obj.projectName
              : undefined,
      activityHint:
        typeof obj.activityId === 'string'
          ? obj.activityId
          : typeof obj.activity === 'string'
            ? obj.activity
            : typeof obj.activityName === 'string'
              ? obj.activityName
              : undefined,
      description,
    });

    const date = normalizeIsoDate(obj.date, todayIso);
    const startTime =
      typeof obj.startTime === 'string' && /^\d{2}:\d{2}$/.test(obj.startTime.trim())
        ? obj.startTime.trim()
        : cursorStart;
    const endTime = addSecondsToTime(startTime, durationMinutes * 60);
    cursorStart = endTime;

    const tags = Array.isArray(obj.tags)
      ? obj.tags
          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          .map((t) => t.trim().toLowerCase())
          .slice(0, 6)
      : [];

    drafts.push({
      id: createEntityId('draft'),
      selected: true,
      date,
      startTime,
      endTime,
      durationMinutes,
      customerId: resolved.customerId,
      projectId: resolved.projectId,
      activityId: resolved.activityId,
      description,
      billable: typeof obj.billable === 'boolean' ? obj.billable : resolved.billableDefault,
      tags,
    });
  }

  if (drafts.length > 0) return drafts;
  return parseNaturalLanguageWorkLog(originalNotes || rawText, state, todayIso);
}

export function buildWorkLogParseMessages(
  workNotes: string,
  state: KimaiState,
  todayIso: string,
): readonly NimiLocalAppTextMessage[] {
  const catalog = {
    today: todayIso,
    customers: state.customers.map((c) => ({ id: c.id, name: c.name })),
    projects: state.projects.map((p) => ({ id: p.id, customerId: p.customerId, name: p.name })),
    activities: state.activities.map((a) => ({
      id: a.id,
      projectId: a.projectId,
      name: a.name,
      billableDefault: a.billableDefault,
    })),
  };

  return [
    {
      role: 'system',
      text:
        'You are Kimai AI Timesheet Parser. Convert natural-language work notes into a strict JSON object {"entries":[...]} with no extra prose. '
        + 'Each entry must include: date (YYYY-MM-DD), durationMinutes (positive integer), customerId, projectId, activityId, description, billable (boolean), tags (array of short strings). '
        + 'Always map to IDs from the real connected Kimai server catalog.',
    },
    {
      role: 'user',
      text: `Kimai Server Catalog:\n${JSON.stringify(catalog, null, 2)}\n\nWork log notes:\n${workNotes.trim()}`,
    },
  ];
}

export function buildClientReportMessages(options: {
  readonly entries: readonly TimesheetEntry[];
  readonly state: KimaiState;
  readonly mode: ClientReportMode;
  readonly periodLabel: string;
  readonly audienceNote?: string;
}): readonly NimiLocalAppTextMessage[] {
  const customerById = new Map(options.state.customers.map((c) => [c.id, c]));
  const projectById = new Map(options.state.projects.map((p) => [p.id, p]));
  const activityById = new Map(options.state.activities.map((a) => [a.id, a]));

  const rows = options.entries.map((entry) => {
    const { hourlyRate, currency, amount } = computeEntryRevenue(entry, options.state);
    return {
      date: entry.date,
      customer: customerById.get(entry.customerId)?.name ?? 'Client',
      project: projectById.get(entry.projectId)?.name ?? 'Project',
      activity: activityById.get(entry.activityId)?.name ?? 'Activity',
      hours: computeEntryHours(entry.durationSeconds),
      billable: entry.billable,
      exported: entry.exported,
      rate: `${formatMoney(hourlyRate, currency)}/h`,
      amount: formatMoney(amount, currency),
      description: entry.description,
      tags: entry.tags,
    };
  });

  const instruction =
    options.mode === 'weekly-status'
      ? 'Write a crisp, client-ready Weekly Status Summary grouped by project with exact logged hours. Never invent hours or deliverables not present in the Kimai logs.'
      : 'Write polished, invoice-ready Line-Item Narratives grouped by Customer and Project with exact hours, rates, and subtotals. Never invent hours or rates.';

  return [
    { role: 'system', text: `You are Kimai AI Client Report & Billing Assistant. ${instruction}` },
    {
      role: 'user',
      text: `Period: ${options.periodLabel}\n${options.audienceNote ? `Additional note: ${options.audienceNote}\n` : ''}\nGrounded Kimai Server Timesheet Logs (${rows.length} entries):\n${JSON.stringify(rows, null, 2)}`,
    },
  ];
}

async function streamBillingAssistantTurn(options: {
  readonly feature: string;
  readonly messages: readonly NimiLocalAppTextMessage[];
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: string, accumulated: string) => void;
  readonly requireRuntimeFn?: RequireRuntimeFn;
}): Promise<
  | { readonly status: 'completed'; readonly text: string }
  | { readonly status: 'connection-required' }
  | { readonly status: 'cancelled' }
  | { readonly status: 'failed'; readonly message: string }
> {
  const startEpoch = getAccountEpoch();
  const requireFn = options.requireRuntimeFn ?? requireNimiRuntime;
  const runtime = await requireFn({
    feature: options.feature,
    action: 'ai',
    slotId: SLOT_BILLING_ASSISTANT,
    ...(options.signal ? { signal: options.signal } : {}),
  });

  if (startEpoch !== getAccountEpoch()) return { status: 'cancelled' };
  if (isNimiConnectionRequiredResult(runtime) || !runtime.ok) {
    return { status: 'connection-required' };
  }

  const { scope } = runtime;
  if (options.signal?.aborted || scope.signal.aborted) return { status: 'cancelled' };

  let fullText = '';
  let aborted = false;

  const stream = await scope.client.ai.text.streamTurn({
    selection: { slotId: SLOT_BILLING_ASSISTANT },
    messages: options.messages,
  });

  const cancelStream = () => {
    aborted = true;
    void Promise.resolve(stream.cancel()).catch(() => undefined);
  };

  const unregister = registerActiveNimiOperation(cancelStream);
  options.signal?.addEventListener('abort', cancelStream, { once: true });
  scope.signal.addEventListener('abort', cancelStream, { once: true });

  try {
    for await (const event of stream as AsyncIterable<NimiLocalAppTextTurnEvent>) {
      if (
        aborted
        || startEpoch !== getAccountEpoch()
        || options.signal?.aborted
        || scope.signal.aborted
      ) {
        cancelStream();
        return { status: 'cancelled' };
      }
      if (event.type === 'delta' && event.text) {
        fullText += event.text;
        options.onDelta?.(event.text, fullText);
      } else if (event.type === 'failed') {
        const hint = event.actionHint ? ` (${event.actionHint})` : '';
        return {
          status: 'failed',
          message: `${event.reasonCode || 'AI generation failed'}${hint}`,
        };
      } else if (event.type === 'completed') {
        if (startEpoch !== getAccountEpoch()) return { status: 'cancelled' };
        return { status: 'completed', text: fullText };
      }
    }
    return aborted || startEpoch !== getAccountEpoch()
      ? { status: 'cancelled' }
      : { status: 'completed', text: fullText };
  } catch (error) {
    if (
      aborted
      || startEpoch !== getAccountEpoch()
      || options.signal?.aborted
      || scope.signal.aborted
    ) {
      return { status: 'cancelled' };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
    };
  } finally {
    unregister();
    options.signal?.removeEventListener('abort', cancelStream);
    scope.signal.removeEventListener('abort', cancelStream);
  }
}

export async function streamParseWorkLog(options: {
  readonly workNotes: string;
  readonly state: KimaiState;
  readonly todayIso?: string;
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: string, accumulated: string) => void;
  readonly requireRuntimeFn?: RequireRuntimeFn;
}): Promise<StreamWorkLogParseOutcome> {
  const todayIso = options.todayIso ?? getTodayIso();
  const messages = buildWorkLogParseMessages(options.workNotes, options.state, todayIso);
  const result = await streamBillingAssistantTurn({
    feature: 'Parse Natural-Language Work Log',
    messages,
    signal: options.signal,
    onDelta: options.onDelta,
    requireRuntimeFn: options.requireRuntimeFn,
  });
  if (result.status !== 'completed') return result;

  const drafts = parseAiWorkLogResponse(result.text, options.state, todayIso, options.workNotes);
  if (drafts.length === 0) {
    return {
      status: 'failed',
      message: 'Could not extract any valid time entries. Include a duration such as "2.5h" or "45m".',
    };
  }
  return { status: 'completed', drafts, rawText: result.text };
}

export async function streamClientReport(options: {
  readonly entries: readonly TimesheetEntry[];
  readonly state: KimaiState;
  readonly mode: ClientReportMode;
  readonly periodLabel: string;
  readonly audienceNote?: string;
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: string, accumulated: string) => void;
  readonly requireRuntimeFn?: RequireRuntimeFn;
}): Promise<StreamClientReportOutcome> {
  if (options.entries.length === 0) {
    return { status: 'failed', message: 'No timesheet entries match the selected report scope.' };
  }
  const messages = buildClientReportMessages({
    entries: options.entries,
    state: options.state,
    mode: options.mode,
    periodLabel: options.periodLabel,
    audienceNote: options.audienceNote,
  });
  const result = await streamBillingAssistantTurn({
    feature:
      options.mode === 'weekly-status'
        ? 'Generate Client Weekly Status Report'
        : 'Generate Invoice Line-Item Narratives',
    messages,
    signal: options.signal,
    onDelta: options.onDelta,
    requireRuntimeFn: options.requireRuntimeFn,
  });
  if (result.status !== 'completed') return result;
  return { status: 'completed', report: result.text.trim() };
}
