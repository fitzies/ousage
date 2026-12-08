/**
 * One usage limit, such as Claude's 5-hour window.
 * `id` is the same across providers: `five_hour`, `weekly`, `monthly`, or `weekly_<model>`.
 */
export type UsageWindow = {
  id: string;
  label: string;
  /** For compact layouts, for example "5h", "Week" or "Fable". */
  shortLabel: string;
  /** 0–100. */
  usedPercent: number;
  /** Null when the window has no fixed length (for example a billing month). */
  windowMinutes: number | null;
  /** ISO 8601. */
  resetsAt: string | null;
};

export type Balance = {
  amount: number;
  currency: "USD";
};

export type ProviderID = "claude" | "codex" | "antigravity" | "opencode" | "openrouter";

/** What the apps show for one provider. */
export type ProviderUsage = {
  id: ProviderID;
  name: string;
  plan: string | null;
  /** Where the login came from, for example "Claude Code login". */
  source: string;
  /** Time of the last successful fetch (ISO 8601). Null until one succeeds. */
  fetchedAt: string | null;
  /** Why the latest fetch failed. The windows then hold the last good values. */
  error: string | null;
  windows: UsageWindow[];
  balance: Balance | null;
  /** Turned off in an app's Providers settings. Apps leave hidden providers out of the popup, menu bar and widget. */
  hidden: boolean;
};

/** How the apps list providers. Set with `PUT /preferences`, shared by every device. */
export type Preferences = {
  /** Provider ids, first shown first. Providers not listed follow in the server's default order. */
  order: string[];
  hidden: string[];
};

/** The document served at `GET /usage`. Providers are in the preferred order. */
export type Snapshot = {
  version: 1;
  host: string;
  generatedAt: string;
  providers: ProviderUsage[];
};

/** A result of one successful fetch. */
export type Reading = {
  plan: string | null;
  windows: UsageWindow[];
  balance?: Balance | null;
};

/** A provider ousage can read. `detect` finds a login; no login means the provider is hidden. */
export type Provider<Login = unknown> = {
  id: ProviderID;
  name: string;
  intervalMs: number;
  detect(): Promise<{ login: Login; source: string } | null>;
  fetch(login: Login): Promise<Reading>;
};

/** A failure the provider reports. `retryAfterMs` delays the next attempt (for example after HTTP 429). */
export class ProviderError extends Error {
  retryAfterMs: number | undefined;

  constructor(message: string, retryAfterMs?: number) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

/** The login works but gives no usage for this provider (for example an OpenCode key without Go). The provider is hidden. */
export class NotAvailable extends ProviderError {}
