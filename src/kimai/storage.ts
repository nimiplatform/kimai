import { createStarterState } from './starterData';
import type { KimaiState } from './types';

export const KIMAI_STORAGE_KEY = 'kimai_nimi_workspace_v1';

function isValidState(value: unknown): value is KimaiState {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return (
    obj.version === 1 &&
    Array.isArray(obj.customers) &&
    Array.isArray(obj.projects) &&
    Array.isArray(obj.activities) &&
    Array.isArray(obj.timesheets) &&
    typeof obj.settings === 'object' &&
    obj.settings !== null
  );
}

export function loadKimaiState(): KimaiState {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createStarterState();
  }
  try {
    const raw = window.localStorage.getItem(KIMAI_STORAGE_KEY);
    if (!raw) {
      const initial = createStarterState();
      saveKimaiState(initial);
      return initial;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (isValidState(parsed)) {
      return parsed;
    }
  } catch {
    // Corrupted localStorage payload falls back safely to starter workspace.
  }
  const fallback = createStarterState();
  saveKimaiState(fallback);
  return fallback;
}

export function saveKimaiState(state: KimaiState): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(KIMAI_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors cleanly without crashing UI.
  }
}

export function resetKimaiStateToStarter(): KimaiState {
  const fresh = createStarterState();
  saveKimaiState(fresh);
  return fresh;
}
