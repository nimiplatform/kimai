import { installNimiElectronRuntimeBridge } from '@nimiplatform/kit/shell/electron/preload-cjs';
import { contextBridge, ipcRenderer } from 'electron';

installNimiElectronRuntimeBridge({ contextBridge, ipcRenderer });

contextBridge.exposeInMainWorld('kimaiNimiHost', {
  connect: (payload: {
    serverUrl: string;
    apiToken: string;
    authMode?: 'bearer' | 'legacy-headers';
    username?: string;
  }) => ipcRenderer.invoke('kimai:connect', payload),
  disconnect: () => ipcRenderer.invoke('kimai:disconnect'),
  getConnection: () => ipcRenderer.invoke('kimai:get-connection'),
  getReconnectHint: () => ipcRenderer.invoke('kimai:get-reconnect-hint'),
  openExternal: (url: string) => ipcRenderer.invoke('kimai:open-external', { url }),
  testConnection: (payload: {
    serverUrl: string;
    apiToken: string;
    authMode?: 'bearer' | 'legacy-headers';
    username?: string;
  }) => ipcRenderer.invoke('kimai:test-connection', payload),
});
