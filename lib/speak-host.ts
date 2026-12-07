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

/**
 * Universal interactive host detection for gentle-speak.
 * 
 * Supports multiple Pi host environments:
 * - Terminal TUI: Traditional terminal with ESC[I/O focus events
 * - Gentle Dot: RPC-based desktop assistant
 * - GPUI Desktop: Gentle Shell desktop app (macOS/Linux/Windows)
 * - Rex: Terminal multiplexer by Superlogical (superlogical.com/rex)
 * - Herdr: Pane management for coding agents
 * 
 * @see docs/hosts.md for the user-facing description
 */

import type { FocusState } from './speak-focus.ts';

// ============================================================================
// Interactive Host Types
// ============================================================================

/**
 * Terminal TUI host - traditional terminal with TTY
 * Detection: ctx.mode === 'tui' && parent session
 * Focus: Terminal ESC[I/O events, frontmost app check, or typing activity
 */
export interface TuiHost {
  type: 'tui';
  /** How focus is determined for this TUI session */
  focusSource: 'terminal-events' | 'frontmost' | 'typing' | 'unknown';
}

/**
 * Gentle Dot host - RPC-based desktop assistant
 * Detection: ctx.mode === 'rpc' && isDotEngine()
 * Focus: None - Dot speaks immediately without focus check
 */
export interface DotHost {
  type: 'dot';
  /** Dot always speaks immediately */
  focusSource: 'none';
}

/**
 * Gentle Shell GPUI Desktop host
 * Detection: GENTLE_SHELL_GPUI_INSTANCE env var points to instance.json
 * Focus: Read workspaces.json to check if this session's tab is focused
 * 
 * Environment variables:
 * - GENTLE_SHELL_GPUI_INSTANCE: Path to instance.json with port/token
 * - PI_SESSION_FILE: optional override of this session's .jsonl file (Pi's session manager answers otherwise)
 * - __CFBundleIdentifier: "io.github.ismaelosuna7824.gentle-shell-gpui" on macOS
 */
export interface GpuiHost {
  type: 'gpui';
  /** Path to the GPUI instance.json file */
  instancePath: string;
  /** Path to this session's file (from PI_SESSION_FILE) */
  sessionFile: string;
  /** Focus determined by reading workspaces.json */
  focusSource: 'workspaces';
}

/**
 * Rex terminal multiplexer host (superlogical.com/rex)
 * Detection: REX_BLOCK and REX_SERVER env vars are set
 * Focus: `rex block get <block-id> --json` returns focus state
 * 
 * Environment variables:
 * - REX_BLOCK: The ID of the terminal's own block
 * - REX_SERVER: The address of the server that runs the terminal
 * 
 * @see https://www.superlogical.com/rex/docs/automate/cli
 */
export interface RexHost {
  type: 'rex';
  /** The block ID from REX_BLOCK */
  blockId: string;
  /** The server address from REX_SERVER */
  server: string;
  /** Focus determined by rex CLI */
  focusSource: 'rex-api';
}

/**
 * Herdr pane management host
 * Detection: HERDR_ENV=1 and HERDR_PANE_ID are set
 * Focus: `herdr pane get <pane-id>` returns focus state (already implemented)
 * 
 * Environment variables:
 * - HERDR_ENV: Set to "1" when running inside Herdr
 * - HERDR_PANE_ID: The ID of the pane
 * - HERDR_BIN_PATH: Optional path to herdr binary
 */
export interface HerdrHost {
  type: 'herdr';
  /** The pane ID from HERDR_PANE_ID */
  paneId: string;
  /** Optional explicit path to herdr binary */
  binPath?: string;
  /** Focus determined by herdr CLI (already implemented in speak-focus.ts) */
  focusSource: 'herdr-api';
}

/**
 * Unknown or non-interactive host
 * This includes: subagents, child sessions, print mode, JSON mode, etc.
 * These sessions cannot speak.
 */
export interface UnknownHost {
  type: 'unknown';
  /** Reason why this session is not interactive */
  reason?: 'child-session' | 'print-mode' | 'json-mode' | 'rpc-non-root' | 'no-host-detected';
}

/**
 * Union type of all supported interactive hosts.
 * Use this to handle all possible host types with exhaustive checking.
 * 
 * @example
 * ```typescript
 * const host = detectInteractiveHost(opts);
 * switch (host.type) {
 *   case 'tui': // Terminal TUI
 *   case 'dot': // Gentle Dot
 *   case 'gpui': // GPUI Desktop
 *   case 'rex': // Rex terminal
 *   case 'herdr': // Herdr pane
 *   case 'unknown': // Not interactive
 * }
 * ```
 */
