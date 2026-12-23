import { addSecondsToTime, formatTimeFromDate } from './calculations';
import {
  CURRENCY_SYMBOLS,
  KIMAI_COLOR_SWATCHES,
  type ActiveTimer,
  type Activity,
  type CurrencyCode,
  type Customer,
  type Project,
  type TimesheetEntry,
} from './types';

export const KIMAI_CONFIRM_ACTION_HEADER = 'x-kimai-confirm-action';

export class KimaiApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'KimaiApiError';
    this.status = status;
  }
}

function normalizeCurrency(raw: unknown): CurrencyCode {
  if (typeof raw === 'string') {
    const upper = raw.trim().toUpperCase() as CurrencyCode;
    if (upper in CURRENCY_SYMBOLS) return upper;
  }
  return 'USD';
}

function pickColor(raw: unknown, idx: number): string {
  if (typeof raw === 'string' && /^#[0-9a-f]{3,8}$/i.test(raw.trim())) {
    return raw.trim();
  }
  return KIMAI_COLOR_SWATCHES[idx % KIMAI_COLOR_SWATCHES.length]!;
}

async function parseJsonResponse<T>(res: Response): Promise<T> {
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) {
    const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
    const msg =
      (typeof obj?.message === 'string' && obj.message)
      || (typeof obj?.error === 'string' && obj.error)
      || `Kimai REST API error (HTTP ${res.status})`;
    throw new KimaiApiError(msg, res.status);
  }
  return body as T;
}

export function formatKimaiDurationHours(hours: number | null | undefined): string {
  if (typeof hours !== 'number' || !Number.isFinite(hours) || hours <= 0) {
    return '0:00';
  }
  const totalMinutes = Math.round(hours * 60);
  const wholeHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  return `${wholeHours}:${String(remMinutes).padStart(2, '0')}`;
}

async function resolveKimaiColorForWrite(
  proxyBaseUrl: string,
  rawColor: string | undefined,
  fetchImpl: typeof fetch,
): Promise<string | undefined> {
  const candidate = typeof rawColor === 'string' ? rawColor.trim() : '';
  if (!/^#[0-9a-f]{3,8}$/i.test(candidate)) return undefined;
  const candidateLower = candidate.toLowerCase();

  try {
    const res = await fetchImpl(`${proxyBaseUrl}/api/config/colors`, {
      headers: { accept: 'application/json' },
    });
    if (res.ok) {
      const body = (await res.json()) as unknown;
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        const values = Object.values(body as Record<string, unknown>).filter(
          (v): v is string => typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim()),
        );
        if (values.length === 0) return candidate;
        const matched = values.find((v) => v.trim().toLowerCase() === candidateLower);
        return matched ? matched.trim() : undefined;
      }
      if (Array.isArray(body) && body.length === 0) {
        return candidate;
      }
    }
  } catch {
    // Fall through to official Kimai default theme swatch allowlist check.
  }

  return KIMAI_COLOR_SWATCHES.find((c) => c.toLowerCase() === candidateLower);
}

async function ensureKimaiTags(
  proxyBaseUrl: string,
  tags: readonly string[] | undefined,
  fetchImpl: typeof fetch,
): Promise<string[]> {
  if (!tags || tags.length === 0) return [];
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(trimmed);
  }
  if (cleaned.length === 0) return [];

  const existing = new Set<string>();
  try {
    const listRes = await fetchImpl(`${proxyBaseUrl}/api/tags`, {
      headers: { accept: 'application/json' },
    });
    if (listRes.ok) {
      const rawList = (await listRes.json()) as unknown;
      if (Array.isArray(rawList)) {
        for (const item of rawList) {
          if (typeof item === 'string' && item.trim()) {
            existing.add(item.trim().toLowerCase());
          } else if (
            item
            && typeof item === 'object'
            && typeof (item as { name?: unknown }).name === 'string'
          ) {
            existing.add((item as { name: string }).name.trim().toLowerCase());
          }
        }
      }
    }
  } catch {
    // Best-effort lookup before attempting creation.
  }

  for (const name of cleaned) {
    if (existing.has(name.toLowerCase())) continue;
    try {
      await fetchImpl(`${proxyBaseUrl}/api/tags`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ name, visible: true }),
      });
    } catch {
      // Ignore if tag creation is restricted for non-admin Kimai users.
    }
  }
  return cleaned;
}

