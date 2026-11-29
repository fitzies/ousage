import { readFile, access } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { join, delimiter } from "node:path";
import { ProviderError } from "./types.ts";

export const home = homedir();

export function envPath(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/** Parsed JSON, or undefined when the file is missing or unreadable. */
export async function readJSON(path: string): Promise<any> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return undefined;
  }
}

export async function readText(path: string): Promise<string | undefined> {
  try {
    const text = (await readFile(path, "utf8")).trim();
    return text || undefined;
  } catch {
    return undefined;
  }
}

/** The first executable named `name` in `extra` or `$PATH`. */
export async function findExecutable(name: string, extra: string[] = []): Promise<string | undefined> {
  const dirs = [...extra, ...(process.env.PATH ?? "").split(delimiter).filter(Boolean)];
  for (const dir of dirs) {
    const candidate = join(dir, name);
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return undefined;
}

export type HTTPResult = { status: number; body: any; text: string; headers: Headers };

/** GET with a timeout. Network failures become a ProviderError. */
export async function getJSON(url: string, headers: Record<string, string>, label: string): Promise<HTTPResult> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json", ...headers },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new ProviderError(`${label} could not be reached (${(error as Error).message}).`);
  }

  const text = await response.text();
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {}
  return { status: response.status, body, text, headers: response.headers };
}

/** `Retry-After` in milliseconds (seconds or an HTTP date), or `fallbackMs` when it's missing. */
export function retryAfterMs(headers: Headers, fallbackMs: number): number {
  const value = headers.get("retry-after")?.trim();
  if (!value) return fallbackMs;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? fallbackMs : Math.max(0, date - Date.now());
}

export function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, value));
}

export function isoFromSeconds(value: unknown): string | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? new Date(value * 1000).toISOString()
    : null;
}

export function isoFromString(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** "max_20x" → "Max 20x". */
export function titleCase(value: string): string {
  return value
    .replace(/_/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}