export type InteractiveHost = 
  | TuiHost 
  | DotHost 
  | GpuiHost 
  | RexHost 
  | HerdrHost 
  | UnknownHost;

/**
 * Type guard to check if a host is interactive (can speak)
 */
export function isInteractiveHost(host: InteractiveHost): host is Exclude<InteractiveHost, UnknownHost> {
  return host.type !== 'unknown';
}

/**
 * Type guard for TUI host
 */
export function isTuiHost(host: InteractiveHost): host is TuiHost {
  return host.type === 'tui';
}

/**
 * Type guard for Dot host
 */
export function isDotHost(host: InteractiveHost): host is DotHost {
  return host.type === 'dot';
}

/**
 * Type guard for GPUI host
 */
export function isGpuiHost(host: InteractiveHost): host is GpuiHost {
  return host.type === 'gpui';
}

/**
 * Type guard for Rex host
 */
export function isRexHost(host: InteractiveHost): host is RexHost {
  return host.type === 'rex';
}

/**
 * Type guard for Herdr host
 */
export function isHerdrHost(host: InteractiveHost): host is HerdrHost {
  return host.type === 'herdr';
}

// ============================================================================
// Host Detection Options
// ============================================================================

/**
 * Options for detecting the interactive host.
 * Minimal interface to allow injection for testing.
 */
export interface HostDetectionEnv {
  /** Environment variables (defaults to process.env) */
  env?: Record<string, string | undefined>;
  /** File existence check (defaults to fs.existsSync) */
  existsSync?: (path: string) => boolean;
}

/**
 * Context from the Pi extension system.
 * This is a minimal interface matching what gentle-speak needs.
 */
export interface HostDetectionContext {
  /** The session mode: 'tui', 'rpc', 'print', 'json' */
  mode: string;
  /** Session manager with header info */
  sessionManager: {
    getHeader(): { type?: string; parentSession?: unknown } | undefined;
    /** Pi's own session file; Gentle Shell Desktop does not export it in the environment. */
    getSessionFile?(): string | undefined;
  };
}

/**
 * Callback to check if running inside Gentle Dot.
 * This is injected to avoid circular dependency with speak-dot.ts
 */
export type IsDotEngineCheck = () => boolean;

/**
 * Full options for host detection
 */
export interface HostDetectionOptions extends HostDetectionEnv {
  /** Pi extension context */
  ctx: HostDetectionContext;
  /** Check if running in Dot engine (from speak-dot.ts) */
  isDotEngine?: IsDotEngineCheck;
}

// ============================================================================
// Exports for focus integration
// ============================================================================

/**
 * Focus source types used by the universal focus check
 */
export type FocusSourceType = InteractiveHost extends { focusSource: infer F } ? F : never;

/**
 * Map of host type to its focus check requirements
 */
export interface HostFocusConfig {
  tui: { terminalEvents: boolean; frontmostCheck: boolean; typingFallback: boolean };
  dot: { immediate: true };
  gpui: { workspacesPath: string; sessionFile: string };
  rex: { blockId: string; server: string };
  herdr: { paneId: string; binPath?: string };
  unknown: { cannotSpeak: true };
}

// ============================================================================
// Host Detection Implementation
// ============================================================================

/**
 * Default file existence check using fs.existsSync.
 * Lazy-loaded to avoid issues when fs is not available.
 */
const defaultExistsSync = (path: string): boolean => {
  try {
    // Dynamic import to avoid bundling issues
    const fs = require('node:fs');
    return fs.existsSync(path);
  } catch {
    return false;
  }
};

/**
 * Detects the interactive host type for the current session.
 * 
 * Detection order (first match wins):
 * 1. Terminal TUI - ctx.mode === 'tui' && root session
 * 2. Gentle Dot - ctx.mode === 'rpc' && isDotEngine()
 * 3. GPUI Desktop - GENTLE_SHELL_GPUI_INSTANCE exists
 * 4. Rex terminal - REX_BLOCK && REX_SERVER are set
 * 5. Herdr pane - HERDR_ENV=1 && HERDR_PANE_ID is set
 * 6. Unknown - fallback for non-interactive sessions
 * 
 * @param opts Detection options with context and environment
 * @returns The detected interactive host
 * 
 * @example
 * ```typescript
 * const host = detectInteractiveHost({
 *   ctx,
 *   isDotEngine: () => isDotEngine(dotIo),
 *   env: process.env,
 * });
 * 
 * if (isInteractiveHost(host)) {
 *   // Can speak
 * }
 * ```
 */
