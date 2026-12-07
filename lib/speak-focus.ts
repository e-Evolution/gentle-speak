/**
 * Copyright (C) 2026, e-Evolution Consultants S.A. , http://www.e-evolution.com
 * SPDX-License-Identifier: MIT
 * This program is free software: you can redistribute it and/or modify it
 * under the terms of the MIT License. See the LICENSE file in the root of
 * this project for the full license text.
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * MIT License for more details.
 * Email: victor.perez@e-evolution.com, http://www.e-evolution.com , http://github.com/e-Evolution
 * Created by victor.perez@e-evolution.com , www.e-evolution.com
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Focus probe, frontmost-app reader, latest-only deferral and project prefix. The frontmost-terminal check
 * is injected (the terminal bundle id lives in speak-clipboard).
 */
export type FocusState = 'focused' | 'unfocused' | 'unknown';

export type HerdrExec = (file: string, args: string[], opts: { timeoutMs: number }) => Promise<string>;

export const defaultHerdrExec: HerdrExec = (file, args, { timeoutMs }) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, encoding: 'utf8', windowsHide: true }, (err, stdout) =>
      err ? reject(err) : resolve(String(stdout)));
  });

export interface ProbeHerdrOptions {
  env: Record<string, string | undefined>;
  exec?: HerdrExec;
  timeoutMs: number;
}

/** An env-provided binary is executed only when it is an absolute path with basename `herdr` to an existing executable regular file. */
const herdrBinary = (value: string | undefined): string => {
  if (!value || !path.isAbsolute(value) || path.basename(value) !== 'herdr' || path.normalize(value) !== value) return 'herdr';
  try {
    if (!fs.statSync(value).isFile()) return 'herdr';
    fs.accessSync(value, fs.constants.X_OK);
    return value;
  } catch { return 'herdr'; }
};

/** Bundle id of the frontmost macOS app through JXA (no System Events permission); undefined when unreadable. */
export const FRONTMOST_SCRIPT = "ObjC.import('AppKit'); $.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier.js";
export async function readFrontmostBundleId(opts: { exec?: HerdrExec; timeoutMs: number }): Promise<string | undefined> {
  const exec = opts.exec ?? defaultHerdrExec;
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('frontmost read timed out')), opts.timeoutMs); timer.unref?.(); });
    const out = (await Promise.race([exec('osascript', ['-l', 'JavaScript', '-e', FRONTMOST_SCRIPT], { timeoutMs: opts.timeoutMs }), timeout])).trim();
    return /^[\w.-]{1,255}$/.test(out) ? out : undefined;
  } catch { return undefined; } finally { if (timer) clearTimeout(timer); }
}

// ============================================================================
// GPUI Focus Probe
// ============================================================================

export interface ProbeGpuiFocusOptions {
  /** Path to the GPUI instance.json file */
  instancePath: string;
  /** Path to this session's .jsonl file (Pi's session manager, or the PI_SESSION_FILE override) */
  sessionFile: string;
  /** Answer `unfocused` (never speaks) for a session that no tab holds in a readable file; default is `unknown`. */
  hideUnlisted?: boolean;
  /** Timeout for file reads (default 100ms since it's local fs) */
  timeoutMs?: number;
  /** Optional: inject fs.readFileSync for testing */
  readFileSync?: (path: string, encoding: 'utf8') => string;
}

/**
 * Check if this session's tab is focused in GPUI Desktop.
 * 
 * Reads workspaces.json and checks:
 * 1. If the current workspace contains a tab with this session
 * 2. If that tab is the active_tab in its workspace
 * 3. If that workspace is the current workspace
 * 
 * @returns 'focused' if this session's tab is active, 'unfocused' if not, 'unknown' on error
 */