export function mapKimaiCustomer(raw: Record<string, unknown>, idx = 0): Customer {
  const serverId = typeof raw.id === 'number' ? raw.id : Number.parseInt(String(raw.id ?? 0), 10);
  return {
    id: String(serverId),
    serverId: Number.isSafeInteger(serverId) && serverId > 0 ? serverId : undefined,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `Customer #${serverId}`,
    company: typeof raw.company === 'string' ? raw.company : '',
    contactEmail: typeof raw.email === 'string' ? raw.email : '',
    currency: normalizeCurrency(raw.currency),
    hourlyRate:
      typeof raw.hourlyRate === 'number' && Number.isFinite(raw.hourlyRate)
        ? raw.hourlyRate
        : 0,
    color: pickColor(raw.color ?? raw['color-safe'], idx),
    visible: raw.visible !== false,
    comment: typeof raw.comment === 'string' ? raw.comment : '',
  };
}

export function mapKimaiProject(raw: Record<string, unknown>, idx = 0): Project {
  const serverId = typeof raw.id === 'number' ? raw.id : Number.parseInt(String(raw.id ?? 0), 10);
  const custVal = raw.customer;
  const customerId =
    typeof custVal === 'number'
      ? String(custVal)
      : custVal && typeof custVal === 'object' && typeof (custVal as { id?: unknown }).id === 'number'
        ? String((custVal as { id: number }).id)
        : '';
  const timeBudgetSec =
    typeof raw.timeBudget === 'number' && Number.isFinite(raw.timeBudget) && raw.timeBudget > 0
      ? raw.timeBudget
      : null;
  const moneyBudgetVal =
    typeof raw.budget === 'number' && Number.isFinite(raw.budget) && raw.budget > 0
      ? raw.budget
      : null;

  return {
    id: String(serverId),
    serverId: Number.isSafeInteger(serverId) && serverId > 0 ? serverId : undefined,
    customerId,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `Project #${serverId}`,
    orderNumber: typeof raw.orderNumber === 'string' ? raw.orderNumber : '',
    hourlyRate:
      typeof raw.hourlyRate === 'number' && Number.isFinite(raw.hourlyRate) ? raw.hourlyRate : null,
    timeBudgetHours: timeBudgetSec !== null ? Math.round((timeBudgetSec / 3600) * 100) / 100 : null,
    moneyBudget: moneyBudgetVal,
    color: pickColor(raw.color ?? raw['color-safe'], idx),
    visible: raw.visible !== false,
    comment: typeof raw.comment === 'string' ? raw.comment : '',
  };
}

export function mapKimaiActivity(raw: Record<string, unknown>, idx = 0): Activity {
  const serverId = typeof raw.id === 'number' ? raw.id : Number.parseInt(String(raw.id ?? 0), 10);
  const projVal = raw.project;
  const projectId =
    typeof projVal === 'number' && projVal > 0
      ? String(projVal)
      : projVal && typeof projVal === 'object' && typeof (projVal as { id?: unknown }).id === 'number'
        ? String((projVal as { id: number }).id)
        : null;
  return {
    id: String(serverId),
    serverId: Number.isSafeInteger(serverId) && serverId > 0 ? serverId : undefined,
    projectId,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `Activity #${serverId}`,
    hourlyRate:
      typeof raw.hourlyRate === 'number' && Number.isFinite(raw.hourlyRate) ? raw.hourlyRate : null,
    billableDefault: raw.billable !== false,
    color: pickColor(raw.color ?? raw['color-safe'], idx),
    visible: raw.visible !== false,
    comment: typeof raw.comment === 'string' ? raw.comment : '',
  };
}

function extractNumericId(val: unknown): string {
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (val && typeof val === 'object' && typeof (val as { id?: unknown }).id === 'number') {
    return String((val as { id: number }).id);
  }
  return '';
}

