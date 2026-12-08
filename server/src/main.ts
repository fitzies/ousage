import { createServer, type ServerResponse } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import { antigravity } from "./providers/antigravity.ts";
import { claude } from "./providers/claude.ts";
import { codex } from "./providers/codex.ts";
import { opencode } from "./providers/opencode.ts";
import { openrouter } from "./providers/openrouter.ts";
import { NotAvailable, ProviderError, type Preferences, type Provider, type ProviderUsage, type Snapshot, type UsageWindow } from "./types.ts";
import { envPath, home } from "./util.ts";

const providers: Provider<any>[] = [claude, codex, antigravity, opencode, openrouter];

const host = envPath("OUSAGE_HOST") ?? "127.0.0.1";
const port = Number(envPath("OUSAGE_PORT") ?? 8741);
const stateDir = join(envPath("XDG_STATE_HOME") ?? join(home, ".local/state"), "ousage");
const snapshotFile = join(stateDir, "snapshot.json");
const preferencesFile = join(stateDir, "preferences.json");

let preferences: Preferences = { order: [], hidden: [] };

/** How soon to look again for a login that isn't there yet. */
const detectIntervalMs = 60_000;
/** A manual refresh skips providers fetched more recently than this. */
const refreshCooldownMs = 30_000;

type State = {
  usage: ProviderUsage | null;
  nextAt: number;
  lastAttemptAt: number;
  /** Set when the provider asked us to wait (HTTP 429). A manual refresh doesn't skip it. */
  blockedUntil: number;
  /** Rate-limit failures in a row. Each one doubles the wait, up to `maxBackoffMs`. */
  rateLimitStreak: number;
  running: Promise<void> | null;
};

const maxBackoffMs = 30 * 60_000;

const states = new Map<string, State>(
  providers.map((p) => [p.id, { usage: null, nextAt: 0, lastAttemptAt: 0, blockedUntil: 0, rateLimitStreak: 0, running: null }]),
);

function log(message: string) {
  console.log(`${new Date().toISOString()} ${message}`);
}

async function poll(provider: Provider<any>, state: State): Promise<void> {
  state.lastAttemptAt = Date.now();

  const detected = await provider.detect().catch(() => null);
  if (!detected) {
    if (state.usage) log(`${provider.id}: login not found, hiding`);
    state.usage = null;
    state.nextAt = Date.now() + detectIntervalMs;
    return;
  }

  const previous = state.usage;
  try {
    const reading = await provider.fetch(detected.login);
    state.usage = {
      id: provider.id,
      name: provider.name,
      plan: reading.plan ?? previous?.plan ?? null,
      source: detected.source,
      fetchedAt: new Date().toISOString(),
      error: null,
      windows: reading.windows,
      balance: reading.balance ?? null,
      hidden: false,
    };
    state.nextAt = Date.now() + provider.intervalMs;
    state.blockedUntil = 0;
    state.rateLimitStreak = 0;
    log(`${provider.id}: ok (${reading.windows.map((w) => `${w.label} ${Math.round(w.usedPercent)}%`).join(", ") || "balance"})`);
  } catch (error) {
    if (error instanceof NotAvailable) {
      if (previous) log(`${provider.id}: ${error.message} Hiding.`);
      state.usage = null;
      state.nextAt = Date.now() + Math.max(provider.intervalMs, 10 * detectIntervalMs);
      return;
    }
    const message = error instanceof ProviderError ? error.message : `Unexpected error: ${(error as Error).message}`;
    // Keep the last good values and say why they aren't updating.
    state.usage = {
      id: provider.id,
      name: provider.name,
      plan: previous?.plan ?? null,
      source: detected.source,
      fetchedAt: previous?.fetchedAt ?? null,
      error: message,
      windows: previous?.windows ?? [],
      balance: previous?.balance ?? null,
      hidden: false,
    };
    const asked = error instanceof ProviderError ? (error.retryAfterMs ?? 0) : 0;
    state.rateLimitStreak = asked ? state.rateLimitStreak + 1 : 0;
    const retryAfter = asked ? Math.min(maxBackoffMs, asked * 2 ** (state.rateLimitStreak - 1)) : 0;
    const waitMs = Math.max(provider.intervalMs, retryAfter);
    state.nextAt = Date.now() + waitMs;
    state.blockedUntil = retryAfter ? Date.now() + retryAfter : 0;
    log(`${provider.id}: ${message} Trying again in ${Math.round(waitMs / 60_000)} min.`);
  }
}

function run(provider: Provider<any>, state: State): Promise<void> {
  state.running ??= poll(provider, state).finally(() => {
    state.running = null;
    void save();
  });
  return state.running;
}

function tick() {
  const now = Date.now();
  for (const provider of providers) {
    const state = states.get(provider.id)!;
    if (!state.running && state.nextAt <= now) void run(provider, state);
  }
}

/** Windows whose reset time has passed have rolled over to 0%. Fixed-cadence windows move to their next reset. */
function rolledOver(window: UsageWindow, now: number): UsageWindow {
  if (!window.resetsAt) return window;
  const resetsAt = Date.parse(window.resetsAt);
  if (resetsAt > now) return window;

  // The 5-hour window only starts again on next use, so its next reset isn't known.
  const periodMs = window.windowMinutes && window.windowMinutes > 302 ? window.windowMinutes * 60_000 : 0;
  const next = periodMs ? resetsAt + (Math.floor((now - resetsAt) / periodMs) + 1) * periodMs : null;
  return { ...window, usedPercent: 0, resetsAt: next ? new Date(next).toISOString() : null };
}

/** Providers in the preferred order; ones the preferences don't mention keep their default place after them. */
function orderedProviders(): Provider<any>[] {
  const rank = (p: Provider<any>) => {
    const index = preferences.order.indexOf(p.id);
    return index >= 0 ? index : preferences.order.length + providers.indexOf(p);
  };
  return [...providers].sort((a, b) => rank(a) - rank(b));
}

