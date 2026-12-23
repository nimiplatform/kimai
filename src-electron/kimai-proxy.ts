import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const KIMAI_PROXY_PREFIX = '/_kimai_proxy';
export const INTERNAL_KIMAI_COMPANION_ORIGIN = 'https://kimai.invalid';
export const KIMAI_CONFIRM_ACTION_HEADER = 'x-kimai-confirm-action';

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

const BLOCKED_METADATA_HOSTS = new Set([
  '0.0.0.0',
  '100.100.100.200',
  '169.254.169.254',
  '169.254.170.2',
  '::',
  '[::]',
  '[::ffff:169.254.169.254]',
  '[::ffff:a9fe:a9fe]',
  '[::ffff:a9fe:aa02]',
  '[fd00:ec2::254]',
  'fd00:ec2::254',
  'instance-data',
  'kimai.invalid',
  'metadata',
  'metadata.google.internal',
]);

const ALLOWED_METHODS = new Set(['DELETE', 'GET', 'HEAD', 'PATCH', 'POST', 'PUT']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECT_HOPS = 3;

export const CREDENTIAL_REQUEST_HEADERS = [
  'authorization',
  'cookie',
  'x-auth-token',
  'x-auth-user',
] as const;

const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'accept-language',
  'cache-control',
  'content-type',
  'if-modified-since',
  'if-none-match',
] as const;

const STRIPPED_RESPONSE_HEADERS = new Set([
  'clear-site-data',
  'connection',
  'content-security-policy',
  'content-security-policy-report-only',
  'keep-alive',
  'location',
  'proxy-authenticate',
  'proxy-authorization',
  'set-cookie',
  'set-cookie2',
  'strict-transport-security',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'x-frame-options',
]);

export type KimaiAuthMode = 'bearer' | 'legacy-headers';

export type KimaiReconnectReason =
  | 'legacy-plaintext-purged'
  | 'encryption-unavailable'
  | 'session-only-reconnect';

export interface KimaiReconnectHint {
  readonly serverUrl: string;
  readonly username: string;
  readonly authMode: KimaiAuthMode;
  readonly reason: KimaiReconnectReason;
}

export interface KimaiSecretCipher {
  readonly isAvailable: () => boolean;
  readonly encrypt: (plaintext: string) => string;
  readonly decrypt: (ciphertext: string) => string;
}

export interface KimaiConnectionProfile {
  readonly serverUrl: string;
  readonly serverOrigin: string;
  readonly serverLabel: string;
  readonly serverVersion: string | null;
  readonly username: string;
  readonly userDisplayName: string;
  readonly userId: number | null;
  readonly authMode: KimaiAuthMode;
  readonly apiToken: string;
  readonly connectedAt: string;
  readonly sessionOnly: boolean;
}

export interface KimaiPublicConnectionProfile {
  readonly serverUrl: string;
  readonly serverOrigin: string;
  readonly serverLabel: string;
  readonly serverVersion: string | null;
  readonly username: string;
  readonly userDisplayName: string;
  readonly userId: number | null;
  readonly authMode: KimaiAuthMode;
  readonly connectedAt: string;
  readonly sessionOnly: boolean;
}

export interface VerifiedKimaiConnection {
  readonly serverUrl: string;
  readonly serverOrigin: string;
  readonly serverLabel: string;
  readonly serverVersion: string | null;
  readonly username: string;
  readonly userDisplayName: string;
  readonly userId: number | null;
  readonly authMode: KimaiAuthMode;
  readonly healthy: true;
}

export interface KimaiProxyHandlerOptions {
  readonly allowlist: KimaiServerOriginAllowlist;
  readonly fetchImpl?: typeof fetch;
  readonly getActiveAuthHeaders?: (targetOrigin: string) => Record<string, string> | null;
  readonly getActiveServerBasePath?: (targetOrigin: string) => string | null;
  readonly rendererOrigin: string;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

export interface ParsedKimaiProxyTarget {
  readonly targetOrigin: string;
  readonly targetUrl: URL;
  readonly canonicalPathSegments: readonly string[];
  readonly canonicalPathname: string;
}

export class KimaiProxyValidationError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'KimaiProxyValidationError';
    this.statusCode = statusCode;
  }
}

export function validateKimaiAuthMode(rawMode: unknown): KimaiAuthMode {
  if (rawMode === undefined || rawMode === null || rawMode === '' || rawMode === 'bearer') {
    return 'bearer';
  }
  if (rawMode === 'legacy-headers') {
    return 'legacy-headers';
  }
  throw new KimaiProxyValidationError('Kimai authMode must be "bearer" or "legacy-headers".');
}

export function validateKimaiApiToken(rawToken: string): string {
  if (typeof rawToken !== 'string') {
    throw new KimaiProxyValidationError('Kimai API token must be a string.');
  }
  const trimmed = rawToken.trim();
  if (!trimmed || trimmed.length > 1024 || hasControlChars(trimmed)) {
    throw new KimaiProxyValidationError(
      'Kimai API token is empty or contains invalid characters.',
    );
  }
  return trimmed;
}

