import {
  CheckCircle2,
  Clock,
  KeyRound,
  Link2,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useState } from 'react';
import type {
  KimaiHostConnectionProfile,
  KimaiHostReconnectHint,
  KimaiHostVerifiedConnection,
} from '../nimi-elements';

export interface ConnectKimaiViewProps {
  readonly reconnectHint: KimaiHostReconnectHint | null;
  readonly hostAvailable: boolean;
  readonly onConnected: (profile: KimaiHostConnectionProfile) => void;
}

export function ConnectKimaiView({
  reconnectHint,
  hostAvailable,
  onConnected,
}: ConnectKimaiViewProps) {
  const [serverUrl, setServerUrl] = useState(reconnectHint?.serverUrl ?? '');
  const [authMode, setAuthMode] = useState<'bearer' | 'legacy-headers'>(
    reconnectHint?.authMode ?? 'bearer',
  );
  const [username, setUsername] = useState(reconnectHint?.username ?? '');
  const [apiToken, setApiToken] = useState('');
  const [testing, setTesting] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [verified, setVerified] = useState<KimaiHostVerifiedConnection | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleTest = async () => {
    setErrorMessage(null);
    setVerified(null);
    if (!window.kimaiNimiHost) {
      setErrorMessage('Native Electron host bridge is required to connect to Kimai 2.');
      return;
    }
    setTesting(true);
    try {
      const result = await window.kimaiNimiHost.testConnection({
        serverUrl: serverUrl.trim(),
        apiToken: apiToken.trim(),
        authMode,
        username: username.trim(),
      });
      setVerified(result);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const handleConnect = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    if (!window.kimaiNimiHost) {
      setErrorMessage('Native Electron host bridge is required to connect to Kimai 2.');
      return;
    }
    setConnecting(true);
    try {
      const profile = await window.kimaiNimiHost.connect({
        serverUrl: serverUrl.trim(),
        apiToken: apiToken.trim(),
        authMode,
        username: username.trim(),
      });
      setApiToken('');
      onConnected(profile);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-[var(--kimai-canvas)] px-6 py-10 text-[var(--kimai-text)]">
      <div className="w-full max-w-xl space-y-5">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--kimai-brand)] text-white">
            <Clock className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">Kimai Companion</h1>
            <p className="text-sm text-[var(--kimai-muted)]">
              Connect to your self-hosted Kimai 2 server via the official REST API.
            </p>
          </div>
        </div>

        {reconnectHint && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-xl border border-[var(--kimai-amber)]/40 bg-[var(--kimai-amber)]/10 px-4 py-3 text-xs"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[var(--kimai-amber)]" />
            <div>
              <div className="font-bold">API Token Re-entry Required</div>
              <p className="mt-0.5 text-[var(--kimai-muted)]">
                {reconnectHint.reason === 'legacy-plaintext-purged'
                  ? 'A legacy unencrypted token was purged. Re-enter your Kimai API token to encrypt it in OS safeStorage.'
                  : 'Re-enter your Kimai API token to reconnect this session.'}
              </p>
            </div>
          </div>
        )}

        {!hostAvailable && (
          <div
            role="alert"
            className="rounded-xl border border-[var(--kimai-red)]/40 bg-[var(--kimai-red)]/10 px-4 py-3 text-xs text-[var(--kimai-red)]"
          >
            Kimai Companion requires the Nimi Desktop Electron host for OS safeStorage token custody
            and CORS-free main-process proxying.
          </div>
        )}

        <form
          onSubmit={(e) => void handleConnect(e)}
          className="space-y-4 rounded-2xl border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-6 shadow-sm"
        >
          <div>
            <label
              htmlFor="kimai-server-url"
              className="mb-1.5 flex items-center gap-1.5 text-xs font-bold"
            >
              <Link2 className="h-3.5 w-3.5 text-[var(--kimai-muted)]" />
              Kimai 2 Server URL
            </label>
            <input
              id="kimai-server-url"
              data-testid="kimai-connect-url"
              type="url"
              required
              value={serverUrl}
              onChange={(e) => {
                setServerUrl(e.target.value);
                setVerified(null);
              }}
              placeholder="https://timetracker.example.com or http://127.0.0.1:8001"
              className="w-full rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-3 py-2 text-sm focus:border-[var(--kimai-brand)] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setAuthMode('bearer')}
              className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                authMode === 'bearer'
                  ? 'border-[var(--kimai-brand)] bg-[var(--kimai-brand)]/10 text-[var(--kimai-brand)]'
                  : 'border-[var(--kimai-border)] text-[var(--kimai-muted)]'
              }`}
            >
              Bearer API Token (Kimai 2.x)
            </button>
            <button
              type="button"
              onClick={() => setAuthMode('legacy-headers')}
              className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                authMode === 'legacy-headers'
                  ? 'border-[var(--kimai-brand)] bg-[var(--kimai-brand)]/10 text-[var(--kimai-brand)]'
                  : 'border-[var(--kimai-border)] text-[var(--kimai-muted)]'
              }`}
            >
              X-AUTH-USER / X-AUTH-TOKEN
            </button>
          </div>

          {authMode === 'legacy-headers' && (
            <div>
              <label
                htmlFor="kimai-username"
                className="mb-1.5 flex items-center gap-1.5 text-xs font-bold"
              >
                <User className="h-3.5 w-3.5 text-[var(--kimai-muted)]" />
                Kimai Username
              </label>
              <input
                id="kimai-username"
                data-testid="kimai-connect-username"
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="your-username"
                className="w-full rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-3 py-2 text-sm focus:border-[var(--kimai-brand)] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label
              htmlFor="kimai-api-token"
              className="mb-1.5 flex items-center gap-1.5 text-xs font-bold"
            >
              <KeyRound className="h-3.5 w-3.5 text-[var(--kimai-muted)]" />
              Kimai API Token
            </label>
            <input
              id="kimai-api-token"
              data-testid="kimai-connect-token"
              type="password"
              required
              autoComplete="off"
              value={apiToken}
              onChange={(e) => {
                setApiToken(e.target.value);
                setVerified(null);
              }}
              placeholder="Paste token from Kimai Profile → API access"
              className="w-full rounded-lg border border-[var(--kimai-border)] bg-[var(--kimai-surface-subtle)] px-3 py-2 font-mono text-sm focus:border-[var(--kimai-brand)] focus:outline-none"
            />
          </div>

          {errorMessage && (
            <div
              role="alert"
              data-testid="kimai-connect-error"
              className="rounded-lg border border-[var(--kimai-red)]/40 bg-[var(--kimai-red)]/10 px-3.5 py-2.5 text-xs text-[var(--kimai-red)]"
            >
              {errorMessage}
            </div>
          )}

          {verified && (
            <div
              role="status"
              data-testid="kimai-connect-verified"
              className="flex items-start gap-2 rounded-lg border border-[var(--kimai-green)]/40 bg-[var(--kimai-green)]/10 px-3.5 py-2.5 text-xs text-[var(--kimai-green)]"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-bold">
                  Verified Kimai {verified.serverVersion ?? '2.x'} · {verified.userDisplayName} (
                  {verified.username})
                </div>
                <div className="opacity-85">{verified.serverUrl}</div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              data-testid="kimai-test-connection-btn"
              disabled={testing || connecting || !serverUrl.trim() || !apiToken.trim()}
              onClick={() => void handleTest()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--kimai-border)] px-4 py-2 text-xs font-semibold hover:border-[var(--kimai-brand)] disabled:opacity-50"
            >
              {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Test Connection
            </button>
            <button
              type="submit"
              data-testid="kimai-connect-submit-btn"
              disabled={testing || connecting || !serverUrl.trim() || !apiToken.trim()}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-[var(--kimai-brand)] px-4 py-2 text-xs font-semibold text-white hover:bg-[var(--kimai-brand-hover)] disabled:opacity-50"
            >
              {connecting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Connect Kimai Server
            </button>
          </div>
        </form>

        <div className="rounded-xl border border-[var(--kimai-border)] bg-[var(--kimai-surface)] p-4 text-xs text-[var(--kimai-muted)]">
          <div className="mb-1.5 flex items-center gap-1.5 font-bold text-[var(--kimai-text)]">
            <ShieldCheck className="h-4 w-4 text-[var(--kimai-green)]" />
            Zero Demo Data &amp; Verified Ledger Isolation
          </div>
          <ul className="list-disc space-y-1 pl-4 leading-relaxed">
            <li>
              Zero seeded clients or fictional timesheets: every customer, project, activity, timer,
              and revenue total comes strictly from your real Kimai 2 server.
            </li>
            <li>
              Strict ledger export guard: only entries verified from your active Kimai 2 server
              origin with real server IDs can ever be exported to <strong>ezBookkeeping</strong>.
            </li>
            <li>
              API credentials are encrypted with OS <code>safeStorage</code> and injected solely
              inside the Electron main-process proxy.
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