function snapshot(): Snapshot {
  const now = Date.now();
  return {
    version: 1,
    host: hostname(),
    generatedAt: new Date(now).toISOString(),
    providers: orderedProviders().flatMap((p) => {
      const usage = states.get(p.id)!.usage;
      return usage
        ? [{ ...usage, windows: usage.windows.map((w) => rolledOver(w, now)), hidden: preferences.hidden.includes(p.id) }]
        : [];
    }),
  };
}

async function loadPreferences() {
  try {
    preferences = parsePreferences(JSON.parse(await readFile(preferencesFile, "utf8"))) ?? preferences;
  } catch {}
}

/** Keeps only known provider ids, each once. Null when the body isn't preferences at all. */
function parsePreferences(body: unknown): Preferences | null {
  if (typeof body !== "object" || body === null) return null;
  const known = new Set(providers.map((p) => p.id));
  const ids = (value: unknown) =>
    Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === "string" && known.has(id as any)))] : null;
  const order = ids((body as any).order);
  const hidden = ids((body as any).hidden);
  if (!order && !hidden) return null;
  return { order: order ?? preferences.order, hidden: hidden ?? preferences.hidden };
}

async function savePreferences() {
  await mkdir(stateDir, { recursive: true });
  const temporary = `${preferencesFile}.tmp`;
  await writeFile(temporary, JSON.stringify(preferences, null, 2), { mode: 0o600 });
  await rename(temporary, preferencesFile);
}

async function readBody(request: import("node:http").IncomingMessage): Promise<unknown> {
  let text = "";
  for await (const chunk of request) {
    text += chunk;
    if (text.length > 10_000) throw new Error("Body too large");
  }
  return JSON.parse(text);
}

let saving: Promise<void> = Promise.resolve();
function save(): Promise<void> {
  saving = saving.then(async () => {
    try {
      await mkdir(dirname(snapshotFile), { recursive: true });
      const temporary = `${snapshotFile}.tmp`;
      await writeFile(temporary, JSON.stringify(snapshot(), null, 2), { mode: 0o600 });
      await rename(temporary, snapshotFile);
    } catch (error) {
      log(`could not save snapshot: ${(error as Error).message}`);
    }
  });
  return saving;
}

/** Snapshots saved before window ids were the same for every provider used `seven_day` and `rolling`, without short labels. */
function upgradeWindow(window: UsageWindow): UsageWindow {
  const id = window.id === "seven_day" ? "weekly" : window.id === "rolling" ? "five_hour" : window.id;
  if (id === window.id && window.shortLabel) return window;
  const shortLabel =
    window.shortLabel ??
    (id === "five_hour" ? "5h" : id === "weekly" ? "Week" : id === "monthly" ? "Month" : window.label.replace(/^Weekly · /, ""));
  return { ...window, id, shortLabel };
}

/**
 * Shows the last saved values straight after a restart. A provider fetched recently waits out the rest
 * of its interval, so restarts don't add calls (Claude rate limits them).
 */
async function load() {
  try {
    const saved = JSON.parse(await readFile(snapshotFile, "utf8")) as Snapshot;
    for (const usage of saved.providers ?? []) {
      const state = states.get(usage.id);
      const provider = providers.find((p) => p.id === usage.id);
      if (!state || !provider) continue;
      state.usage = { ...usage, windows: (usage.windows ?? []).map(upgradeWindow) };
      const fetchedAt = usage.fetchedAt ? Date.parse(usage.fetchedAt) : NaN;
      if (Number.isFinite(fetchedAt)) state.nextAt = Math.min(fetchedAt + provider.intervalMs, Date.now() + provider.intervalMs);
    }
  } catch {}
}

/** Fetches every provider not fetched in the last 30 seconds, then waits (up to 20 seconds) for them. */
async function refreshAll(): Promise<void> {
  const now = Date.now();
  const runs = providers.map((provider) => {
    const state = states.get(provider.id)!;
    if (state.running) return state.running;
    if (now - state.lastAttemptAt < refreshCooldownMs || now < state.blockedUntil) return Promise.resolve();
    return run(provider, state);
  });
  await Promise.race([Promise.all(runs), new Promise((resolve) => setTimeout(resolve, 20_000))]);
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  response.end(JSON.stringify(body));
}

const server = createServer(async (request, response) => {
  const path = new URL(request.url ?? "/", "http://localhost").pathname;
  try {
    if (request.method === "GET" && path === "/usage") return send(response, 200, snapshot());
    if (request.method === "POST" && path === "/refresh") {
      await refreshAll();
      return send(response, 200, snapshot());
    }
    if (request.method === "PUT" && path === "/preferences") {
      const parsed = parsePreferences(await readBody(request).catch(() => null));
      if (!parsed) return send(response, 400, { error: "Expected { order?: string[], hidden?: string[] }" });
      preferences = parsed;
      await savePreferences();
      log(`preferences: order ${preferences.order.join(", ") || "default"}; hidden ${preferences.hidden.join(", ") || "none"}`);
      void save();
      return send(response, 200, snapshot());
    }
    if (request.method === "GET" && path === "/health") return send(response, 200, { ok: true });
    if (request.method === "OPTIONS") {
      response.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, PUT",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      return response.end();
    }
    send(response, 404, { error: "Not found" });
  } catch (error) {
    send(response, 500, { error: (error as Error).message });
  }
});

await loadPreferences();
await load();
server.listen(port, host, () => log(`ousage server listening on http://${host}:${port}`));
tick();
setInterval(tick, 5_000);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close();
    void save().finally(() => process.exit(0));
  });
}