export function detectInteractiveHost(opts: HostDetectionOptions): InteractiveHost {
  const { ctx, isDotEngine: checkDotEngine } = opts;
  const env = opts.env ?? process.env;
  const existsSync = opts.existsSync ?? defaultExistsSync;
  
  // Get session header to check if this is a root session
  const header = ctx.sessionManager.getHeader();
  const isSession = header?.type === 'session';
  const isRootSession = isSession && !header?.parentSession;
  
  // Child sessions, print mode, and JSON mode cannot speak
  if (!isSession) {
    const mode = ctx.mode;
    if (mode === 'print') return { type: 'unknown', reason: 'print-mode' };
    if (mode === 'json') return { type: 'unknown', reason: 'json-mode' };
    return { type: 'unknown', reason: 'no-host-detected' };
  }
  
  if (!isRootSession) {
    return { type: 'unknown', reason: 'child-session' };
  }
  
  // 1. Terminal TUI (highest priority for explicit terminal mode)
  if (ctx.mode === 'tui') {
    return { type: 'tui', focusSource: 'unknown' };
  }
  
  // 2. Gentle Dot engine (RPC session in Dot's home)
  if (ctx.mode === 'rpc' && checkDotEngine?.()) {
    return { type: 'dot', focusSource: 'none' };
  }
  
  // 3. GPUI Desktop app
  const gpuiInstance = env.GENTLE_SHELL_GPUI_INSTANCE;
  // PI_SESSION_FILE stays an optional override; Pi's own session manager identifies the session otherwise.
  let ownSessionFile: string | undefined;
  try { ownSessionFile = ctx.sessionManager.getSessionFile?.(); } catch { /* unidentified */ }
  const sessionFile = env.PI_SESSION_FILE || ownSessionFile;
  if (gpuiInstance && typeof gpuiInstance === 'string' && existsSync(gpuiInstance)) {
    return {
      type: 'gpui',
      instancePath: gpuiInstance,
      sessionFile: sessionFile ?? '',
      focusSource: 'workspaces',
    };
  }
  
  // 4. Rex terminal multiplexer
  const rexBlock = env.REX_BLOCK;
  const rexServer = env.REX_SERVER;
  if (rexBlock && rexServer && typeof rexBlock === 'string' && typeof rexServer === 'string') {
    return {
      type: 'rex',
      blockId: rexBlock,
      server: rexServer,
      focusSource: 'rex-api',
    };
  }
  
  // 5. Herdr pane management
  const herdrEnv = env.HERDR_ENV;
  const herdrPaneId = env.HERDR_PANE_ID;
  if (herdrEnv === '1' && herdrPaneId && typeof herdrPaneId === 'string') {
    return {
      type: 'herdr',
      paneId: herdrPaneId,
      binPath: typeof env.HERDR_BIN_PATH === 'string' ? env.HERDR_BIN_PATH : undefined,
      focusSource: 'herdr-api',
    };
  }
  
  // 6. No interactive host detected
  return { type: 'unknown', reason: 'no-host-detected' };
}

/**
 * Returns a human-readable label for the host type.
 * Useful for the SPEAK status row and doctor output.
 */
export function hostLabel(host: InteractiveHost): string {
  switch (host.type) {
    case 'tui': return 'Terminal';
    case 'dot': return 'Gentle Dot';
    case 'gpui': return 'GPUI Desktop';
    case 'rex': return 'Rex';
    case 'herdr': return 'Herdr';
    case 'unknown': return 'No interactivo';
  }
}

/**
 * Returns the focus source description for doctor output.
 */
export function focusSourceLabel(host: InteractiveHost): string {
  if (host.type === 'unknown') return 'N/A';
  
  switch (host.focusSource) {
    case 'terminal-events': return 'eventos de terminal (ESC[I/O)';
    case 'frontmost': return 'app en primer plano';
    case 'typing': return 'actividad de teclado';
    case 'none': return 'ninguno (habla inmediatamente)';
    case 'workspaces': return 'workspaces.json';
    case 'rex-api': return 'rex block get';
    case 'herdr-api': return 'herdr pane get';
    case 'unknown': return 'desconocido';
  }
}

// ============================================================================
// canSpeak() - Universal speech eligibility check
// ============================================================================

