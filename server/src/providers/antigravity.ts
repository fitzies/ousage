import { execFile } from "node:child_process";
import { join } from "node:path";
import { ProviderError, type Provider, type UsageWindow } from "../types.ts";
import { clampPercent, findExecutable, home, isoFromString } from "../util.ts";

type AntigravityLogin = { executable: string };

/**
 * Google Antigravity's quota, from `agy usage --json`. The CLI manages its own login,
 * so nothing here reads or refreshes a token.
 */
export const antigravity: Provider<AntigravityLogin> = {
  id: "antigravity",
  name: "Antigravity",
  intervalMs: 5 * 60_000,

  async detect() {
    const executable = await findExecutable("agy", [join(home, ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"]);
    return executable ? { login: { executable }, source: "Antigravity CLI" } : null;
  },

  async fetch({ executable }) {
    const output = await run(executable, ["usage", "--json"]);
    let body: any;
    try {
      body = JSON.parse(output);
    } catch {
      throw new ProviderError("Antigravity returned usage in an unexpected format.");
    }
    if (body?.status !== "SUCCESS") {
      const reason = typeof body?.response === "string" && body.response.trim() ? body.response.trim() : "Run `agy` to sign in.";
      throw new ProviderError(`Antigravity couldn’t read usage. ${reason}`);
    }

    const groups: any[] = Array.isArray(body.command?.data?.groups) ? body.command.data.groups : [];
    const windows: UsageWindow[] = [];
    groups.forEach((group, index) => {
      // The first group (Gemini) gets the plain ids, like the other providers; later groups get a suffix.
      const groupName = typeof group?.name === "string" ? group.name.replace(/\s+models?$/i, "").trim() : "";
      const suffix = index === 0 || !groupName ? "" : groupName.toLowerCase().replace(/[^a-z0-9]+/g, "_");
      for (const bucket of Array.isArray(group?.buckets) ? group.buckets : []) {
        const window = windowFrom(bucket, suffix, groupName);
        if (window && !windows.some((w) => w.id === window.id)) windows.push(window);
      }
    });
    if (windows.length === 0) throw new ProviderError("Antigravity did not report a usage limit.");
    return { plan: null, windows };
  },
};

const kinds: Record<string, [id: string, label: string, shortLabel: string, minutes: number | null]> = {
  five_hour: ["five_hour", "5-hour", "5h", 300],
  daily: ["daily", "Daily", "Day", 1_440],
  weekly: ["weekly", "Weekly", "Week", 10_080],
  monthly: ["monthly", "Monthly", "Month", null],
};

function windowFrom(bucket: any, suffix: string, groupName: string): UsageWindow | null {
  const remaining = bucket?.remaining_fraction;
  if (typeof remaining !== "number" || !Number.isFinite(remaining)) return null;
  const kind = kinds[typeof bucket.window === "string" ? bucket.window : ""];
  const [baseID, baseLabel, baseShort, minutes] = kind ?? [String(bucket.id ?? "window"), String(bucket.name ?? "Limit"), "Limit", null];
  return {
    id: suffix ? `${baseID}_${suffix}` : baseID,
    label: suffix ? `${baseLabel} · ${groupName}` : baseLabel,
    shortLabel: suffix ? groupName : baseShort,
    usedPercent: clampPercent((1 - remaining) * 100),
    windowMinutes: minutes,
    resetsAt: isoFromString(bucket.reset_time),
  };
}

function run(executable: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(executable, args, { timeout: 30_000, maxBuffer: 1024 * 1024 }, (error, stdout) => {
      if (stdout.trim()) return resolve(stdout);
      if (error) return reject(new ProviderError(`Couldn’t run agy: ${error.message.split("\n")[0]}`));
      reject(new ProviderError("Antigravity returned no usage."));
    });
  });
}
