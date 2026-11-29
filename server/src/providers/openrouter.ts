import { join } from "node:path";
import { ProviderError, type Provider } from "../types.ts";
import { envPath, getJSON, home, readJSON, readText } from "../util.ts";
import { authFileKey, openCodeDataDir } from "./opencode.ts";

type OpenRouterLogin = { key: string };

/** OpenRouter's remaining credit. */
export const openrouter: Provider<OpenRouterLogin> = {
  id: "openrouter",
  name: "OpenRouter",
  intervalMs: 10 * 60_000,

  async detect() {
    const fromEnv = envPath("OPENROUTER_API_KEY");
    if (fromEnv) return { login: { key: fromEnv }, source: "OPENROUTER_API_KEY" };

    const fromFile = await readText(join(home, ".config/openrouter/api_key"));
    if (fromFile) return { login: { key: fromFile }, source: "~/.config/openrouter/api_key" };

    const fromOpenCode = authFileKey((await readJSON(join(openCodeDataDir(), "auth.json")))?.openrouter);
    if (fromOpenCode) return { login: { key: fromOpenCode }, source: "OpenCode login" };
    return null;
  },

  async fetch({ key }) {
    const { status, body } = await getJSON("https://openrouter.ai/api/v1/credits", { Authorization: `Bearer ${key}` }, "OpenRouter");
    if (status === 401) throw new ProviderError("OpenRouter rejected the API key.");
    if (status === 403) throw new ProviderError("OpenRouter needs a management key to show the balance.");
    if (status < 200 || status >= 300) throw new ProviderError(`OpenRouter request failed (HTTP ${status}).`);

    const total = body?.data?.total_credits;
    const used = body?.data?.total_usage;
    if (typeof total !== "number" || typeof used !== "number") {
      throw new ProviderError("OpenRouter returned credits in an unexpected format.");
    }
    return { plan: null, windows: [], balance: { amount: Math.round((total - used) * 100) / 100, currency: "USD" } };
  },
};
