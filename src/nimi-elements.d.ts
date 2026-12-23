import type {
  NimiModelPillIntrinsicProps,
  NimiShellIntrinsicProps,
} from '@nimiplatform/app-shell';

export interface KimaiHostConnectionProfile {
  readonly serverUrl: string;
  readonly serverOrigin: string;
  readonly serverLabel: string;
  readonly serverVersion: string | null;
  readonly username: string;
  readonly userDisplayName: string;
  readonly userId: number | null;
  readonly authMode: 'bearer' | 'legacy-headers';
  readonly connectedAt: string;
  readonly sessionOnly: boolean;
  readonly proxyBaseUrl: string;
}

export interface KimaiHostReconnectHint {
  readonly serverUrl: string;
  readonly username: string;
  readonly authMode: 'bearer' | 'legacy-headers';
  readonly reason: 'legacy-plaintext-purged' | 'encryption-unavailable' | 'session-only-reconnect';
}

export interface KimaiHostVerifiedConnection {
  readonly serverUrl: string;
  readonly serverOrigin: string;
  readonly serverLabel: string;
  readonly serverVersion: string | null;
  readonly username: string;
  readonly userDisplayName: string;
  readonly userId: number | null;
  readonly authMode: 'bearer' | 'legacy-headers';
  readonly healthy: true;
}

export interface KimaiNimiHostBridge {
  readonly connect: (payload: {
    serverUrl: string;
    apiToken: string;
    authMode?: 'bearer' | 'legacy-headers';
    username?: string;
  }) => Promise<KimaiHostConnectionProfile>;
  readonly disconnect: () => Promise<{ readonly ok: true }>;
  readonly getConnection: () => Promise<KimaiHostConnectionProfile | null>;
  readonly getReconnectHint: () => Promise<KimaiHostReconnectHint | null>;
  readonly openExternal: (url: string) => Promise<{ readonly ok: true }>;
  readonly testConnection: (payload: {
    serverUrl: string;
    apiToken: string;
    authMode?: 'bearer' | 'legacy-headers';
    username?: string;
  }) => Promise<KimaiHostVerifiedConnection>;
}

declare global {
  interface Window {
    kimaiNimiHost?: KimaiNimiHostBridge;
  }
  const __NIMI_APP_SHELL_BOOTSTRAP__: unknown;
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'nimi-shell': NimiShellIntrinsicProps;
      'nimi-model-pill': NimiModelPillIntrinsicProps;
    }
  }
}

export {};
