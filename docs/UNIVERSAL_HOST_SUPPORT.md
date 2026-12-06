# Universal Interactive Host Support for gentle-speak

## Overview

This document proposes extending gentle-speak to support any interactive Pi host, not just Terminal TUI and Gentle Dot. The goal is a **universal detection system** that works with:

- ✅ **Terminal TUI** (current) - `ctx.mode === 'tui'`
- ✅ **Gentle Dot** (current) - `ctx.mode === 'rpc' && isDotEngine()`
- 🆕 **Gentle Shell GPUI** (desktop app)
- 🆕 **Rex** (terminal multiplexer for agents)
- 🆕 **Herdr** (pane management)
- 🆕 **Any future interactive host**

## Current Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    Pi Sessions                               │
├─────────────────┬───────────────────────────────────────────┤
│  Terminal TUI   │        Gentle Dot (RPC)                   │
│  ctx.mode=tui   │        ctx.mode=rpc + isDotEngine()       │
│       ✓         │              ✓                            │
└────────┬────────┴──────────────┬────────────────────────────┘
         │                       │
         ▼                       ▼
┌─────────────────────────────────────────────────────────────┐
│              gentle-speak extension                          │
│  speaker(ctx) = parent(ctx) || dotSession(ctx)              │
└─────────────────────────────────────────────────────────────┘
```

### Current Detection Logic (`extensions/gentle-speak.ts`)

```typescript
// Line 196: Terminal TUI only
const parent = (ctx) => 
  ctx.mode === 'tui' && 
  ctx.sessionManager.getHeader()?.type === 'session' && 
  !ctx.sessionManager.getHeader()?.parentSession;

// Line 201: Gentle Dot RPC only  
const dotSession = (ctx) => 
  ctx.mode === 'rpc' && 
  ctx.sessionManager.getHeader()?.type === 'session' && 
  !ctx.sessionManager.getHeader()?.parentSession && 
  isDotEngine();

// Line 204: Who can speak
const speaker = (ctx) => parent(ctx) || dotSession(ctx);
```

## Problem

Sessions running in **Gentle Shell GPUI** (desktop app) or **Rex** cannot speak because:

1. GPUI sessions have `TERM=dumb` and no TTY
2. `ctx.mode` is not `'tui'` for desktop sessions
3. No detection exists for Rex or Herdr as primary hosts

## Proposed Solution: Universal Interactive Host Detection

### Environment Variables by Host

| Host | Key Variables | Focus Detection |
|------|--------------|-----------------|
| **Terminal TUI** | `TERM` ≠ dumb, TTY present | Terminal ESC[I/O events |
| **Gentle Dot** | `GENTLE_SPEAK_DOT=1` or agent dir match | None (speaks immediately) |
| **GPUI Desktop** | `GENTLE_SHELL_GPUI_INSTANCE` | Read `workspaces.json` |
| **Rex** | `REX_BLOCK`, `REX_SERVER` | `rex block get` or Lua API |
| **Herdr** | `HERDR_ENV=1`, `HERDR_PANE_ID` | `herdr pane get` |

### New Detection Functions

```typescript
// lib/speak-host.ts (NEW FILE)

export type InteractiveHost = 
  | { type: 'tui'; focusSource: 'terminal-events' | 'frontmost' | 'typing' }
  | { type: 'dot'; focusSource: 'none' }
  | { type: 'gpui'; instancePath: string; focusSource: 'workspaces' }
  | { type: 'rex'; blockId: string; server: string; focusSource: 'rex-api' }
  | { type: 'herdr'; paneId: string; focusSource: 'herdr-api' }
  | { type: 'unknown' };

export interface HostDetectionOptions {
  env: Record<string, string | undefined>;
  ctx: ExtensionContext;
  dotIo?: DotIo;
}

/**
 * Detects the interactive host type. Order matters:
 * 1. TUI mode takes precedence (explicit terminal)
 * 2. Dot engine (RPC session in Dot's home)
 * 3. GPUI desktop (has instance file)
 * 4. Rex (has session ID)
 * 5. Herdr (has pane ID)
 */
