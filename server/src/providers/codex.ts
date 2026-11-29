import { spawn } from "node:child_process";
import { join } from "node:path";
import { ProviderError, type Provider, type Reading, type UsageWindow } from "../types.ts";
import { clampPercent, envPath, findExecutable, getJSON, home, isoFromSeconds, readJSON, titleCase } from "../util.ts";

type CodexLogin = { executable?: string; authFile: string };

/**
 * Asks `codex app-server` for the rate limits, the same way the Codex apps do.
 * The CLI manages its own login. Without the CLI, falls back to the endpoint it calls,
 * with the token Codex saved (read-only, never refreshed here).
 */
export const codex: Provider<CodexLogin> = {
  id: "codex",
  name: "Codex",
  intervalMs: 2 * 60_000,

  async detect() {
    const authFile = join(envPath("CODEX_HOME") ?? join(home, ".codex"), "auth.json");
    const executable = await findExecutable("codex", [join(home, ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"]);
    if (executable) return { login: { executable, authFile }, source: "Codex CLI" };

    const auth = await readJSON(authFile);
    if (typeof auth?.tokens?.access_token === "string" && auth.tokens.access_token) {
      return { login: { authFile }, source: "Codex login" };
    }
    return null;
  },

  async fetch({ executable, authFile }) {
    if (executable) {
      try {
        return await readFromAppServer(executable);
      } catch (error) {
        const fallback = await readFromAuthFile(authFile).catch(() => undefined);
        if (fallback) return fallback;
        throw error;
      }
    }
    return readFromAuthFile(authFile);
  },
};

function windowsFrom(raws: { usedPercent: unknown; minutes: unknown; resetsAt: unknown }[]): UsageWindow[] {
  const windows: UsageWindow[] = [];
  for (const raw of raws) {
    if (typeof raw.usedPercent !== "number" || typeof raw.minutes !== "number") continue;
    const minutes = raw.minutes;
    const hours = Math.round(minutes / 60);
    const [id, label, shortLabel] =
      Math.abs(minutes - 300) <= 2 ? ["five_hour", "5-hour", "5h"]
      : Math.abs(minutes - 10_080) <= 2 ? ["weekly", "Weekly", "Week"]
      : minutes >= 40_000 && minutes <= 45_000 ? ["monthly", "Monthly", "Month"]
      : [`window_${Math.round(minutes)}`, `${hours}-hour`, `${hours}h`];
    windows.push({
      id,
      label,
      shortLabel,
      usedPercent: clampPercent(raw.usedPercent),
      windowMinutes: minutes,
      resetsAt: isoFromSeconds(raw.resetsAt),
    });
  }
  if (windows.length === 0) throw new ProviderError("Codex did not report a usage limit.");
  return windows;
}

function planLabel(raw: unknown): string | null {
  const type = typeof raw === "string" ? raw.toLowerCase() : "";
  if (!type || type === "unknown") return null;
  if (type.includes("enterprise")) return "Enterprise";
  if (type.includes("business")) return "Business";
  return titleCase(type);
}

/** JSON-RPC over stdio: initialize, then `account/rateLimits/read` and `account/read`. */
function readFromAppServer(executable: string): Promise<Reading> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ["app-server", "--stdio"], { stdio: ["pipe", "pipe", "ignore"] });
    let buffer = "";
    let windows: UsageWindow[] | undefined;
    let rateLimitPlan: string | null = null;
    let accountPlan: string | null = null;
    let accountAnswered = false;
    let done = false;

    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      if (windows) resolve({ windows, plan: accountPlan ?? rateLimitPlan });
      else reject(error ?? new ProviderError("Codex stopped before returning usage."));
    };
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + "\n");
    const timer = setTimeout(() => finish(new ProviderError("Codex took too long to return usage.")), 15_000);

    child.on("error", (error) => finish(new ProviderError(`Couldn’t start Codex: ${error.message}`)));
    child.on("exit", () => finish());
    child.stdin.on("error", () => {});

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;

        let message: any;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }

        // The plan is a nice-to-have, so a failed `account/read` still returns the limits.
        if (message.id === 3) {
          accountAnswered = true;
          accountPlan = planLabel(message.result?.account?.planType);
        } else if (message.error) {
          finish(new ProviderError(message.error.message ?? "Codex returned an error."));
          return;
        } else if (message.id === 1) {
          send({ method: "initialized" });
          send({ id: 2, method: "account/rateLimits/read", params: null });
          send({ id: 3, method: "account/read", params: {} });
        } else if (message.id === 2) {
          const limits = message.result?.rateLimits;
          try {
            windows = windowsFrom(
              [limits?.primary, limits?.secondary].filter(Boolean).map((raw: any) => ({
                usedPercent: raw.usedPercent,
                minutes: raw.windowDurationMins,
                resetsAt: raw.resetsAt,
              })),
            );
          } catch (error) {
            finish(error as Error);
            return;
          }
          rateLimitPlan = planLabel(limits?.planType);
        }

        if (windows && accountAnswered) finish();
      }
    });

    send({
      id: 1,
      method: "initialize",
      params: { clientInfo: { name: "ousage", title: "ousage", version: "1.0" }, capabilities: { experimentalApi: true } },
    });
  });
}

async function readFromAuthFile(authFile: string): Promise<Reading> {
  const tokens = (await readJSON(authFile))?.tokens;
  const token = typeof tokens?.access_token === "string" ? tokens.access_token : "";
  if (!token) throw new ProviderError("Codex is not signed in. Run `codex` to sign in.");

  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, "User-Agent": "ousage" };
  if (typeof tokens.account_id === "string" && tokens.account_id) headers["ChatGPT-Account-Id"] = tokens.account_id;

  const { status, body } = await getJSON("https://chatgpt.com/backend-api/wham/usage", headers, "Codex");
  if (status === 401 || status === 403) throw new ProviderError("Codex’s saved sign-in was rejected. Run `codex` to sign in again.");
  if (status < 200 || status >= 300 || !body?.rate_limit) throw new ProviderError(`Codex usage request failed (HTTP ${status}).`);

  const limits = body.rate_limit;
  const windows = windowsFrom(
    [limits.primary_window, limits.secondary_window].filter(Boolean).map((raw: any) => ({
      usedPercent: raw.used_percent,
      minutes: typeof raw.limit_window_seconds === "number" ? raw.limit_window_seconds / 60 : undefined,
      resetsAt: raw.reset_at,
    })),
  );
  return { windows, plan: planLabel(body.plan_type) };
}
