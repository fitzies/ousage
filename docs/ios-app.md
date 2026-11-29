# ousage for iPhone

An iPhone app and home screen widget that show the same usage as the Mac app.

## How it works

```
forge: ousage server ── fetches usage with forge's logins ── GET /usage (JSON)
                                                                │
        Mac menu bar app ◄──────────────────────────────────────┤
        iPhone app + widget ◄───────────────────────────────────┘
```

- The usage server on forge ([server/](../server)) fetches every provider and serves one snapshot. See [server/README.md](../server/README.md).
- A provider appears only when forge has a login for it. The apps show whatever the snapshot contains.
- The Mac app doesn't fetch usage itself. It reads the snapshot like the phone does, so every device shows the same numbers.

## Reaching the server

**Now:** tailnet only, through `tailscale serve`: `https://forge.tail927e86.ts.net:8740/usage`. The phone must have Tailscale connected to refresh. Without it, the app and widget show the last snapshot they saved.

**Later:** forge also pushes each snapshot to a Convex project, so the phone and widget work without Tailscale. The snapshot format stays the same, so the apps only change where they read it from.

## Keeping the widget current

iOS decides how often a widget refreshes in the background (roughly every 15–60 minutes). Ways to update it sooner:

| Method | How |
| --- | --- |
| Open the app / pull to refresh | `POST /refresh`, then reload the widget |
| Refresh button on the widget | Interactive widget button (iOS 17+) |
| Push when usage changes | Later, through Convex |

The widget shows "updated X ago" and counts down to reset times on the device, so it stays useful between refreshes. A window whose reset time has passed shows 0%.

## To decide

- [ ] Widget sizes: small, medium, Lock Screen?
- [ ] Minimum iOS version (the widget refresh button needs iOS 17+).