export function validateKimaiUsername(rawUsername: string, required: boolean): string {
  if (typeof rawUsername !== 'string') {
    if (required) throw new KimaiProxyValidationError('Kimai username is required for X-AUTH-USER.');
    return '';
  }
  const trimmed = rawUsername.trim();
  if (required && !trimmed) {
    throw new KimaiProxyValidationError('Kimai username is required for legacy header auth.');
  }
  if (trimmed.length > 200 || hasControlChars(trimmed)) {
    throw new KimaiProxyValidationError('Kimai username contains invalid characters.');
  }
  return trimmed;
}

export function buildKimaiAuthHeaders(
  apiToken: string,
  authMode: KimaiAuthMode = 'bearer',
  username = '',
): Record<string, string> {
  const cleanToken = validateKimaiApiToken(apiToken);
  if (authMode === 'legacy-headers') {
    const cleanUser = validateKimaiUsername(username, true);
    return {
      'x-auth-user': cleanUser,
      'x-auth-token': cleanToken,
    };
  }
  return {
    authorization: `Bearer ${cleanToken}`,
  };
}

export function validateKimaiServerOrigin(rawUrl: string): string {
  if (typeof rawUrl !== 'string') {
    throw new KimaiProxyValidationError('Kimai server URL must be a string.');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || hasControlChars(trimmed)) {
    throw new KimaiProxyValidationError(
      'Kimai server URL is empty or contains invalid characters.',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new KimaiProxyValidationError(
      'Kimai server URL must be a valid absolute HTTP(S) URL.',
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new KimaiProxyValidationError('Only http:// and https:// Kimai URLs are allowed.');
  }
  if (parsed.username || parsed.password) {
    throw new KimaiProxyValidationError('Kimai server URL must not embed credentials.');
  }
  if (isBlockedHostname(parsed.hostname)) {
    throw new KimaiProxyValidationError(
      `Kimai server host "${parsed.hostname}" is blocked by security policy.`,
      403,
    );
  }
  if (isKimaiProxyPathname(parsed.pathname)) {
    throw new KimaiProxyValidationError('Kimai server URL cannot target the local proxy path.');
  }
  return parsed.origin;
}

export function parseCanonicalPathSegments(rawPathname: string): readonly string[] {
  if (typeof rawPathname !== 'string' || hasControlChars(rawPathname)) {
    throw new KimaiProxyValidationError('Proxy target path contains control characters.', 400);
  }
  if (rawPathname.includes('\\')) {
    throw new KimaiProxyValidationError('Proxy target path contains forbidden characters.', 400);
  }
  const trimmedStart = rawPathname.startsWith('/') ? rawPathname.slice(1) : rawPathname;
  if (trimmedStart === '') return [];

  const rawSegments = trimmedStart.split('/');
  const canonical: string[] = [];
  for (let i = 0; i < rawSegments.length; i += 1) {
    const rawSegment = rawSegments[i] ?? '';
    if (rawSegment === '') {
      if (i === rawSegments.length - 1) continue;
      throw new KimaiProxyValidationError('Proxy target path contains empty segments.', 400);
    }
    if (/%2f|%5c/iu.test(rawSegment)) {
      throw new KimaiProxyValidationError('Proxy target path contains encoded separators.', 400);
    }
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSegment);
    } catch {
      throw new KimaiProxyValidationError('Proxy target path has invalid percent-encoding.', 400);
    }
    if (
      decoded.includes('\0')
      || hasControlChars(decoded)
      || decoded.includes('/')
      || decoded.includes('\\')
      || decoded === '.'
      || decoded === '..'
    ) {
      throw new KimaiProxyValidationError('Proxy target path contains forbidden traversal.', 400);
    }
    canonical.push(decoded);
  }
  return canonical;
}

function buildCanonicalPathname(segments: readonly string[]): string {
  if (segments.length === 0) return '/';
  return `/${segments.map((s) => encodeURIComponent(s)).join('/')}`;
}

export function normalizeKimaiServerUrl(rawUrl: string): string {
  const origin = validateKimaiServerOrigin(rawUrl);
  const parsed = new URL(rawUrl.trim());
  if (parsed.search || parsed.hash) {
    throw new KimaiProxyValidationError(
      'Kimai server URL must not contain query parameters or hash fragments.',
    );
  }
  const segments = parseCanonicalPathSegments(parsed.pathname);
  const trimmed =
    segments.length > 0 && segments[segments.length - 1]?.toLowerCase() === 'api'
      ? segments.slice(0, -1)
      : segments;
  const subpath = trimmed.length > 0 ? buildCanonicalPathname(trimmed) : '';
  return `${origin}${subpath}`;
}

export function toPublicConnectionProfile(
  profile: KimaiConnectionProfile,
): KimaiPublicConnectionProfile {
  return {
    serverUrl: profile.serverUrl,
    serverOrigin: profile.serverOrigin,
    serverLabel: profile.serverLabel,
    serverVersion: profile.serverVersion,
    username: profile.username,
    userDisplayName: profile.userDisplayName,
    userId: profile.userId,
    authMode: profile.authMode,
    connectedAt: profile.connectedAt,
    sessionOnly: profile.sessionOnly,
  };
}

export class KimaiServerOriginAllowlist {
  private readonly origins = new Set<string>();
  private readonly storageFilePath: null | string;

