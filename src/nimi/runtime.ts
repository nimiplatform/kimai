import {
  getNimiShell,
  isNimiConnectionRequiredResult,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  requireNimiRuntime,
  waitForNimiShell,
  type NimiAppScope,
  type NimiAppSessionSnapshot,
  type NimiRequireRuntimeBlockedResult,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
  type NimiShellElement,
} from '@nimiplatform/app-shell';

export {
  getNimiShell,
  isNimiConnectionRequiredResult,
  NIMI_CONNECTION_REQUIRED_REASON_CODE,
  requireNimiRuntime,
  waitForNimiShell,
};
export type {
  NimiAppScope,
  NimiAppSessionSnapshot,
  NimiRequireRuntimeBlockedResult,
  NimiRequireRuntimeOptions,
  NimiRequireRuntimeResult,
  NimiShellElement,
};

export type RequireRuntimeFn = (
  options?: NimiRequireRuntimeOptions,
) => Promise<NimiRequireRuntimeResult>;

const activeCancelHandlers = new Set<() => void>();
let accountEpoch = 0;

export function getAccountEpoch(): number {
  return accountEpoch;
}

export function advanceAccountEpoch(): number {
  accountEpoch += 1;
  return accountEpoch;
}

export function registerActiveNimiOperation(cancel: () => void): () => void {
  activeCancelHandlers.add(cancel);
  return () => {
    activeCancelHandlers.delete(cancel);
  };
}

export function abortAllActiveNimiOperations(): number {
  const handlers = [...activeCancelHandlers];
  activeCancelHandlers.clear();
  for (const cancel of handlers) {
    try {
      cancel();
    } catch {
      // Best-effort abort.
    }
  }
  return handlers.length;
}

export interface PassiveLifecycleCallbacks {
  readonly onAbortInFlightWork?: () => void;
  readonly onTransientDisconnect?: () => void;
  readonly onAccountSessionCleared?: (reason: 'revoked' | 'signed-out' | 'account-switch') => void;
  readonly onRevoked?: (reasonCode?: string) => void;
  readonly onViewKeyChange?: (viewKey: string | null) => void;
  readonly shell?: NimiShellElement | null;
}

export interface PassiveLifecycleController {
  readonly isRevocationLatched: () => boolean;
  readonly getCurrentViewKey: () => string | null;
  readonly getEpoch: () => number;
  readonly dispose: () => void;
}

/**
 * Hard-cut App Shell 0.28.0 lifecycle controller.
 * Uses `snapshot.revoked`, `snapshot.view?.viewKey`, and `snapshot.identity` exclusively.
 * NEVER treats `snapshot.view === null` as revocation.
 */
export function createPassiveNimiLifecycleController(
  callbacks: PassiveLifecycleCallbacks = {},
): PassiveLifecycleController {
  const controller = new AbortController();
  const { signal } = controller;
  let previous: NimiAppSessionSnapshot | undefined;

  const update = (snapshot: NimiAppSessionSnapshot) => {
    const { identity, revoked, view } = snapshot;
    const scope = revoked ? null : view?.scope ?? null;
    const viewKey = revoked ? null : view?.viewKey ?? null;
    const beforeScope = previous && !previous.revoked ? previous.view?.scope ?? null : null;
    const beforeKey = previous && !previous.revoked ? previous.view?.viewKey ?? null : null;

    const changedIdentity =
      previous?.identity.status === 'signed-in'
      && identity.status === 'signed-in'
      && previous.identity.viewKey !== identity.viewKey;

    if (
      previous
      && previous.revoked === revoked
      && previous.identity.status === identity.status
      && !changedIdentity
      && beforeScope === scope
      && beforeKey === viewKey
    ) {
      return;
    }

    const newlyRevoked = revoked && !previous?.revoked;
    const signedOutNow =
      !revoked
      && identity.status === 'signed-out'
      && Boolean(previous && (previous.identity.status === 'signed-in' || previous.revoked));
    const replacedView = beforeKey !== null && viewKey !== null && beforeKey !== viewKey;
    const accountSwitched = !newlyRevoked && !signedOutNow && (changedIdentity || replacedView);

    const shouldClear = newlyRevoked || signedOutNow || accountSwitched;
    const droppedScope = beforeScope !== null && scope !== beforeScope;

    previous = snapshot;

    if (shouldClear) {
      advanceAccountEpoch();
    }
    if (droppedScope || shouldClear) {
      abortAllActiveNimiOperations();
      callbacks.onAbortInFlightWork?.();
    }

    if (newlyRevoked) {
      callbacks.onAccountSessionCleared?.('revoked');
      callbacks.onRevoked?.(snapshot.issue?.reasonCode);
    } else if (signedOutNow) {
      callbacks.onAccountSessionCleared?.('signed-out');
    } else if (accountSwitched) {
      callbacks.onAccountSessionCleared?.('account-switch');
    } else if (droppedScope && !scope) {
      callbacks.onTransientDisconnect?.();
    }

    if (beforeKey !== viewKey) {
      callbacks.onViewKeyChange?.(viewKey);
    }
  };

  const bind = (shell: NimiShellElement) => {
    if (signal.aborted) return;
    const sync = () => {
      if (shell.snapshot) update(shell.snapshot);
    };
    shell.addEventListener('nimi:ready', sync, { signal });
    shell.addEventListener('nimi:state-change', sync, { signal });
    if (shell.snapshot) sync();
  };

  const shell = callbacks.shell ?? getNimiShell();
  if (shell) {
    bind(shell);
  } else if (typeof document !== 'undefined') {
    void waitForNimiShell({ signal, timeoutMs: 8_000 }).then(bind, () => undefined);
  }

  return {
    isRevocationLatched: () => previous?.revoked ?? false,
    getCurrentViewKey: () =>
      previous && !previous.revoked ? previous.view?.viewKey ?? null : null,
    getEpoch: () => getAccountEpoch(),
    dispose: () => controller.abort(),
  };
}

export function attachPassiveNimiLifecycle(
  callbacks: PassiveLifecycleCallbacks = {},
): () => void {
  return createPassiveNimiLifecycleController(callbacks).dispose;
}
