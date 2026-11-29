import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { NotAvailable, ProviderError, type Provider, type UsageWindow } from "../types.ts";
import { clampPercent, envPath, getJSON, home, isoFromString, readJSON } from "../util.ts";

/** `forGo` is false for general OpenCode keys, which may not have a Go subscription. */
type OpenCodeLogin = { key: string; forGo: boolean };

export function openCodeDataDir(): string {
  const dir = envPath("OPENCODE_DATA_DIR");
  if (dir) return dir;
  return join(envPath("XDG_DATA_HOME") ?? join(home, ".local/share"), "opencode");
}

/** OpenCode Go's usage, with the key OpenCode saved. */
export const opencode: Provider<OpenCodeLogin> = {
  id: "opencode",
  name: "OpenCode Go",
  intervalMs: 5 * 60_000,

  async detect() {
    const auth = (await readJSON(join(openCodeDataDir(), "auth.json"))) ?? {};
    const goKey = authFileKey(auth["opencode-go"]) ?? storedKey("opencode-go");
    if (goKey) return { login: { key: goKey, forGo: true }, source: "OpenCode Go login" };

    const key = storedKey("opencode") ?? authFileKey(auth["opencode"]) ?? envPath("OPENCODE_API_KEY");
    return key ? { login: { key, forGo: false }, source: "OpenCode login" } : null;
  },

  async fetch({ key, forGo }) {
    const { status, body } = await getJSON("https://opencode.ai/zen/go/v1/usage", { Authorization: `Bearer ${key}` }, "OpenCode");
    if ((status === 401 || status === 403) && !forGo) throw new NotAvailable("This OpenCode key has no Go usage.");
    if (status === 401) throw new ProviderError("OpenCode rejected the saved key.");
    if (status < 200 || status >= 300) {
      throw new ProviderError(body?.error?.message || `OpenCode usage request failed (HTTP ${status}).`);
    }

    const usage = body?.usage ?? {};
    const windows = [
      window("five_hour", "5-hour", "5h", usage.rolling, 300),
      window("weekly", "Weekly", "Week", usage.weekly, 10_080),
      window("monthly", "Monthly", "Month", usage.monthly, null),
    ].filter((w): w is UsageWindow => w !== null);
    if (windows.length === 0) throw new ProviderError("OpenCode returned usage in an unexpected format.");
    return { plan: "Go", windows };
  },
};

function window(id: string, label: string, shortLabel: string, raw: any, windowMinutes: number | null): UsageWindow | null {
  const percent = typeof raw?.percent === "number" ? raw.percent : typeof raw?.usagePercent === "number" ? raw.usagePercent : undefined;
  if (percent === undefined) return null;
  return {
    id,
    label,
    shortLabel,
    usedPercent: raw.status === "rate-limited" ? 100 : clampPercent(percent),
    windowMinutes,
    resetsAt: isoFromString(raw.resetsAt),
  };
}

export function authFileKey(entry: any): string | undefined {
  if (typeof entry !== "object" || !entry) return undefined;
  const value = entry.type === "oauth" ? entry.access : entry.key;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Keys newer OpenCode versions keep in `opencode.db` instead of `auth.json`. */
function storedKey(integrationID: string): string | undefined {
  const path = join(openCodeDataDir(), envPath("OPENCODE_DB") ?? "opencode.db");
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(path, { readOnly: true });
    database.exec("PRAGMA busy_timeout = 100");
    const row = database
      .prepare(
        `SELECT value FROM credential WHERE integration_id = ? AND active IS NOT 0
         ORDER BY active DESC, time_created DESC, id DESC LIMIT 1`,
      )
      .get(integrationID) as { value?: unknown } | undefined;
    if (typeof row?.value !== "string") return undefined;

    const stored = JSON.parse(row.value);
    const server = stored?.metadata?.server;
    if (typeof server === "string" && !server.replace(/\/+$/, "").startsWith("https://opencode.ai/console")) return undefined;
    return typeof stored?.key === "string" && stored.key.trim() ? stored.key.trim() : undefined;
  } catch {
    return undefined;
  } finally {
    database?.close();
  }
}