  constructor(storageFilePath: null | string = null, initialUrls: readonly string[] = []) {
    this.storageFilePath = storageFilePath;
    for (const rawUrl of initialUrls) {
      try {
        this.origins.add(validateKimaiServerOrigin(rawUrl));
      } catch {
        // Ignore invalid entries.
      }
    }
  }

  isAllowed(origin: string): boolean {
    try {
      return this.origins.has(validateKimaiServerOrigin(origin));
    } catch {
      return false;
    }
  }

  list(): readonly string[] {
    return [...this.origins].sort();
  }

  async load(): Promise<void> {
    if (!this.storageFilePath) return;
    try {
      const raw = await readFile(this.storageFilePath, 'utf8');
      const parsed = JSON.parse(raw) as { origins?: unknown };
      if (!Array.isArray(parsed?.origins)) return;
      this.origins.clear();
      for (const item of parsed.origins) {
        if (typeof item !== 'string') continue;
        try {
          this.origins.add(validateKimaiServerOrigin(item));
        } catch {
          // Skip invalid origins.
        }
      }
    } catch {
      // Fresh install.
    }
  }

  async syncOrigins(rawUrls: readonly string[]): Promise<readonly string[]> {
    const next = new Set<string>();
    for (const item of rawUrls) {
      if (typeof item !== 'string' || !item.trim()) continue;
      next.add(validateKimaiServerOrigin(item));
    }
    this.origins.clear();
    for (const o of next) this.origins.add(o);
    await this.persist();
    return this.list();
  }

  async clear(): Promise<void> {
    this.origins.clear();
    await this.persist();
  }

