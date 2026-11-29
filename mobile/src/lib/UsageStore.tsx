import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import type { Snapshot } from './usage';
import { shareWithWidgets } from './widgets';

/** The ousage server on forge. Reached over Tailscale for now. */
export const SERVER_URL = process.env.EXPO_PUBLIC_USAGE_SERVER ?? 'https://forge.tail927e86.ts.net:8740';
export const SERVER_NAME = new URL(SERVER_URL).hostname.split('.')[0];

const CACHE_KEY = 'ousage.snapshot.v1';
/** forge fetches each provider every few minutes, so checking it every minute while open is plenty. */
const POLL_MS = 60_000;

type Store = {
  snapshot: Snapshot | null;
  /** When forge last answered. */
  lastContact: number | null;
  /** Why forge can't be reached right now. The snapshot then holds the last one it sent. */
  error: string | null;
  refreshing: boolean;
  /** Asks forge to fetch every provider now (pull to refresh). */
  refresh: () => Promise<void>;
  /** Saves the order and hidden providers on forge, so every device follows them. */
  setPreferences: (order: string[], hidden: string[]) => void;
};

const UsageContext = createContext<Store | null>(null);

export function useUsage(): Store {
  const store = useContext(UsageContext);
  if (!store) throw new Error('useUsage must be used inside <UsageProvider>');
  return store;
}

async function request(path: string, init: RequestInit = {}, timeoutMs = 10_000): Promise<Snapshot> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${SERVER_URL}${path}`, {
      ...init,
      headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`${SERVER_NAME} returned HTTP ${response.status}.`);
    const snapshot = (await response.json()) as Snapshot;
    if (!Array.isArray(snapshot?.providers)) throw new Error(`${SERVER_NAME} sent usage this app can't read.`);
    return snapshot;
  } catch (error) {
    if ((error as Error).name === 'AbortError' || error instanceof TypeError) {
      throw new Error(`Can't reach ${SERVER_NAME}. Is Tailscale on?`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export function UsageProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [lastContact, setLastContact] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const loading = useRef(false);

  /** `redrawWidgets` skips the widgets' once-a-minute limit, for changes the user just made. */
  const accept = useCallback((next: Snapshot, redrawWidgets = false) => {
    setSnapshot(next);
    setLastContact(Date.now());
    setError(null);
    AsyncStorage.setItem(CACHE_KEY, JSON.stringify(next)).catch(() => {});
    shareWithWidgets(next, redrawWidgets);
  }, []);

  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      accept(await request('/usage'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      loading.current = false;
    }
  }, [accept]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      // forge waits for the providers, which can take up to 20 seconds.
      accept(await request('/refresh', { method: 'POST' }, 30_000), true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRefreshing(false);
    }
  }, [accept]);

  const setPreferences = useCallback(
    (order: string[], hidden: string[]) => {
      // Show the change straight away, then let forge's answer replace it.
      setSnapshot((current) => {
        if (!current) return current;
        const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
        const providers = [...current.providers]
          .sort((a, b) => rank(a.id) - rank(b.id))
          .map((p) => ({ ...p, hidden: hidden.includes(p.id) }));
        return { ...current, providers };
      });
      request('/preferences', { method: 'PUT', body: JSON.stringify({ order, hidden }) })
        .then((next) => accept(next, true))
        .catch((e) => setError(`Couldn't save to ${SERVER_NAME}: ${(e as Error).message}`));
    },
    [accept],
  );

  useEffect(() => {
    // Show the last snapshot straight away, then ask forge.
    AsyncStorage.getItem(CACHE_KEY)
      .then((cached) => cached && setSnapshot((current) => current ?? (JSON.parse(cached) as Snapshot)))
      .catch(() => {})
      .finally(load);

    let timer: ReturnType<typeof setInterval> | null = setInterval(load, POLL_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        load();
        timer ??= setInterval(load, POLL_MS);
      } else if (timer) {
        clearInterval(timer);
        timer = null;
      }
    });
    return () => {
      subscription.remove();
      if (timer) clearInterval(timer);
    };
  }, [load]);

  const value = useMemo(
    () => ({ snapshot, lastContact, error, refreshing, refresh, setPreferences }),
    [snapshot, lastContact, error, refreshing, refresh, setPreferences],
  );
  return <UsageContext.Provider value={value}>{children}</UsageContext.Provider>;
}

/** A clock that ticks every 30 seconds, so countdowns and "updated" times stay current. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
