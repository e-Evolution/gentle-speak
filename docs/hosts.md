---
title: Hosts
nav_order: 7
translation: es/anfitriones.md
---

# Hosts
{: .no_toc }

gentle-speak speaks in every interactive host that runs Pi for you. This page lists them, how each one is detected, and how focus decides when a result is spoken.

1. TOC
{:toc}

---

## Supported hosts

| Host | How it is detected | Focus source |
|------|--------------------|--------------|
| Terminal TUI | a root session in the interactive terminal | the terminal's focus reports, Herdr, the frontmost app, typing |
| Gentle Dot | a root RPC session in Gentle Dot's engine | none: it speaks at once |
| Gentle Shell Desktop (GPUI) | `GENTLE_SHELL_GPUI_INSTANCE` points to an existing file | the app's `workspaces.json` |
| Rex | `REX_BLOCK` and `REX_SERVER` are set | `rex block get <block> --json` |
| Herdr | `HERDR_ENV=1` and `HERDR_PANE_ID` are set | `herdr pane get <pane>` |

Detection looks at the session first. RPC, print, JSON and delegated child sessions never speak, with one exception: a root session of a host in the table. The first match wins, in this order: terminal, Gentle Dot, Gentle Shell Desktop, Rex, Herdr.

A terminal session that runs inside Herdr keeps the terminal's own focus check, which already asks Herdr; see [Usage](usage.md#focus-with-several-panes). Gentle Shell Desktop, Rex and Herdr use their own probe when the session is not a terminal TUI.

## Focus and deferral

Automatic speech and the `speak` tool follow the same rule in every host:

- **Focused**: the result is spoken at once.
- **Unfocused**: only the latest result of that session is kept, and it is spoken when you come back. It is dropped when you turn speech off, press stop, reload or shut down.
- **Unknown**: the result is spoken in order and starts with the project name, for example `my-project: …`. A probe that fails, times out (700 ms) or cannot read its state counts as unknown, so speech is never blocked or held back forever.

Gentle Dot has no focus check and speaks at once.

### Gentle Shell Desktop

gentle-speak reads `workspaces.json`, which sits next to the `instance.json` named by `GENTLE_SHELL_GPUI_INSTANCE`, and looks for the tab whose session file is this session's. Pi's session manager provides that file; `PI_SESSION_FILE`, if set, overrides it. The session is focused only when its tab is the active tab of the current workspace and, in a split tab, its pane is the focused one. A focused session speaks at once; the other tabs keep only their latest result and speak it when you enter that tab.

A session that no tab of a readable `workspaces.json` holds (for example a hidden helper session) is not a conversation you see, so it never speaks. A missing, unreadable or malformed file, or a session with no known session file, means unknown focus.

### Rex

gentle-speak runs `rex block get <block> --json --server <server>` with the values of `REX_BLOCK` and `REX_SERVER`, and reads the block's `focused` flag. If `rex` is not installed or its answer has no flag, focus is unknown.

### Herdr

gentle-speak runs `herdr pane get $HERDR_PANE_ID` and reads `result.pane.focused`. `HERDR_BIN_PATH` is honored only as an absolute path to an executable named `herdr`.

## Settings

Each host has a switch in the terminal's `speak-settings.json`; see [Configuration](configuration.md#settings).

| Key | Default | Effect |
|-----|---------|--------|
| `gpuiSpeech` | `true` | `false` keeps Gentle Shell Desktop quiet |
| `rexSpeech` | `true` | `false` keeps Rex quiet |
| `herdrSpeech` | `true` | `false` keeps Herdr quiet |

A key that is absent counts as `true`. A value that is not a boolean makes the whole settings file invalid, as for every other key. Gentle Dot has its own `dotSpeech` and its own settings file; see [Gentle Dot](gentle-dot.md).

The `enabled` switch turns automatic speech on and off; the per-host keys decide whether a host may speak at all.