export function mapKimaiTimesheet(
  raw: Record<string, unknown>,
  serverOrigin: string,
  projectsById: ReadonlyMap<string, Project>,
): { readonly entry?: TimesheetEntry; readonly activeTimer?: ActiveTimer } {
  const serverId = typeof raw.id === 'number' ? raw.id : Number.parseInt(String(raw.id ?? 0), 10);
  const projectId = extractNumericId(raw.project);
  const activityId = extractNumericId(raw.activity);
  const projectObj =
    raw.project && typeof raw.project === 'object' ? (raw.project as Record<string, unknown>) : null;
  const customerId =
    extractNumericId(projectObj?.customer)
    || projectsById.get(projectId)?.customerId
    || '';

  const beginRaw = typeof raw.begin === 'string' ? raw.begin : new Date().toISOString();
  const endRaw = typeof raw.end === 'string' && raw.end.trim() ? raw.end.trim() : null;
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
    : [];

  if (!endRaw) {
    return {
      activeTimer: {
        serverTimesheetId: Number.isSafeInteger(serverId) && serverId > 0 ? serverId : undefined,
        startedAtIso: beginRaw,
        customerId,
        projectId,
        activityId,
        description: typeof raw.description === 'string' ? raw.description : '',
        tags,
        billable: raw.billable !== false,
      },
    };
  }

  const beginDate = new Date(beginRaw);
  const endDate = new Date(endRaw);
  const dateStr = /^\d{4}-\d{2}-\d{2}/.test(beginRaw)
    ? beginRaw.slice(0, 10)
    : beginDate.toISOString().slice(0, 10);
  const startTime = Number.isFinite(beginDate.getTime())
    ? formatTimeFromDate(beginDate)
    : '09:00';
  const durationSeconds =
    typeof raw.duration === 'number' && Number.isFinite(raw.duration) && raw.duration > 0
      ? Math.round(raw.duration)
      : Number.isFinite(beginDate.getTime()) && Number.isFinite(endDate.getTime())
        ? Math.max(60, Math.round((endDate.getTime() - beginDate.getTime()) / 1000))
        : 60;
  const endTime = Number.isFinite(endDate.getTime())
    ? formatTimeFromDate(endDate)
    : addSecondsToTime(startTime, durationSeconds);

  const hourlyRate =
    typeof raw.hourlyRate === 'number' && Number.isFinite(raw.hourlyRate)
      ? raw.hourlyRate
      : typeof raw.rate === 'number' && durationSeconds > 0
        ? Math.round((raw.rate / (durationSeconds / 3600)) * 100) / 100
        : null;

  return {
    entry: {
      id: String(serverId),
      serverId: Number.isSafeInteger(serverId) && serverId > 0 ? serverId : undefined,
      sourceOrigin: serverOrigin,
      verifiedFromServer: Number.isSafeInteger(serverId) && serverId > 0,
      customerId,
      projectId,
      activityId,
      date: dateStr,
      startTime,
      endTime,
      durationSeconds,
      description: typeof raw.description === 'string' ? raw.description : '',
      tags,
      billable: raw.billable !== false,
      exported: raw.exported === true,
      hourlyRateOverride: hourlyRate,
      createdAt: beginRaw,
    },
  };
}

export interface SyncedKimaiWorkspace {
  readonly customers: readonly Customer[];
  readonly projects: readonly Project[];
  readonly activities: readonly Activity[];
  readonly timesheets: readonly TimesheetEntry[];
  readonly activeTimer: ActiveTimer | null;
}

