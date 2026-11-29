// The usage server's snapshot (see server/src/types.ts) and the maths the screen needs.
// Pace and rollover follow the Mac app's UsageWindow.swift, so both show the same thing.

export type UsageWindow = {
  /** Same across providers: `five_hour`, `weekly`, `monthly`, or `weekly_<model>`. */
  id: string;
  label: string;
  shortLabel?: string;
  usedPercent: number;
  windowMinutes: number | null;
  resetsAt: string | null;
};

export type ProviderUsage = {
  id: string;
  name: string;
  plan: string | null;
  source: string;
  fetchedAt: string | null;
  error: string | null;
  windows: UsageWindow[];
  balance: { amount: number; currency: string } | null;
  /** Older servers don't send it. */
  hidden?: boolean;
};

export type Snapshot = {
  version: number;
  host: string;
  generatedAt: string;
  providers: ProviderUsage[];
};

export type Pace = 'on' | 'near' | 'ahead' | 'neutral';

const MINUTE = 60_000;

/** A window whose reset has passed shows 0%. Fixed-cadence windows move to their next reset; the 5-hour one doesn't know it. */
export function rolledOver(window: UsageWindow, now: number): UsageWindow {
  if (!window.resetsAt) return window;
  const resetsAt = Date.parse(window.resetsAt);
  if (resetsAt > now) return window;
  const periodMs = window.windowMinutes && window.windowMinutes > 302 ? window.windowMinutes * MINUTE : 0;
  const next = periodMs ? resetsAt + (Math.floor((now - resetsAt) / periodMs) + 1) * periodMs : null;
  return { ...window, usedPercent: 0, resetsAt: next ? new Date(next).toISOString() : null };
}

export function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

/** How much of the window would be used by now at an even pace, 0–100. */
export function paceAllowance(window: UsageWindow, now: number): number | null {
  if (!window.resetsAt || !window.windowMinutes || window.windowMinutes <= 0) return null;
  const length = window.windowMinutes * MINUTE;
  const remaining = Math.max(0, Date.parse(window.resetsAt) - now);
  const elapsed = Math.max(0, Math.min(length, length - remaining));
  return (elapsed / length) * 100;
}

export function pace(window: UsageWindow, now: number): Pace {
  const used = clampPercent(window.usedPercent);
  const expected = paceAllowance(window, now);
  if (expected === null) {
    if (used >= 90) return 'ahead';
    if (used >= 80) return 'near';
    return 'neutral';
  }
  const allowed = expected + (window.windowMinutes! <= 302 ? 5 : 3);
  if (used <= allowed) return 'on';
  if (used <= allowed + 10) return 'near';
  return 'ahead';
}

/** "6% under pace", "16% over pace" or "on pace". */
export function paceDelta(window: UsageWindow, now: number): string | null {
  const expected = paceAllowance(window, now);
  if (expected === null) return null;
  const delta = Math.round(clampPercent(window.usedPercent) - expected);
  if (delta > 2) return `${delta}% over pace`;
  if (delta < -2) return `${-delta}% under pace`;
  return 'on pace';
}

/** "4h 38m", "2d 10h" or "12m". */
export function countdown(resetsAt: string | null, now: number): string | null {
  if (!resetsAt) return null;
  const minutes = Math.max(0, Math.ceil((Date.parse(resetsAt) - now) / MINUTE));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

/** "just now", "4 min ago", "2h ago". */
export function relative(iso: string | number | null, now: number): string | null {
  if (iso === null) return null;
  const seconds = Math.max(0, (now - (typeof iso === 'number' ? iso : Date.parse(iso))) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** Ahead of pace counts double, so a window running hot outranks a fuller one that's on track. */
function urgency(window: UsageWindow, now: number): number {
  const used = clampPercent(window.usedPercent);
  const expected = paceAllowance(window, now);
  return (expected === null ? 0 : used - expected) * 2 + used;
}

/** The window closest to its limit across the shown providers, for the headline. */
export function tightest(providers: ProviderUsage[], now: number): { provider: ProviderUsage; window: UsageWindow } | null {
  let best: { provider: ProviderUsage; window: UsageWindow; score: number } | null = null;
  for (const provider of providers) {
    for (const raw of provider.windows) {
      const window = rolledOver(raw, now);
      const score = urgency(window, now);
      if (!best || score > best.score) best = { provider, window, score };
    }
  }
  return best && { provider: best.provider, window: best.window };
}

/** "Claude weekly", "Claude 5-hour", "Claude Fable weekly". */
export function headlineName(provider: ProviderUsage, window: UsageWindow): string {
  if (window.id === 'weekly') return `${provider.name} weekly`;
  if (window.id === 'monthly') return `${provider.name} monthly`;
  if (window.id === 'five_hour') return `${provider.name} 5-hour`;
  if (window.id.startsWith('weekly_')) return `${provider.name} ${window.shortLabel ?? window.label} weekly`;
  return `${provider.name} ${window.label.toLowerCase()}`;
}

export function formatMoney(balance: { amount: number; currency: string }): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: balance.currency }).format(balance.amount);
  } catch {
    return `$${balance.amount.toFixed(2)}`;
  }
}