  private async persist(): Promise<void> {
    if (!this.storageFilePath) return;
    await mkdir(path.dirname(this.storageFilePath), { mode: 0o700, recursive: true });
    await writeFile(
      this.storageFilePath,
      `${JSON.stringify({ origins: this.list() }, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 },
    );
  }
}

interface StoredKimaiConnectionPayload {
  readonly serverUrl?: unknown;
  readonly serverLabel?: unknown;
  readonly serverVersion?: unknown;
  readonly username?: unknown;
  readonly userDisplayName?: unknown;
  readonly userId?: unknown;
  readonly authMode?: unknown;
  readonly apiToken?: unknown;
  readonly apiTokenEncrypted?: unknown;
  readonly connectedAt?: unknown;
}

export class KimaiConnectionStore {
  private profile: KimaiConnectionProfile | null = null;
  private reconnectHint: KimaiReconnectHint | null = null;

  constructor(
    private readonly storageFilePath: string | null,
    private readonly allowlist: KimaiServerOriginAllowlist,
    private readonly cipher?: KimaiSecretCipher,
  ) {}

  get(): KimaiConnectionProfile | null {
    return this.profile;
  }

  getPublicProfile(): KimaiPublicConnectionProfile | null {
    return this.profile ? toPublicConnectionProfile(this.profile) : null;
  }

  getReconnectHint(): KimaiReconnectHint | null {
    return this.reconnectHint;
  }

  getBasePathnameForOrigin(origin: string): string | null {
    if (!this.profile) return null;
    try {
      if (validateKimaiServerOrigin(origin) !== this.profile.serverOrigin) return null;
      return new URL(this.profile.serverUrl).pathname;
    } catch {
      return null;
    }
  }

  getAuthHeadersForOrigin(origin: string): Record<string, string> | null {
    if (!this.profile) return null;
    try {
      if (validateKimaiServerOrigin(origin) !== this.profile.serverOrigin) return null;
      return buildKimaiAuthHeaders(
        this.profile.apiToken,
        this.profile.authMode,
        this.profile.username,
      );
    } catch {
      return null;
    }
  }

  private async writeDiskPayload(payload: Record<string, unknown>): Promise<void> {
    if (!this.storageFilePath) return;
    await mkdir(path.dirname(this.storageFilePath), { mode: 0o700, recursive: true });
    await writeFile(
      this.storageFilePath,
      `${JSON.stringify(payload, null, 2)}\n`,
      { encoding: 'utf8', mode: 0o600 },
    );
  }

  async load(): Promise<KimaiConnectionProfile | null> {
    if (!this.storageFilePath) {
      await this.allowlist.syncOrigins(this.profile ? [this.profile.serverOrigin] : []);
      return this.profile;
    }

    let raw: string;
    try {
      raw = await readFile(this.storageFilePath, 'utf8');
    } catch {
      this.profile = null;
      this.reconnectHint = null;
      await this.allowlist.syncOrigins([]);
      return null;
    }

    try {
      const parsed = JSON.parse(raw) as StoredKimaiConnectionPayload;
      const serverUrl = normalizeKimaiServerUrl(
        typeof parsed?.serverUrl === 'string' ? parsed.serverUrl : '',
      );
      const serverOrigin = new URL(serverUrl).origin;
      const authMode = validateKimaiAuthMode(parsed?.authMode);
      const username = validateKimaiUsername(
        typeof parsed?.username === 'string' ? parsed.username : '',
        authMode === 'legacy-headers',
      );
      const userDisplayName =
        typeof parsed?.userDisplayName === 'string' && parsed.userDisplayName.trim()
          ? parsed.userDisplayName.trim().slice(0, 120)
          : username || 'Kimai User';
      const userId =
        typeof parsed?.userId === 'number' && Number.isSafeInteger(parsed.userId)
          ? parsed.userId
          : null;
      const serverLabel =
        typeof parsed?.serverLabel === 'string' && parsed.serverLabel.trim()
          ? parsed.serverLabel.trim().slice(0, 160)
          : new URL(serverOrigin).host;
      const serverVersion =
        typeof parsed?.serverVersion === 'string' && parsed.serverVersion.trim()
          ? parsed.serverVersion.trim().slice(0, 80)
          : null;
      const connectedAt =
        typeof parsed?.connectedAt === 'string' && parsed.connectedAt.trim()
          ? parsed.connectedAt.trim()
          : new Date().toISOString();

      const hasLegacyPlaintext =
        typeof parsed?.apiToken === 'string' && parsed.apiToken.trim().length > 0;
      const hasEncryptedField =
        typeof parsed?.apiTokenEncrypted === 'string'
        && parsed.apiTokenEncrypted.trim().length > 0;

      let apiToken: string | null = null;
      if (hasEncryptedField && this.cipher?.isAvailable()) {
        try {
          apiToken = validateKimaiApiToken(this.cipher.decrypt(parsed.apiTokenEncrypted as string));
        } catch {
          apiToken = null;
        }
      }

      if (apiToken) {
        if (hasLegacyPlaintext || 'apiToken' in parsed) {
          await this.writeDiskPayload({
            serverUrl,
            serverLabel,
            serverVersion,
            username,
            userDisplayName,
            userId,
            authMode,
            apiTokenEncrypted: (parsed.apiTokenEncrypted as string).trim(),
            connectedAt,
          });
        }
        this.profile = {
          serverUrl,
          serverOrigin,
          serverLabel,
          serverVersion,
          username,
          userDisplayName,
          userId,
          authMode,
          apiToken,
          connectedAt,
          sessionOnly: false,
        };
        this.reconnectHint = null;
        await this.allowlist.syncOrigins([serverOrigin]);
        return this.profile;
      }

      this.profile = null;
      if (hasLegacyPlaintext || 'apiToken' in parsed) {
        await this.writeDiskPayload({
          serverUrl,
          serverLabel,
          serverVersion,
          username,
          userDisplayName,
          userId,
          authMode,
          connectedAt,
        });
        this.reconnectHint = { serverUrl, username, authMode, reason: 'legacy-plaintext-purged' };
      } else if (hasEncryptedField) {
        this.reconnectHint = { serverUrl, username, authMode, reason: 'encryption-unavailable' };
      } else {
        this.reconnectHint = { serverUrl, username, authMode, reason: 'session-only-reconnect' };
      }
      await this.allowlist.syncOrigins([]);
      return null;
    } catch {
      if (raw.includes('apiToken')) {
        await rm(this.storageFilePath, { force: true }).catch(() => undefined);
      }
      this.profile = null;
      this.reconnectHint = null;
      await this.allowlist.syncOrigins([]);
      return null;
    }
  }

  async save(input: {
    readonly serverUrl: string;
    readonly serverLabel?: string | null;
    readonly serverVersion?: string | null;
    readonly username?: string;
    readonly userDisplayName?: string | null;
    readonly userId?: number | null;
    readonly authMode?: KimaiAuthMode;
    readonly apiToken: string;
    readonly connectedAt?: string;
  }): Promise<KimaiConnectionProfile> {
    const serverUrl = normalizeKimaiServerUrl(input.serverUrl);
    const serverOrigin = new URL(serverUrl).origin;
    const authMode = validateKimaiAuthMode(input.authMode);
    const username = validateKimaiUsername(input.username ?? '', authMode === 'legacy-headers');
    const apiToken = validateKimaiApiToken(input.apiToken);

    let encryptedToken: string | null = null;
    if (this.cipher?.isAvailable()) {
      try {
        const candidate = this.cipher.encrypt(apiToken);
        if (typeof candidate === 'string' && candidate.trim()) {
          encryptedToken = candidate.trim();
        }
      } catch {
        encryptedToken = null;
      }
    }
    const sessionOnly = encryptedToken === null;

    const next: KimaiConnectionProfile = {
      serverUrl,
      serverOrigin,
      serverLabel:
        typeof input.serverLabel === 'string' && input.serverLabel.trim()
          ? input.serverLabel.trim().slice(0, 160)
          : new URL(serverOrigin).host,
      serverVersion:
        typeof input.serverVersion === 'string' && input.serverVersion.trim()
          ? input.serverVersion.trim().slice(0, 80)
          : null,
      username,
      userDisplayName:
        typeof input.userDisplayName === 'string' && input.userDisplayName.trim()
          ? input.userDisplayName.trim().slice(0, 120)
          : username || 'Kimai User',
      userId:
        typeof input.userId === 'number' && Number.isSafeInteger(input.userId)
          ? input.userId
          : null,
      authMode,
      apiToken,
      connectedAt: input.connectedAt ?? new Date().toISOString(),
      sessionOnly,
    };

    this.profile = next;
    this.reconnectHint = null;
    await this.allowlist.syncOrigins([serverOrigin]);

    if (this.storageFilePath) {
      await this.writeDiskPayload({
        serverUrl: next.serverUrl,
        serverLabel: next.serverLabel,
        serverVersion: next.serverVersion,
        username: next.username,
        userDisplayName: next.userDisplayName,
        userId: next.userId,
        authMode: next.authMode,
        ...(encryptedToken ? { apiTokenEncrypted: encryptedToken } : {}),
        connectedAt: next.connectedAt,
      });
    }

    return next;
  }

  async clear(): Promise<void> {
    this.profile = null;
    this.reconnectHint = null;
    await this.allowlist.clear();
    if (this.storageFilePath) {
      await rm(this.storageFilePath, { force: true });
    }
  }
}

export function encodeKimaiProxyBaseUrl(rawServerUrl: string, proxyOrigin: string): string {
  const trimmed = rawServerUrl.trim();
  const normalizedProxyOrigin = new URL(proxyOrigin).origin;
  const existingPrefix = `${normalizedProxyOrigin}${KIMAI_PROXY_PREFIX}/`;
  if (trimmed.startsWith(existingPrefix)) return trimmed.replace(/\/+$/u, '');

  const normalized = normalizeKimaiServerUrl(trimmed);
  const parsed = new URL(normalized);
  const scheme = parsed.protocol === 'https:' ? 'https' : 'http';
  const hostSegment = parsed.hostname.includes(':')
    ? encodeURIComponent(parsed.host)
    : parsed.host;
  const cleanSubpath = parsed.pathname.replace(/\/+$/u, '');
  const subpath = cleanSubpath === '/' ? '' : cleanSubpath;
  return `${normalizedProxyOrigin}${KIMAI_PROXY_PREFIX}/${scheme}/${hostSegment}${subpath}`;
}

export function isKimaiProxyPathname(pathname: string): boolean {
  return pathname === KIMAI_PROXY_PREFIX || pathname.startsWith(`${KIMAI_PROXY_PREFIX}/`);
}

export function parseKimaiProxyRequestUrl(requestUrl: URL): ParsedKimaiProxyTarget {
  if (hasControlChars(requestUrl.href)) {
    throw new KimaiProxyValidationError('Proxy request URL contains control characters.');
  }
  const prefixWithSlash = `${KIMAI_PROXY_PREFIX}/`;
  if (!requestUrl.pathname.startsWith(prefixWithSlash)) {
    throw new KimaiProxyValidationError('Invalid Kimai proxy path prefix.');
  }
  const remainder = requestUrl.pathname.slice(prefixWithSlash.length);
  const segments = remainder.split('/');
  const schemeSegment = segments[0] ?? '';
  const rawHostSegment = segments[1] ?? '';

  if (schemeSegment !== 'http' && schemeSegment !== 'https') {
    throw new KimaiProxyValidationError('Proxy scheme must be http or https.');
  }
  if (!rawHostSegment) {
    throw new KimaiProxyValidationError('Proxy target host is missing.');
  }
  let decodedHost: string;
  try {
    decodedHost = decodeURIComponent(rawHostSegment);
  } catch {
    throw new KimaiProxyValidationError('Proxy target host has invalid encoding.');
  }
  if (!decodedHost || hasControlChars(decodedHost) || /[\\/?#@\s]/u.test(decodedHost)) {
    throw new KimaiProxyValidationError('Proxy target host contains forbidden characters.');
  }

  let candidateBase: URL;
  try {
    candidateBase = new URL(`${schemeSegment}://${decodedHost}`);
  } catch {
    throw new KimaiProxyValidationError('Proxy target host is not a valid origin.');
  }
  if (
    candidateBase.host.toLowerCase() !== decodedHost.toLowerCase()
    || candidateBase.pathname !== '/'
  ) {
    throw new KimaiProxyValidationError('Proxy target host failed canonical verification.');
  }

  const targetOrigin = validateKimaiServerOrigin(candidateBase.origin);
  const restSegments = segments.slice(2);
  const rawRestPath = restSegments.length > 0 ? `/${restSegments.join('/')}` : '/';
  const canonicalPathSegments = parseCanonicalPathSegments(rawRestPath);
  const canonicalPathname = buildCanonicalPathname(canonicalPathSegments);

  const targetUrl = new URL(targetOrigin);
  targetUrl.pathname = canonicalPathname;
  targetUrl.search = requestUrl.search;
  if (targetUrl.origin !== targetOrigin) {
    throw new KimaiProxyValidationError('Resolved target URL escaped target origin.');
  }
  return { targetOrigin, targetUrl, canonicalPathSegments, canonicalPathname };
}

/**
 * Fail-closed Kimai 2 REST API policy:
 * - Only `/api/*` under configured server base path is allowed.
 * - `GET` / `HEAD` reads are allowed on `/api/*`.
 * - `POST` / `PATCH` writes are allowed on `/api/timesheets`, `/api/timesheets/{id}`,
 *   `/api/timesheets/{id}/stop`, `/api/timesheets/{id}/export`, `/api/timesheets/{id}/restart`,
 *   `/api/customers`, `/api/projects`, `/api/activities`.
 * - `DELETE` is restricted to `/api/timesheets/{id}` and requires explicit
 *   `x-kimai-confirm-action: confirm-delete`.
 * - Mutations to `/api/users`, `/api/teams`, `/api/config`, `/api/plugins` are ALWAYS blocked (403).
 */
export function enforceKimaiSafetyPolicy(
  method: string,
  pathname: string,
  configuredBasePathname = '/',
  confirmActionHeader: string | null = null,
): Response | null {
  const normalizedMethod = method.toUpperCase();
  const confirmAction = confirmActionHeader?.trim().toLowerCase() ?? '';

  let segments: readonly string[];
  let baseSegments: readonly string[];
  try {
    segments = parseCanonicalPathSegments(pathname);
    baseSegments = parseCanonicalPathSegments(configuredBasePathname);
  } catch (error) {
    const status = error instanceof KimaiProxyValidationError ? error.statusCode : 400;
    return Response.json(
      { error: error instanceof Error ? error.message : 'Invalid Kimai path.' },
      { status },
    );
  }

  const matchesBasePath =
    segments.length >= baseSegments.length
    && baseSegments.every((seg, idx) => segments[idx] === seg);
  if (!matchesBasePath) {
    return Response.json(
      { error: 'Kimai Companion only allows requests under your configured Kimai server path.' },
      { status: 403 },
    );
  }

  const rel = segments.slice(baseSegments.length);
  if (rel.length < 2 || rel[0]?.toLowerCase() !== 'api') {
    return Response.json(
      { error: 'Kimai Companion proxy only allows official Kimai REST API (/api/*) endpoints.' },
      { status: 403 },
    );
  }

  if (normalizedMethod === 'GET' || normalizedMethod === 'HEAD') {
    return null;
  }

  const resource = rel[1]?.toLowerCase() ?? '';
  const idSegment = rel[2] ?? '';
  const subAction = rel[3]?.toLowerCase() ?? '';
  const isNumericId = /^\d+$/u.test(idSegment);

  if (normalizedMethod === 'DELETE') {
    if (resource !== 'timesheets' || rel.length !== 3 || !isNumericId) {
      return Response.json(
        { error: 'Destructive DELETE outside individual timesheets is blocked in Kimai Companion.' },
        { status: 403 },
      );
    }
    if (confirmAction !== 'confirm-delete') {
      return Response.json(
        {
          error: 'Deleting a Kimai timesheet requires explicit user confirmation.',
          code: 'KIMAI_DELETE_CONFIRMATION_REQUIRED',
        },
        { status: 403 },
      );
    }
    return null;
  }

  if (normalizedMethod === 'POST' || normalizedMethod === 'PATCH') {
    if (resource === 'timesheets') {
      if (rel.length === 2 && normalizedMethod === 'POST') return null;
      if (rel.length === 3 && isNumericId && normalizedMethod === 'PATCH') return null;
      if (
        rel.length === 4
        && isNumericId
        && (subAction === 'stop' || subAction === 'export' || subAction === 'restart')
      ) {
        return null;
      }
    }
    if (resource === 'customers' || resource === 'projects' || resource === 'activities') {
      if (rel.length === 2 && normalizedMethod === 'POST') return null;
      if (rel.length === 3 && isNumericId && normalizedMethod === 'PATCH') return null;
    }
    if (resource === 'tags' && rel.length === 2 && normalizedMethod === 'POST') {
      return null;
    }
  }

  return Response.json(
    {
      error:
        'Kimai Companion blocks administrative mutations outside timesheets, customers, projects, and activities.',
    },
    { status: 403 },
  );
}

export async function handleKimaiProxyRequest(
  request: Request,
  options: KimaiProxyHandlerOptions,
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const secFetchSite = request.headers.get('sec-fetch-site');
  const requestOrigin = request.headers.get('origin');

  if (
    secFetchSite === 'cross-site'
    || (requestOrigin !== null && requestOrigin !== options.rendererOrigin)
  ) {
    return Response.json(
      { error: 'Cross-origin access to Kimai companion proxy is forbidden.' },
      { status: 403 },
    );
  }

  const method = request.method.toUpperCase();
  if (method === 'OPTIONS') return new Response(null, { status: 204 });
  if (!ALLOWED_METHODS.has(method)) {
    return Response.json({ error: `Unsupported HTTP method: ${method}` }, { status: 405 });
  }

  let parsedTarget: ParsedKimaiProxyTarget;
  try {
    parsedTarget = parseKimaiProxyRequestUrl(new URL(request.url));
  } catch (error) {
    const status = error instanceof KimaiProxyValidationError ? error.statusCode : 400;
    return Response.json(
      { error: error instanceof Error ? error.message : 'Invalid Kimai proxy URL.' },
      { status },
    );
  }

  if (!options.allowlist.isAllowed(parsedTarget.targetOrigin)) {
    return Response.json(
      { error: 'Target Kimai server origin is not authorized in Kimai Companion.' },
      { status: 403 },
    );
  }

  const activeHeaders = options.getActiveAuthHeaders?.(parsedTarget.targetOrigin) ?? null;
  if (!activeHeaders) {
    return Response.json(
      { error: 'No active Kimai API credentials configured for this server.' },
      { status: 401 },
    );
  }

  const configuredBasePathname = options.getActiveServerBasePath
    ? options.getActiveServerBasePath(parsedTarget.targetOrigin)
    : '/';
  if (configuredBasePathname === null) {
    return Response.json(
      { error: 'Target Kimai server origin does not match active configuration.' },
      { status: 403 },
    );
  }

  const confirmHeader = request.headers.get(KIMAI_CONFIRM_ACTION_HEADER);
  const safetyViolation = enforceKimaiSafetyPolicy(
    method,
    parsedTarget.canonicalPathname,
    configuredBasePathname,
    confirmHeader,
  );
  if (safetyViolation) return safetyViolation;

  const forwardedHeaders = new Headers();
  for (const headerName of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(headerName);
    if (value && !hasControlChars(value)) {
      forwardedHeaders.set(headerName, value);
    }
  }
  let hasCred = false;
  for (const [key, value] of Object.entries(activeHeaders)) {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (trimmed && !hasControlChars(trimmed)) {
      forwardedHeaders.set(key, trimmed);
      if (key.toLowerCase() === 'authorization' || key.toLowerCase() === 'x-auth-token') {
        hasCred = true;
      }
    }
  }
  if (!hasCred) {
    return Response.json({ error: 'Kimai API credentials missing.' }, { status: 401 });
  }

  const hasBody = method !== 'GET' && method !== 'HEAD';
  const bufferedBody = hasBody && request.body ? await request.arrayBuffer() : undefined;

  const signals: AbortSignal[] = [request.signal];
  if (options.signal) signals.push(options.signal);
  if (options.timeoutMs && options.timeoutMs > 0) {
    signals.push(AbortSignal.timeout(options.timeoutMs));
  }
  const combinedSignal = signals.length === 1 ? signals[0] : AbortSignal.any(signals);

  let currentUrl = parsedTarget.targetUrl;
  let currentMethod = method;
  let currentBody = bufferedBody;
  let upstream: Response | undefined;

  try {
    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      upstream = await fetchImpl(currentUrl, {
        headers: forwardedHeaders,
        method: currentMethod,
        ...(currentBody !== undefined && currentMethod !== 'GET' && currentMethod !== 'HEAD'
          ? { body: currentBody }
          : {}),
        redirect: 'manual',
        signal: combinedSignal,
      });

      if (!REDIRECT_STATUSES.has(upstream.status)) break;

      const locationHeader = upstream.headers.get('location');
      void upstream.body?.cancel().catch(() => undefined);
      if (!locationHeader || hop === MAX_REDIRECT_HOPS) {
        return Response.json(
          { error: 'Upstream Kimai server returned an invalid or excessive redirect.' },
          { status: 502 },
        );
      }

      let nextUrl: URL;
      try {
        nextUrl = new URL(locationHeader, currentUrl);
        validateKimaiServerOrigin(nextUrl.origin);
        nextUrl.pathname = buildCanonicalPathname(parseCanonicalPathSegments(nextUrl.pathname));
      } catch (error) {
        const status = error instanceof KimaiProxyValidationError ? error.statusCode : 403;
        return Response.json(
          { error: 'Upstream redirect blocked by security policy.' },
          { status },
        );
      }

      if (!options.allowlist.isAllowed(nextUrl.origin)) {
        return Response.json(
          { error: 'Upstream redirect to an unconfigured origin is forbidden.' },
          { status: 403 },
        );
      }

      if (
        upstream.status === 303
        || ((upstream.status === 301 || upstream.status === 302) && currentMethod === 'POST')
      ) {
        currentMethod = 'GET';
        currentBody = undefined;
        forwardedHeaders.delete('content-type');
      }

      if (nextUrl.origin !== currentUrl.origin) {
        if (currentBody !== undefined || (currentMethod !== 'GET' && currentMethod !== 'HEAD')) {
          return Response.json(
            { error: 'Upstream cross-origin redirect with body is forbidden.' },
            { status: 403 },
          );
        }
        for (const h of CREDENTIAL_REQUEST_HEADERS) forwardedHeaders.delete(h);
      }

      const redirectViolation = enforceKimaiSafetyPolicy(
        currentMethod,
        nextUrl.pathname,
        nextUrl.origin === parsedTarget.targetOrigin ? configuredBasePathname : '/',
        confirmHeader,
      );
      if (redirectViolation) return redirectViolation;

      currentUrl = nextUrl;
    }
  } catch (error) {
    if (combinedSignal?.aborted) return new Response(null, { status: 499 });
    return Response.json(
      {
        error:
          error instanceof Error
            ? `Unable to reach Kimai server: ${error.message}`
            : 'Unable to reach Kimai server.',
      },
      { status: 502 },
    );
  }