export function probeGpuiFocus(opts: ProbeGpuiFocusOptions): FocusState {
  const { instancePath, sessionFile } = opts;
  const readFile = opts.readFileSync ?? fs.readFileSync;

  if (!sessionFile) return 'unknown';

  try {
    // workspaces.json is in the same directory as instance.json
    const workspacesPath = path.join(path.dirname(instancePath), 'workspaces.json');
    const data = JSON.parse(readFile(workspacesPath, 'utf8')) as {
      current?: number;
      workspaces?: Array<{ tabs?: Array<{ layout?: unknown; focused?: number }>; active_tab?: number }>;
    };

    if (!Array.isArray(data.workspaces) || typeof data.current !== 'number') return 'unknown';

    for (let wsIndex = 0; wsIndex < data.workspaces.length; wsIndex++) {
      const workspace = data.workspaces[wsIndex];
      if (!Array.isArray(workspace?.tabs)) continue;

      for (let tabIndex = 0; tabIndex < workspace.tabs.length; tabIndex++) {
        const tab = workspace.tabs[tabIndex];
        // A tab is one leaf or a tree of split panes; `focused` is the index of the focused pane in reading order.
        const panes = gpuiLeaves(tab?.layout);
        const pane = panes.findIndex(leaf => leaf.session === sessionFile);
        if (pane < 0) continue;
        const focusedPane = panes.length > 1 ? (typeof tab.focused === 'number' ? tab.focused : 0) : 0;
        const focused = workspace.active_tab === tabIndex && data.current === wsIndex && pane === focusedPane;
        return focused ? 'focused' : 'unfocused';
      }
    }

    // A readable file that holds no tab for this session: a conversation the user never sees.
    return opts.hideUnlisted ? 'unfocused' : 'unknown';
  } catch {
    return 'unknown';
  }
}

/** The leaves of a tab layout in reading order (a plain leaf, or any nesting of split nodes). */
function gpuiLeaves(layout: unknown, out: Array<{ session?: string }> = []): Array<{ session?: string }> {
  if (!layout || typeof layout !== 'object' || out.length > 64) return out;
  const node = layout as Record<string, unknown>;
  if (node.leaf && typeof node.leaf === 'object') { out.push(node.leaf as { session?: string }); return out; }
  for (const child of Object.values(node)) {
    if (Array.isArray(child)) child.forEach(c => gpuiLeaves(c, out));
    else gpuiLeaves(child, out);
  }
  return out;
}

// ============================================================================
// Rex Focus Probe
// ============================================================================

export interface ProbeRexFocusOptions {
  /** The block ID from REX_BLOCK */
  blockId: string;
  /** The server address from REX_SERVER */
  server?: string;
  /** Command executor (defaults to execFile) */
  exec?: HerdrExec;
  /** Timeout for the rex CLI call */
  timeoutMs: number;
}

/**
 * Check if this Rex block is focused.
 * 
 * Calls `rex block get <block-id> --json` and checks the focus state.
 * 
 * @see https://www.superlogical.com/rex/docs/automate/cli
 * @returns 'focused' if this block is focused, 'unfocused' if not, 'unknown' on error
 */