export function detectInteractiveHost(opts: HostDetectionOptions): InteractiveHost {
  const { env, ctx, dotIo } = opts;
  const header = ctx.sessionManager.getHeader();
  const isRootSession = header?.type === 'session' && !header?.parentSession;
  
  if (!isRootSession) return { type: 'unknown' };

  // 1. Terminal TUI (current behavior)
  if (ctx.mode === 'tui') {
    return { type: 'tui', focusSource: 'terminal-events' };
  }

  // 2. Gentle Dot engine
  if (ctx.mode === 'rpc' && isDotEngine(dotIo)) {
    return { type: 'dot', focusSource: 'none' };
  }

  // 3. GPUI Desktop app
  const gpuiInstance = env.GENTLE_SHELL_GPUI_INSTANCE;
  if (gpuiInstance && existsSync(gpuiInstance)) {
    return { type: 'gpui', instancePath: gpuiInstance, focusSource: 'workspaces' };
  }

  // 4. Rex terminal multiplexer (superlogical.com/rex)
  const rexBlock = env.REX_BLOCK;
  const rexServer = env.REX_SERVER;
  if (rexBlock && rexServer) {
    return { type: 'rex', blockId: rexBlock, server: rexServer, focusSource: 'rex-api' };
  }

  // 5. Herdr pane management
  if (env.HERDR_ENV === '1' && env.HERDR_PANE_ID) {
    return { type: 'herdr', paneId: env.HERDR_PANE_ID, focusSource: 'herdr-api' };
  }

  return { type: 'unknown' };
}

/**
 * Returns true if this session can speak.
 * Universal replacement for the current `speaker()` function.
 */
export function canSpeak(opts: HostDetectionOptions): boolean {
  const host = detectInteractiveHost(opts);
  return host.type !== 'unknown';
}
```

### Focus Detection by Host

```typescript
// lib/speak-focus.ts (EXTEND)

export interface UniversalFocusOptions {
  host: InteractiveHost;
  env: Record<string, string | undefined>;
  // Existing options...
  probeHerdr: () => Promise<FocusState>;
  isTerminalFrontmost: () => Promise<boolean | undefined>;
  terminal?: { state(): FocusState; hasEvents(): boolean };
}

/**
 * GPUI focus: read workspaces.json and check if this session's tab is focused
 */