  if (!upstream) {
    return Response.json({ error: 'No response from Kimai server.' }, { status: 502 });
  }

  const hadContentEncoding = upstream.headers.has('content-encoding');
  const responseHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (STRIPPED_RESPONSE_HEADERS.has(lower) || lower.startsWith('access-control-')) return;
    if (hadContentEncoding && (lower === 'content-encoding' || lower === 'content-length')) return;
    responseHeaders.set(key, value);
  });
  responseHeaders.set('x-content-type-options', 'nosniff');
  responseHeaders.set('content-security-policy', "sandbox; default-src 'none'");

  const statusWithoutBody =
    upstream.status === 204 || upstream.status === 205 || upstream.status === 304;
  return new Response(statusWithoutBody ? null : upstream.body, {
    headers: responseHeaders,
    status: upstream.status,
  });
}

export async function verifyKimaiServerConnection(options: {
  readonly serverUrl: string;
  readonly apiToken: string;
  readonly authMode?: KimaiAuthMode;
  readonly username?: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
}): Promise<VerifiedKimaiConnection> {
  const serverUrl = normalizeKimaiServerUrl(options.serverUrl);
  const serverOrigin = new URL(serverUrl).origin;
  const authMode = validateKimaiAuthMode(options.authMode);
  const authHeaders = buildKimaiAuthHeaders(options.apiToken, authMode, options.username ?? '');

  const allowlist = new KimaiServerOriginAllowlist(null, [serverOrigin]);
  const serverBasePathname = new URL(serverUrl).pathname;
  const proxyBase = encodeKimaiProxyBaseUrl(serverUrl, INTERNAL_KIMAI_COMPANION_ORIGIN);
  const proxyOptions: KimaiProxyHandlerOptions = {
    allowlist,
    fetchImpl: options.fetchImpl,
    getActiveAuthHeaders: (origin) => (origin === serverOrigin ? authHeaders : null),
    getActiveServerBasePath: (origin) => (origin === serverOrigin ? serverBasePathname : null),
    rendererOrigin: INTERNAL_KIMAI_COMPANION_ORIGIN,
    timeoutMs: options.timeoutMs ?? 15_000,
  };

  // 1. GET /api/version
  const versionRes = await handleKimaiProxyRequest(
    new Request(`${proxyBase}/api/version`, { headers: { accept: 'application/json' } }),
    proxyOptions,
  );
  if (!versionRes.ok) {
    const detail = await readErrorSummary(versionRes);
    throw new KimaiProxyValidationError(
      `Kimai version check failed (HTTP ${versionRes.status})${detail ? `: ${detail}` : ''}.`,
      versionRes.status,
    );
  }
  const versionData = (await safeReadJson(versionRes)) as {
    version?: unknown;
    semver?: unknown;
  } | null;

  // 2. GET /api/users/me
  const meRes = await handleKimaiProxyRequest(
    new Request(`${proxyBase}/api/users/me`, { headers: { accept: 'application/json' } }),
    proxyOptions,
  );
  if (!meRes.ok) {
    const detail = await readErrorSummary(meRes);
    throw new KimaiProxyValidationError(
      `Kimai authentication check (/api/users/me) failed (HTTP ${meRes.status})${detail ? `: ${detail}` : ''}.`,
      meRes.status,
    );
  }
  const meData = (await safeReadJson(meRes)) as {
    id?: unknown;
    username?: unknown;
    alias?: unknown;
  } | null;

  const resolvedUsername =
    typeof meData?.username === 'string' && meData.username.trim()
      ? meData.username.trim()
      : options.username?.trim() || 'kimai-user';
  const resolvedDisplayName =
    typeof meData?.alias === 'string' && meData.alias.trim()
      ? meData.alias.trim()
      : resolvedUsername;
  const serverVersion =
    typeof versionData?.semver === 'string' && versionData.semver.trim()
      ? versionData.semver.trim()
      : typeof versionData?.version === 'string' && versionData.version.trim()
        ? versionData.version.trim()
        : null;

  return {
    serverUrl,
    serverOrigin,
    serverLabel: new URL(serverOrigin).host,
    serverVersion,
    username: resolvedUsername,
    userDisplayName: resolvedDisplayName,
    userId: typeof meData?.id === 'number' && Number.isSafeInteger(meData.id) ? meData.id : null,
    authMode,
    healthy: true,
  };
}