export async function probeRexFocus(opts: ProbeRexFocusOptions): Promise<FocusState> {
  const { blockId, server, timeoutMs } = opts;
  const exec = opts.exec ?? defaultHerdrExec;
  
  if (!blockId) return 'unknown';
  
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('rex probe timed out')), timeoutMs);
      timer.unref?.();
    });
    
    // Build args: rex block get <id> --json [--server <addr>]
    const args = ['block', 'get', blockId, '--json'];
    if (server) args.push('--server', server);
    
    const out = await Promise.race([exec('rex', args, { timeoutMs }), timeout]);
    const data = JSON.parse(out) as { focused?: boolean; result?: { block?: { focused?: boolean } } };
    
    // Rex may return { focused: bool } or { result: { block: { focused: bool } } }
    const focused = data?.focused ?? data?.result?.block?.focused;
    return focused === true ? 'focused' : focused === false ? 'unfocused' : 'unknown';
  } catch {
    return 'unknown';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ============================================================================
// Herdr Focus Probe
// ============================================================================

/** `herdr pane get $HERDR_PANE_ID` → `result.pane.focused`. Anything unexpected is `unknown`. */
export async function probeHerdrFocus(opts: ProbeHerdrOptions): Promise<FocusState> {
  const { env, timeoutMs } = opts;
  if (env.HERDR_ENV !== '1' || !env.HERDR_PANE_ID) return 'unknown';
  const exec = opts.exec ?? defaultHerdrExec;
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('herdr probe timed out')), timeoutMs);
      timer.unref?.();
    });
    const out = await Promise.race([exec(herdrBinary(env.HERDR_BIN_PATH), ['pane', 'get', env.HERDR_PANE_ID], { timeoutMs }), timeout]);
    const focused = (JSON.parse(out) as any)?.result?.pane?.focused;
    return focused === true ? 'focused' : focused === false ? 'unfocused' : 'unknown';
  } catch {
    return 'unknown';
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface FocusCheckOptions {
  probeHerdr: () => Promise<FocusState>;
  /** undefined (or a throw) means the terminal or the frontmost app cannot be identified. */
  isTerminalFrontmost: () => Promise<boolean | undefined>;
  /** Bound for each probe; a probe that does not settle in time counts as unknown. Default 700 ms. */
  timeoutMs?: number;
  /** The terminal's own focus reports. Once a real focus event arrived, its state decides alone; typing-implied focus is the last resort. */
  terminal?: { state(): FocusState; hasEvents(): boolean };
  /** `process.platform` of the session. Only macOS has the frontmost check; elsewhere a known Herdr answer stands alone. Default `darwin`. */
  platform?: string;
}

/** Settles with `fallback` when `make()` throws, rejects or does not settle within `ms`. */
function bounded<T>(make: () => Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>(resolve => {
    const timer = setTimeout(() => resolve(fallback), ms);
    timer.unref?.();
    let p: Promise<T>;
    try { p = make(); } catch { clearTimeout(timer); resolve(fallback); return; }
    p.then(v => { clearTimeout(timer); resolve(v); }, () => { clearTimeout(timer); resolve(fallback); });
  });
}

/**
 * Order: terminal focus events when any arrived (authoritative); else Herdr; else, on macOS, the frontmost app refines a focused Herdr;
 * else typing-implied focus; else unknown. Focused only when the terminal is frontmost and Herdr says focused on macOS; unknown follows an unknown
 * Herdr or an unidentifiable frontmost app. Both probes run at once, each bounded by `timeoutMs`; a prompt `unfocused` from Herdr decides alone.
 * Off macOS the frontmost probe never runs and a known Herdr answer is used as is.
 */
export function createFocusCheck(opts: FocusCheckOptions): () => Promise<FocusState> {
  const ms = opts.timeoutMs ?? 700;
  const mac = (opts.platform ?? 'darwin') === 'darwin';
  const typed = (): FocusState => { try { return opts.terminal?.state() === 'focused' ? 'focused' : 'unknown'; } catch { return 'unknown'; } };
  return async () => {
    try { if (opts.terminal?.hasEvents()) return opts.terminal.state(); } catch { /* fall through to the other sources */ }
    const herdrP = bounded(opts.probeHerdr, ms, 'unknown' as FocusState);
    const frontP = mac ? bounded(opts.isTerminalFrontmost, ms, undefined as boolean | undefined) : undefined;
    const herdr = await herdrP;
    if (herdr === 'unknown') return typed();
    if (herdr === 'unfocused') return 'unfocused';
    if (!frontP) return 'focused';
    const front = await frontP;
    return front === undefined ? typed() : front ? 'focused' : 'unfocused';
  };
}

/** `"<basename>: <text>"` for speech whose focus is unknown. */
export function projectPrefix(cwd: string, text: string): string {
  return `${path.basename(cwd.replace(/[\\/]+$/, ''))}: ${text}`;
}

export interface DeliveryOptions { prefixProject?: boolean }

export interface LatestOnlyDeferralOptions<T> {
  checkFocus: () => Promise<FocusState>;
  pollMs: number;
  onReady: (item: T, opts?: DeliveryOptions) => unknown;
}

export interface LatestOnlyDeferral<T> {
  offer(item: T): Promise<void>;
  clear(): void;
  /** Re-checks the pending item now (a focus event arrived); no-op when nothing is pending. The poll stays as the fallback. */
  wake(): Promise<void>;
  dispose(): void;
}

export function createLatestOnlyDeferral<T>(opts: LatestOnlyDeferralOptions<T>): LatestOnlyDeferral<T> {
  let pending: { item: T } | undefined;
  let timer: NodeJS.Timeout | undefined;
  let busy = false;
  let rerun = false;
  let disposed = false;

  const stop = () => { if (timer) { clearInterval(timer); timer = undefined; } };
  const state = async (): Promise<FocusState> => { try { return await opts.checkFocus(); } catch { return 'unknown'; } };
  const settle = async (entry: { item: T }): Promise<void> => {
    const focus = await state();
    if (disposed || pending !== entry) return; // replaced, cleared or disposed while checking
    if (focus === 'unfocused') return;
    pending = undefined;
    stop();
    opts.onReady(entry.item, focus === 'unknown' ? { prefixProject: true } : undefined);
  };
  const tick = async () => {
    if (busy || !pending) return;
    busy = true;
    try { await settle(pending); } catch { /* a failing delivery never becomes an unhandled rejection; the item is already out of the queue */ } finally { busy = false; if (rerun) { rerun = false; void tick(); } }
  };

  return {
    async offer(item) {
      if (disposed) return;
      const entry = { item };
      pending = entry;
      await settle(entry);
      if (!disposed && pending === entry && !timer) {
        timer = setInterval(() => { void tick(); }, opts.pollMs);
        timer.unref?.();
      }
    },
    async wake() {
      if (disposed || !pending) return;
      if (busy) { rerun = true; return; }
      await tick();
    },
    clear() { pending = undefined; stop(); },
    dispose() { disposed = true; pending = undefined; stop(); },
  };
}

// ============================================================================
// Universal Focus Check
// ============================================================================

import type { InteractiveHost } from './speak-host.ts';

export interface UniversalFocusCheckOptions {
  /** The detected interactive host */
  host: InteractiveHost;
  /** Environment variables */
  env: Record<string, string | undefined>;
  /** Timeout for each probe (default 700ms) */
  timeoutMs?: number;
  /** Command executor for CLI-based probes */
  exec?: HerdrExec;
  /** File reader for GPUI (defaults to fs.readFileSync) */
  readFileSync?: (path: string, encoding: 'utf8') => string;
  /** Terminal focus events (for TUI) */
  terminal?: { state(): FocusState; hasEvents(): boolean };
  /** Frontmost app check (for TUI on macOS) */
  isTerminalFrontmost?: () => Promise<boolean | undefined>;
  /** Platform (default 'darwin') */
  platform?: string;
}

/**
 * Create a universal focus check based on the detected host type.
 * 
 * This is the universal replacement for createFocusCheck() that handles
 * all supported hosts: TUI, Dot, GPUI, Rex, and Herdr.
 * 
 * @param opts Options including the detected host and probing dependencies
 * @returns A function that checks focus state for this session
 */
export function createUniversalFocusCheck(opts: UniversalFocusCheckOptions): () => Promise<FocusState> {
  const { host, env } = opts;
  const ms = opts.timeoutMs ?? 700;
  const exec = opts.exec ?? defaultHerdrExec;
  const readFile = opts.readFileSync ?? fs.readFileSync;
  
  switch (host.type) {
    case 'tui': {
      // TUI uses the existing focus check logic
      const terminal = opts.terminal;
      const mac = (opts.platform ?? 'darwin') === 'darwin';
      const typed = (): FocusState => {
        try { return terminal?.state() === 'focused' ? 'focused' : 'unknown'; } catch { return 'unknown'; }
      };
      
      return async () => {
        // Terminal focus events are authoritative when present
        try { if (terminal?.hasEvents()) return terminal.state(); } catch { /* fall through */ }
        
        // Try Herdr if available
        if (env.HERDR_ENV === '1' && env.HERDR_PANE_ID) {
          const herdr = await bounded(
            () => probeHerdrFocus({ env, exec, timeoutMs: ms }),
            ms,
            'unknown' as FocusState
          );
          if (herdr === 'unfocused') return 'unfocused';
          if (herdr === 'focused' && !mac) return 'focused';
          if (herdr === 'focused' && mac && opts.isTerminalFrontmost) {
            const front = await bounded(opts.isTerminalFrontmost, ms, undefined);
            return front === undefined ? typed() : front ? 'focused' : 'unfocused';
          }
        }
        
        // macOS frontmost check fallback
        if (mac && opts.isTerminalFrontmost) {
          const front = await bounded(opts.isTerminalFrontmost, ms, undefined);
          if (front !== undefined) return front ? 'focused' : 'unfocused';
        }
        
        return typed();
      };
    }
    
    case 'dot':
      // Dot speaks immediately without focus check
      return async () => 'focused';
    
    case 'gpui':
      // GPUI reads workspaces.json
      return async () => probeGpuiFocus({
        instancePath: host.instancePath,
        sessionFile: host.sessionFile,
        hideUnlisted: true,
        timeoutMs: ms,
        readFileSync: readFile,
      });
    
    case 'rex':
      // Rex uses the CLI
      return async () => bounded(
        () => probeRexFocus({
          blockId: host.blockId,
          server: host.server,
          exec,
          timeoutMs: ms,
        }),
        ms,
        'unknown' as FocusState
      );
    
    case 'herdr':
      // Herdr uses its existing probe
      return async () => bounded(
        () => probeHerdrFocus({
          env: { HERDR_ENV: '1', HERDR_PANE_ID: host.paneId, HERDR_BIN_PATH: host.binPath },
          exec,
          timeoutMs: ms,
        }),
        ms,
        'unknown' as FocusState
      );
    
    case 'unknown':
    default:
      // Unknown hosts cannot determine focus
      return async () => 'unknown';
  }
}