export async function probeGpuiFocus(opts: { 
  instancePath: string; 
  sessionFile: string;
  timeoutMs: number;
}): Promise<FocusState> {
  try {
    const workspacesPath = join(dirname(opts.instancePath), 'workspaces.json');
    const data = JSON.parse(readFileSync(workspacesPath, 'utf8'));
    
    // Find the workspace containing this session
    for (const workspace of data.workspaces ?? []) {
      for (const tab of workspace.tabs ?? []) {
        const session = tab.layout?.leaf?.session;
        if (session === opts.sessionFile) {
          // Check if this tab is focused in its workspace
          const tabIndex = workspace.tabs.indexOf(tab);
          const isActiveTab = workspace.active_tab === tabIndex;
          const isCurrentWorkspace = data.current === data.workspaces.indexOf(workspace);
          return isActiveTab && isCurrentWorkspace ? 'focused' : 'unfocused';
        }
      }
    }
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Rex focus: query rex CLI for block focus state
 * Rex sets REX_BLOCK and REX_SERVER in every terminal
 * See: https://www.superlogical.com/rex/docs/automate/cli
 */
export async function probeRexFocus(opts: {
  blockId: string;
  server?: string;
  exec?: HerdrExec;
  timeoutMs: number;
}): Promise<FocusState> {
  const exec = opts.exec ?? defaultHerdrExec;
  try {
    // rex block get <block-id> --json
    // The block info includes focus state
    const args = ['block', 'get', opts.blockId, '--json'];
    if (opts.server) args.push('--server', opts.server);
    
    const out = await exec('rex', args, { timeoutMs: opts.timeoutMs });
    const data = JSON.parse(out);
    // Rex returns block info with focus state
    return data?.focused === true ? 'focused' : 
           data?.focused === false ? 'unfocused' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Universal focus check that delegates to the right source based on host type
 */
export function createUniversalFocusCheck(opts: UniversalFocusOptions): () => Promise<FocusState> {
  const { host } = opts;
  
  switch (host.type) {
    case 'tui':
      // Use existing terminal focus logic
      return createFocusCheck(opts);
    
    case 'dot':
      // Dot speaks immediately without focus check
      return async () => 'focused';
    
    case 'gpui':
      return async () => probeGpuiFocus({
        instancePath: host.instancePath,
        sessionFile: process.env.PI_SESSION_FILE ?? '',
        timeoutMs: opts.timeoutMs ?? 700,
      });
    
    case 'rex':
      return async () => probeRexFocus({
        blockId: host.blockId,
        server: host.server,
        timeoutMs: opts.timeoutMs ?? 700,
      });
    
    case 'herdr':
      return () => probeHerdrFocus({
        env: opts.env,
        timeoutMs: opts.timeoutMs ?? 700,
      });
    
    default:
      return async () => 'unknown';
  }
}
```

## Migration Path

### Phase 1: Add Universal Detection (non-breaking)

1. Create `lib/speak-host.ts` with `detectInteractiveHost()` and `canSpeak()`
2. Add `probeGpuiFocus()` and `probeRexFocus()` to `lib/speak-focus.ts`
3. Keep existing `parent()` and `dotSession()` functions

### Phase 2: Integrate in Extension

```typescript
// extensions/gentle-speak.ts

// OLD
const speaker = (ctx: ExtensionContext) => parent(ctx) || dotSession(ctx);

// NEW
const speaker = (ctx: ExtensionContext) => canSpeak({ 
  env: deps.env, 
  ctx, 
  dotIo 
});
```

### Phase 3: Universal Focus

Replace host-specific focus checks with `createUniversalFocusCheck()`.

## Configuration

Add settings for new hosts:

```typescript
// lib/speak-settings.ts

interface SpeakSettings {
  // ... existing
  
  /** Enable speech in GPUI desktop app (default: true) */
  gpuiSpeech?: boolean;
  
  /** Enable speech in Rex sessions (default: true) */
  rexSpeech?: boolean;
  
  /** Enable speech in Herdr panes (default: true) */
  herdrSpeech?: boolean;
}
```

## Testing

### Environment Mocks

```typescript
// tests/speak-host.test.ts

test('detects GPUI desktop', () => {
  const host = detectInteractiveHost({
    env: { GENTLE_SHELL_GPUI_INSTANCE: '/path/to/instance.json' },
    ctx: mockRpcContext(),
  });
  expect(host.type).toBe('gpui');
});

test('detects Rex session', () => {
  const host = detectInteractiveHost({
    env: { REX_SESSION_ID: 'abc123' },
    ctx: mockRpcContext(),
  });
  expect(host.type).toBe('rex');
});
```

## Implementation Status

### Completed
- ✅ `lib/speak-host.ts` - Universal host detection with types and guards
- ✅ `lib/speak-focus.ts` - Focus probes for GPUI, Rex, Herdr
- ✅ `extensions/gentle-speak.ts` - Integrated universal speaker detection
- ✅ `lib/speak-settings.ts` - New settings: gpuiSpeech, rexSpeech, herdrSpeech
- ✅ 50 unit tests passing

### Environment Variables Reference

| Variable | Host | Description |
|----------|------|-------------|
| `GENTLE_SHELL_GPUI_INSTANCE` | GPUI | Path to instance.json |
| `PI_SESSION_FILE` | GPUI | Session file path for tab matching |
| `REX_BLOCK` | Rex | Terminal block ID |
| `REX_SERVER` | Rex | Server address |
| `HERDR_ENV` | Herdr | Set to "1" when in Herdr |
| `HERDR_PANE_ID` | Herdr | Pane ID for focus check |
| `HERDR_BIN_PATH` | Herdr | Optional herdr binary path |

## Open Questions

1. ~~**Rex API**~~: Confirmed - Rex uses `REX_BLOCK` and `REX_SERVER` env vars, CLI is `rex block get <id> --json`
2. **GPUI HTTP API**: Currently using workspaces.json file read; HTTP API available via instance.json port/token for future optimization
3. **Focus polling**: Currently synchronous file read for GPUI; CLI calls for Rex/Herdr with timeout
4. **Priority**: Detection order: TUI > Dot > GPUI > Rex > Herdr (first match wins)

## References

- Current focus system: `lib/speak-focus.ts`, `lib/speak-terminal-focus.ts`
- Dot detection: `lib/speak-dot.ts`
- GPUI instance file: `~/Library/Application Support/gentle-shell-gpui/instance.json`
- GPUI workspaces: `~/Library/Application Support/gentle-shell-gpui/workspaces.json`