export function validateExternalHttpUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') {
    throw new KimaiProxyValidationError('External URL must be a string.');
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || hasControlChars(trimmed)) {
    throw new KimaiProxyValidationError('External URL is invalid.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new KimaiProxyValidationError('External URL must be a valid HTTP(S) URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new KimaiProxyValidationError('Only http:// and https:// URLs may be opened.');
  }
  if (!parsed.hostname || parsed.username || parsed.password) {
    throw new KimaiProxyValidationError('External URL must not embed credentials.');
  }
  return parsed.toString();
}

function isBlockedHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (!normalized) return true;
  if (BLOCKED_METADATA_HOSTS.has(normalized)) return true;
  if (normalized.endsWith('.invalid')) return true;
  if (normalized.startsWith('169.254.')) return true;
  if (
    normalized.startsWith('[fe80:')
    || normalized.startsWith('fe80:')
    || normalized.startsWith('[::ffff:a9fe:')
  ) {
    return true;
  }
  return false;
}

async function safeReadJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

async function readErrorSummary(res: Response): Promise<string> {
  try {
    const text = (await res.text()).trim();
    if (!text) return '';
    try {
      const parsed = JSON.parse(text) as { message?: unknown; error?: unknown };
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        return parsed.message.trim().slice(0, 200);
      }
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.error.trim().slice(0, 200);
      }
    } catch {
      // plain text
    }
    return text.slice(0, 200);
  } catch {
    return '';
  }
}
