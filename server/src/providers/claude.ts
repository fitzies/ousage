import { join } from "node:path";
import { ProviderError, type Provider, type UsageWindow } from "../types.ts";
import { clampPercent, envPath, getJSON, home, isoFromString, readJSON, retryAfterMs } from "../util.ts";

type ClaudeLogin = { token: string; plan: string | null };

/**
 * The endpoint Claude Code's `/usage` uses, with Claude Code's own login.
 * Read-only: the token is never refreshed here, so Claude Code stays signed in.
 * On forge the token stays fresh because T3 runs Claude Code all day.
 */
export const claude: Provider<ClaudeLogin> = {
  id: "claude",
  name: "Claude",
  // The usage endpoint is rate limited per account, and T3 and Claude Code call it too.
  intervalMs: 3 * 60_000,

  async detect() {
    const configDir = envPath("CLAUDE_CONFIG_DIR") ?? join(home, ".claude");
    const oauth = (await readJSON(join(configDir, ".credentials.json")))?.claudeAiOauth;
    const token = typeof oauth?.accessToken === "string" ? oauth.accessToken.trim() : "";
    if (!token) return null;

    const expiresAt = typeof oauth.expiresAt === "number" ? new Date(oauth.expiresAt) : undefined;
    if (expiresAt && expiresAt < new Date()) {
      // Still a login, so keep showing Claude, but say why it isn't updating.
      return { login: { token: "", plan: planName(oauth) }, source: "Claude Code login (expired)" };
    }
    return { login: { token, plan: planName(oauth) }, source: "Claude Code login" };
  },

  async fetch({ token, plan }) {
    if (!token) throw new ProviderError("Claude Code’s token has expired. Run `claude` to refresh it.");

    const { status, body, headers } = await getJSON(
      "https://api.anthropic.com/api/oauth/usage",
      { Authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20" },
      "Claude",
    );
    if (status === 401 || status === 403) throw new ProviderError("Claude rejected the stored token. Run `claude` to sign in again.");
    // Anthropic sends `retry-after: 0`, which doesn't mean "try straight away".
    if (status === 429) throw new ProviderError("Claude is rate limiting usage checks.", Math.max(5 * 60_000, retryAfterMs(headers, 0)));
    if (status < 200 || status >= 300 || typeof body !== "object" || !body) {
      throw new ProviderError(`Claude usage request failed (HTTP ${status}).`);
    }

    const windows: UsageWindow[] = [];
    const fiveHour = window("five_hour", "5-hour", "5h", body.five_hour, 300);
    const weekly = window("weekly", "Weekly", "Week", body.seven_day, 10_080);
    if (fiveHour) windows.push(fiveHour);
    if (weekly) windows.push(weekly);

    // Model-scoped weekly limits, for example Fable's.
    for (const limit of Array.isArray(body.limits) ? body.limits : []) {
      const model = limit?.scope?.model?.display_name;
      if (limit?.kind !== "weekly_scoped" || typeof model !== "string" || typeof limit.percent !== "number") continue;
      windows.push({
        id: `weekly_${model.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
        label: `Weekly · ${model}`,
        shortLabel: model,
        usedPercent: clampPercent(limit.percent),
        windowMinutes: 10_080,
        resetsAt: isoFromString(limit.resets_at),
      });
    }

    if (windows.length === 0) throw new ProviderError("Claude did not report a 5-hour or weekly limit.");
    return { plan, windows };
  },
};

function window(id: string, label: string, shortLabel: string, raw: any, windowMinutes: number): UsageWindow | null {
  if (typeof raw?.utilization !== "number") return null;
  return {
    id,
    label,
    shortLabel,
    usedPercent: clampPercent(raw.utilization),
    windowMinutes,
    resetsAt: isoFromString(raw.resets_at),
  };
}

function planName(oauth: any): string | null {
  const type = typeof oauth?.subscriptionType === "string" ? oauth.subscriptionType.toLowerCase() : "";
  if (!type) return null;
  const tier = typeof oauth.rateLimitTier === "string" ? oauth.rateLimitTier.toLowerCase() : "";
  if (type === "max" && tier.includes("20x")) return "Max 20x";
  if (type === "max" && tier.includes("5x")) return "Max 5x";
  return type[0].toUpperCase() + type.slice(1);
}
