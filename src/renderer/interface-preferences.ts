import { useSyncExternalStore } from 'react';
import { DEFAULT_INTERFACE_PREFERENCES, type InterfacePreferences } from '../core/preferences.ts';
import { orc } from './api.ts';
import { isLatestCall } from './utils/interface-preferences.ts';

let value: InterfacePreferences = { ...DEFAULT_INTERFACE_PREFERENCES };
let generation = 0;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const notify = () => { for (const listener of listeners) listener(); };

export const getInterfacePreferences = () => value;
export const useInterfacePreferences = () => useSyncExternalStore(subscribe, getInterfacePreferences, getInterfacePreferences);

export function initializeInterfacePreferences(): void {
  void orc.getInterfacePreferences()
    .then((next) => { value = next; notify(); })
    .catch(() => { /* keep defaults when the store is unavailable */ });
}

export async function setInterfacePreferences(patch: Partial<InterfacePreferences>): Promise<InterfacePreferences> {
  const previous = value;
  const myGeneration = ++generation;
  value = { ...previous, ...patch };
  notify();
  try {
    const next = await orc.setInterfacePreferences(patch);
    value = next;
    notify();
    return next;
  } catch (error) {
    if (isLatestCall(myGeneration, generation)) {
      value = previous;
      notify();
    }
    throw error;
  }
}