/**
 * Settings that control speech per host type.
 * These are read from speak-settings.json.
 * Uses the same field names as SpeakSettings from speak-settings.ts.
 */
export interface HostSpeechSettings {
  /** Master switch - must be true for any speech */
  enabled: boolean;
  /** Enable speech in GPUI desktop app (default: true) */
  gpuiSpeech?: boolean;
  /** Enable speech in Rex sessions (default: true) */
  rexSpeech?: boolean;
  /** Enable speech in Herdr panes (default: true) */
  herdrSpeech?: boolean;
  /** Enable speech in Gentle Dot (uses dotSpeech from SpeakSettings) */
  dotSpeech?: boolean;
}

/**
 * Options for the canSpeak() check.
 */
export interface CanSpeakOptions extends HostDetectionOptions {
  /** Speech settings from speak-settings.json */
  settings?: HostSpeechSettings;
  /** Cached host detection result (avoids re-detection) */
  host?: InteractiveHost;
}

/**
 * Result of the canSpeak() check with details.
 */
export interface CanSpeakResult {
  /** Whether this session can speak */
  canSpeak: boolean;
  /** The detected host */
  host: InteractiveHost;
  /** Reason if canSpeak is false */
  reason?: string;
}

/**
 * Check if the current session can speak.
 * 
 * This is the universal replacement for the current `speaker()` function.
 * It detects the interactive host and checks if speech is enabled for that host.
 * 
 * @param opts Options including context, environment, and settings
 * @returns Whether this session can speak
 * 
 * @example
 * ```typescript
 * // Simple check
 * if (canSpeak({ ctx, isDotEngine })) {
 *   await speak(text);
 * }
 * 
 * // With details
 * const result = canSpeakWithDetails({ ctx, isDotEngine, settings });
 * if (!result.canSpeak) {
 *   console.log(`Cannot speak: ${result.reason}`);
 * }
 * ```
 */
export function canSpeak(opts: CanSpeakOptions): boolean {
  return canSpeakWithDetails(opts).canSpeak;
}

/**
 * Check if the current session can speak, with detailed result.
 * 
 * @param opts Options including context, environment, and settings
 * @returns Result with canSpeak flag, detected host, and reason if false
 */
export function canSpeakWithDetails(opts: CanSpeakOptions): CanSpeakResult {
  const { settings } = opts;
  
  // Detect host (use cached if provided)
  const host = opts.host ?? detectInteractiveHost(opts);
  
  // Unknown host cannot speak
  if (host.type === 'unknown') {
    return {
      canSpeak: false,
      host,
      reason: host.reason === 'child-session' 
        ? 'Las sesiones hijas no pueden hablar'
        : host.reason === 'print-mode'
        ? 'El modo print no puede hablar'
        : host.reason === 'json-mode'
        ? 'El modo JSON no puede hablar'
        : 'No se detectó un host interactivo',
    };
  }
  
  // Check master switch
  if (settings && !settings.enabled) {
    return {
      canSpeak: false,
      host,
      reason: 'Speech está deshabilitado',
    };
  }
  
  // Check per-host settings
  switch (host.type) {
    case 'tui':
    case 'dot':
      // TUI and Dot are always enabled when master switch is on
      return { canSpeak: true, host };
    
    case 'gpui':
      if (settings?.gpuiSpeech === false) {
        return {
          canSpeak: false,
          host,
          reason: 'Speech está deshabilitado para GPUI Desktop',
        };
      }
      return { canSpeak: true, host };
    
    case 'rex':
      if (settings?.rexSpeech === false) {
        return {
          canSpeak: false,
          host,
          reason: 'Speech está deshabilitado para Rex',
        };
      }
      return { canSpeak: true, host };
    
    case 'herdr':
      if (settings?.herdrSpeech === false) {
        return {
          canSpeak: false,
          host,
          reason: 'Speech está deshabilitado para Herdr',
        };
      }
      return { canSpeak: true, host };
  }
}

/**
 * Check if the host requires focus deferral.
 * Dot speaks immediately; all others defer when unfocused.
 */
export function requiresFocusDeferral(host: InteractiveHost): boolean {
  return host.type !== 'dot' && host.type !== 'unknown';
}

/**
 * Check if the host supports speculative synthesis.
 * Only hosts with focus deferral support speculation.
 */
export function supportsSpeculation(host: InteractiveHost): boolean {
  // Speculation requires focus deferral and a real interactive host
  return isInteractiveHost(host) && requiresFocusDeferral(host);
}