export async function syncKimaiWorkspace(
  proxyBaseUrl: string,
  serverOrigin: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<SyncedKimaiWorkspace> {
  const [rawCustomers, rawProjects, rawActivities, rawTimesheets, rawActive] = await Promise.all([
    fetchImpl(`${proxyBaseUrl}/api/customers?visible=1`, {
      headers: { accept: 'application/json' },
    }).then((r) => parseJsonResponse<Record<string, unknown>[]>(r)),
    fetchImpl(`${proxyBaseUrl}/api/projects?visible=1`, {
      headers: { accept: 'application/json' },
    }).then((r) => parseJsonResponse<Record<string, unknown>[]>(r)),
    fetchImpl(`${proxyBaseUrl}/api/activities?visible=1`, {
      headers: { accept: 'application/json' },
    }).then((r) => parseJsonResponse<Record<string, unknown>[]>(r)),
    fetchImpl(`${proxyBaseUrl}/api/timesheets?size=100&full=true&orderBy=begin&order=DESC`, {
      headers: { accept: 'application/json' },
    }).then((r) => parseJsonResponse<Record<string, unknown>[]>(r)),
    fetchImpl(`${proxyBaseUrl}/api/timesheets/active`, {
      headers: { accept: 'application/json' },
    })
      .then((r) => parseJsonResponse<Record<string, unknown>[]>(r))
      .catch(() => [] as Record<string, unknown>[]),
  ]);

  const customers = (Array.isArray(rawCustomers) ? rawCustomers : []).map((c, idx) =>
    mapKimaiCustomer(c, idx),
  );
  const projects = (Array.isArray(rawProjects) ? rawProjects : []).map((p, idx) =>
    mapKimaiProject(p, idx),
  );
  const activities = (Array.isArray(rawActivities) ? rawActivities : []).map((a, idx) =>
    mapKimaiActivity(a, idx),
  );
  const projectMap = new Map(projects.map((p) => [p.id, p]));

  const timesheets: TimesheetEntry[] = [];
  let activeTimer: ActiveTimer | null = null;

  for (const item of Array.isArray(rawActive) ? rawActive : []) {
    const mapped = mapKimaiTimesheet(item, serverOrigin, projectMap);
    if (mapped.activeTimer && !activeTimer) {
      activeTimer = mapped.activeTimer;
    }
  }

  for (const item of Array.isArray(rawTimesheets) ? rawTimesheets : []) {
    const mapped = mapKimaiTimesheet(item, serverOrigin, projectMap);
    if (mapped.activeTimer && !activeTimer) {
      activeTimer = mapped.activeTimer;
    } else if (mapped.entry) {
      timesheets.push(mapped.entry);
    }
  }

  return { customers, projects, activities, timesheets, activeTimer };
}

export async function startKimaiActiveTimer(
  proxyBaseUrl: string,
  serverOrigin: string,
  input: {
    readonly projectId: string;
    readonly activityId: string;
    readonly description: string;
    readonly billable: boolean;
    readonly tags?: readonly string[];
  },
  projectsById: ReadonlyMap<string, Project>,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<ActiveTimer> {
  const projectNum = Number.parseInt(input.projectId, 10);
  const activityNum = Number.parseInt(input.activityId, 10);
  const tags = await ensureKimaiTags(proxyBaseUrl, input.tags, fetchImpl);
  const res = await fetchImpl(`${proxyBaseUrl}/api/timesheets`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      project: projectNum,
      activity: activityNum,
      description: input.description.trim() || null,
      tags: tags.join(','),
      billable: input.billable,
    }),
  });
  const created = await parseJsonResponse<Record<string, unknown>>(res);
  const mapped = mapKimaiTimesheet(created, serverOrigin, projectsById);
  if (!mapped.activeTimer) {
    throw new KimaiApiError('Kimai server did not return an active timer record.', 502);
  }
  return mapped.activeTimer;
}

export async function stopKimaiActiveTimer(
  proxyBaseUrl: string,
  serverOrigin: string,
  serverTimesheetId: number,
  projectsById: ReadonlyMap<string, Project>,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<TimesheetEntry> {
  const res = await fetchImpl(`${proxyBaseUrl}/api/timesheets/${serverTimesheetId}/stop`, {
    method: 'PATCH',
    headers: { accept: 'application/json' },
  });
  const stopped = await parseJsonResponse<Record<string, unknown>>(res);
  const mapped = mapKimaiTimesheet(stopped, serverOrigin, projectsById);
  if (!mapped.entry) {
    throw new KimaiApiError('Kimai server did not return a stopped timesheet record.', 502);
  }
  return mapped.entry;
}

export async function createKimaiTimesheet(
  proxyBaseUrl: string,
  serverOrigin: string,
  entry: Omit<TimesheetEntry, 'id' | 'createdAt'>,
  projectsById: ReadonlyMap<string, Project>,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<TimesheetEntry> {
  const beginIso = `${entry.date}T${entry.startTime}:00`;
  const endIso = `${entry.date}T${entry.endTime}:00`;
  const tags = await ensureKimaiTags(proxyBaseUrl, entry.tags, fetchImpl);
  const res = await fetchImpl(`${proxyBaseUrl}/api/timesheets`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      begin: beginIso,
      end: endIso,
      project: Number.parseInt(entry.projectId, 10),
      activity: Number.parseInt(entry.activityId, 10),
      description: entry.description,
      tags: tags.join(','),
      billable: entry.billable,
      exported: entry.exported,
      ...(entry.hourlyRateOverride !== null ? { hourlyRate: entry.hourlyRateOverride } : {}),
    }),
  });
  const created = await parseJsonResponse<Record<string, unknown>>(res);
  const mapped = mapKimaiTimesheet(created, serverOrigin, projectsById);
  if (!mapped.entry) {
    throw new KimaiApiError('Kimai server did not return a completed timesheet.', 502);
  }
  return mapped.entry;
}

