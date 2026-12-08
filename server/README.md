# ousage server

Runs on forge. Gets usage from each provider with the logins on forge and serves one JSON snapshot. The Mac app, the iPhone app and the widget all read this snapshot.

Node 24, no runtime dependencies. Node runs the TypeScript directly.

## Providers

A provider appears only when the server finds a way to read it. The server checks again on every poll, so a new login appears within a minute.

| Provider | Found when forge has | Every |
| --- | --- | --- |
| Claude | `~/.claude/.credentials.json` (Claude Code login) | 2 min |
| Codex | the `codex` CLI, or `~/.codex/auth.json` | 2 min |
| Antigravity | the `agy` CLI, signed in (reads `agy usage --json`) | 5 min |
| OpenCode Go | a Go key in OpenCode's `auth.json` or `opencode.db`. A general key that has no Go usage is hidden | 5 min |
| OpenRouter | `OPENROUTER_API_KEY`, `~/.config/openrouter/api_key`, or OpenCode's `openrouter` key | 10 min |

The server only reads logins. It never refreshes a token, so the CLIs stay signed in.

When a fetch fails, the provider keeps its last values, and `error` says why they aren't updating.

## API

- `GET /usage` returns the snapshot (see `src/types.ts`). Window ids are the same for every provider: `five_hour`, `weekly`, `monthly`, or `weekly_<model>`. Each window has a `label` ("5-hour") and a `shortLabel` ("5h").
- `POST /refresh` fetches every provider not fetched in the last 30 seconds, then returns the snapshot.
- `PUT /preferences` with `{ "order": [...], "hidden": [...] }` (provider ids, either key optional) sets the order and hidden providers for every app, then returns the snapshot. Saved in `~/.local/state/ousage/preferences.json`. Providers come back in this order, each with `hidden: true` or `false`.
- `GET /health`

Windows whose reset time has passed are shown at 0%.

## Run

```sh
npm start                 # http://127.0.0.1:8741
npm install && npm run typecheck
```

Settings: `OUSAGE_HOST` (default `127.0.0.1`), `OUSAGE_PORT` (default `8741`). The last snapshot is saved to `~/.local/state/ousage/snapshot.json`, so it's served straight after a restart.

## Install on forge

```sh
mkdir -p ~/.config/systemd/user
cp ousage-server.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now ousage-server
journalctl --user -u ousage-server -f

# Tailnet only (not public): https://forge.tail927e86.ts.net:8740/usage
tailscale serve --bg --https=8740 http://127.0.0.1:8741
```

The unit runs `~/code/ousage/server`.