export async function updateKimaiTimesheet(
  proxyBaseUrl: string,
  serverOrigin: string,
  serverId: number,
  entry: Partial<Omit<TimesheetEntry, 'id' | 'createdAt'>>,
  projectsById: ReadonlyMap<string, Project>,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<TimesheetEntry> {
  const payload: Record<string, unknown> = {};
  if (entry.date && entry.startTime) payload.begin = `${entry.date}T${entry.startTime}:00`;
  if (entry.date && entry.endTime) payload.end = `${entry.date}T${entry.endTime}:00`;
  if (entry.projectId) payload.project = Number.parseInt(entry.projectId, 10);
  if (entry.activityId) payload.activity = Number.parseInt(entry.activityId, 10);
  if (entry.description !== undefined) payload.description = entry.description;
  if (entry.tags !== undefined) {
    const tags = await ensureKimaiTags(proxyBaseUrl, entry.tags, fetchImpl);
    payload.tags = tags.join(',');
  }
  if (entry.billable !== undefined) payload.billable = entry.billable;
  if (entry.exported !== undefined) payload.exported = entry.exported;
  if (entry.hourlyRateOverride !== undefined && entry.hourlyRateOverride !== null) {
    payload.hourlyRate = entry.hourlyRateOverride;
  }

  const res = await fetchImpl(`${proxyBaseUrl}/api/timesheets/${serverId}`, {
    method: 'PATCH',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const updated = await parseJsonResponse<Record<string, unknown>>(res);
  const mapped = mapKimaiTimesheet(updated, serverOrigin, projectsById);
  if (!mapped.entry) {
    throw new KimaiApiError('Kimai server returned invalid timesheet on update.', 502);
  }
  return mapped.entry;
}

export async function deleteKimaiTimesheetConfirmed(
  proxyBaseUrl: string,
  serverId: number,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<void> {
  const res = await fetchImpl(`${proxyBaseUrl}/api/timesheets/${serverId}`, {
    method: 'DELETE',
    headers: {
      accept: 'application/json',
      [KIMAI_CONFIRM_ACTION_HEADER]: 'confirm-delete',
    },
  });
  if (!res.ok) {
    await parseJsonResponse(res);
  }
}

export async function createKimaiCustomer(
  proxyBaseUrl: string,
  data: Omit<Customer, 'id'>,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<Customer> {
  const color = await resolveKimaiColorForWrite(proxyBaseUrl, data.color, fetchImpl);
  const res = await fetchImpl(`${proxyBaseUrl}/api/customers`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      name: data.name,
      company: data.company,
      email: data.contactEmail,
      currency: data.currency,
      country: 'US',
      timezone: 'UTC',
      ...(color ? { color } : {}),
      visible: data.visible,
      comment: data.comment,
    }),
  });
  return mapKimaiCustomer(await parseJsonResponse<Record<string, unknown>>(res));
}

export async function createKimaiProject(
  proxyBaseUrl: string,
  data: Omit<Project, 'id'>,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<Project> {
  const color = await resolveKimaiColorForWrite(proxyBaseUrl, data.color, fetchImpl);
  const res = await fetchImpl(`${proxyBaseUrl}/api/projects`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      name: data.name,
      customer: Number.parseInt(data.customerId, 10),
      orderNumber: data.orderNumber || null,
      timeBudget: formatKimaiDurationHours(data.timeBudgetHours),
      budget: data.moneyBudget ?? 0,
      ...(color ? { color } : {}),
      visible: data.visible,
      comment: data.comment,
    }),
  });
  return mapKimaiProject(await parseJsonResponse<Record<string, unknown>>(res));
}

export async function createKimaiActivity(
  proxyBaseUrl: string,
  data: Omit<Activity, 'id'>,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<Activity> {
  const color = await resolveKimaiColorForWrite(proxyBaseUrl, data.color, fetchImpl);
  const res = await fetchImpl(`${proxyBaseUrl}/api/activities`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      name: data.name,
      project: data.projectId ? Number.parseInt(data.projectId, 10) : null,
      billable: data.billableDefault,
      ...(color ? { color } : {}),
      visible: data.visible,
      comment: data.comment,
    }),
  });
  return mapKimaiActivity(await parseJsonResponse<Record<string, unknown>>(res));
}
