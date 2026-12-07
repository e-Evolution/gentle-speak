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

import './helpers/guard-real-home.ts';
import assert from 'node:assert/strict';
import { test, describe } from 'node:test';
import {
  detectInteractiveHost,
  canSpeak,
  canSpeakWithDetails,
  isInteractiveHost,
  isTuiHost,
  isDotHost,
  isGpuiHost,
  isRexHost,
  isHerdrHost,
  hostLabel,
  focusSourceLabel,
  requiresFocusDeferral,
  supportsSpeculation,
  type HostDetectionContext,
  type InteractiveHost,
} from '../lib/speak-host.ts';
import {
  probeGpuiFocus,
  probeRexFocus,
  createUniversalFocusCheck,
} from '../lib/speak-focus.ts';

// ============================================================================
// Mock factories
// ============================================================================

/** Create a mock context for testing */
function mockContext(opts: { mode: string; isSession?: boolean; isRoot?: boolean }): HostDetectionContext {
  return {
    mode: opts.mode,
    sessionManager: {
      getHeader: () => opts.isSession === false 
        ? undefined 
        : { type: 'session', parentSession: opts.isRoot === false ? { id: 'parent' } : undefined },
    },
  };
}

/** Root TUI session context */
const tuiCtx = () => mockContext({ mode: 'tui', isSession: true, isRoot: true });

/** Root RPC session context */
const rpcCtx = () => mockContext({ mode: 'rpc', isSession: true, isRoot: true });

/** Child session context */
const childCtx = () => mockContext({ mode: 'tui', isSession: true, isRoot: false });

/** Print mode context */
const printCtx = () => mockContext({ mode: 'print', isSession: false });

// ============================================================================
// detectInteractiveHost tests
// ============================================================================

describe('detectInteractiveHost', () => {
  test('detects Terminal TUI as host', () => {
    const host = detectInteractiveHost({
      ctx: tuiCtx(),
      env: {},
    });
    assert.equal(host.type, 'tui');
    if (host.type === 'tui') {
      assert.equal(host.focusSource, 'unknown');
    }
  });

  test('detects Gentle Dot as host when isDotEngine returns true', () => {
    const host = detectInteractiveHost({
      ctx: rpcCtx(),
      isDotEngine: () => true,
      env: {},
    });
    assert.equal(host.type, 'dot');
    if (host.type === 'dot') {
      assert.equal(host.focusSource, 'none');
    }
  });

  test('detects GPUI Desktop when GENTLE_SHELL_GPUI_INSTANCE exists', () => {
    const host = detectInteractiveHost({
      ctx: rpcCtx(),
      env: { 
        GENTLE_SHELL_GPUI_INSTANCE: '/path/to/instance.json',
        PI_SESSION_FILE: '/path/to/session.jsonl',
      },
      existsSync: (p) => p === '/path/to/instance.json',
    });
    assert.equal(host.type, 'gpui');
    if (host.type === 'gpui') {
      assert.equal(host.instancePath, '/path/to/instance.json');
      assert.equal(host.sessionFile, '/path/to/session.jsonl');
      assert.equal(host.focusSource, 'workspaces');
    }
  });

  test('GPUI session file comes from the session manager when PI_SESSION_FILE is absent, and PI_SESSION_FILE overrides it', () => {
    const ctx = { mode: 'rpc', sessionManager: { getHeader: () => ({ type: 'session' }), getSessionFile: () => '/pi/own.jsonl' } };
    const base = { GENTLE_SHELL_GPUI_INSTANCE: '/path/to/instance.json' };
    const a = detectInteractiveHost({ ctx, env: base, existsSync: () => true });
    const b = detectInteractiveHost({ ctx, env: { ...base, PI_SESSION_FILE: '/env/override.jsonl' }, existsSync: () => true });
    assert.equal(a.type === 'gpui' && a.sessionFile, '/pi/own.jsonl');
    assert.equal(b.type === 'gpui' && b.sessionFile, '/env/override.jsonl');
  });

  test('GPUI not detected if instance file does not exist', () => {
    const host = detectInteractiveHost({
      ctx: rpcCtx(),
      env: { GENTLE_SHELL_GPUI_INSTANCE: '/path/to/instance.json' },
      existsSync: () => false, // File doesn't exist
    });
    assert.equal(host.type, 'unknown');
  });

  test('detects Rex when REX_BLOCK and REX_SERVER are set', () => {
    const host = detectInteractiveHost({
      ctx: rpcCtx(),
      env: { 
        REX_BLOCK: 'block-123',
        REX_SERVER: 'localhost:8080',
      },
    });
    assert.equal(host.type, 'rex');
    if (host.type === 'rex') {
      assert.equal(host.blockId, 'block-123');
      assert.equal(host.server, 'localhost:8080');
      assert.equal(host.focusSource, 'rex-api');
    }
  });

  test('Rex not detected if only REX_BLOCK is set', () => {
    const host = detectInteractiveHost({
      ctx: rpcCtx(),
      env: { REX_BLOCK: 'block-123' },
    });
    assert.equal(host.type, 'unknown');
  });

  test('detects Herdr when HERDR_ENV=1 and HERDR_PANE_ID are set', () => {
    const host = detectInteractiveHost({
      ctx: rpcCtx(),
      env: { 
        HERDR_ENV: '1',
        HERDR_PANE_ID: 'w4:p1',
        HERDR_BIN_PATH: '/custom/herdr',
      },
    });
    assert.equal(host.type, 'herdr');
    if (host.type === 'herdr') {
      assert.equal(host.paneId, 'w4:p1');
      assert.equal(host.binPath, '/custom/herdr');
      assert.equal(host.focusSource, 'herdr-api');
    }
  });

  test('Herdr not detected if HERDR_ENV is not "1"', () => {
    const host = detectInteractiveHost({
      ctx: rpcCtx(),
      env: { HERDR_ENV: 'true', HERDR_PANE_ID: 'w4:p1' },
    });
    assert.equal(host.type, 'unknown');
  });

  test('returns unknown for child sessions', () => {
    const host = detectInteractiveHost({
      ctx: childCtx(),
      env: {},
    });
    assert.equal(host.type, 'unknown');
    if (host.type === 'unknown') {
      assert.equal(host.reason, 'child-session');
    }
  });

  test('returns unknown for print mode', () => {
    const host = detectInteractiveHost({
      ctx: printCtx(),
      env: {},
    });
    assert.equal(host.type, 'unknown');
    if (host.type === 'unknown') {
      assert.equal(host.reason, 'print-mode');
    }
  });

  test('TUI takes precedence over GPUI env vars', () => {
    const host = detectInteractiveHost({
      ctx: tuiCtx(),
      env: { GENTLE_SHELL_GPUI_INSTANCE: '/path/to/instance.json' },
      existsSync: () => true,
    });
    assert.equal(host.type, 'tui'); // TUI wins
  });

  test('Dot takes precedence over Rex env vars', () => {
    const host = detectInteractiveHost({
      ctx: rpcCtx(),
      isDotEngine: () => true,
      env: { REX_BLOCK: 'block-123', REX_SERVER: 'localhost:8080' },
    });
    assert.equal(host.type, 'dot'); // Dot wins
  });

  test('GPUI takes precedence over Rex', () => {
    const host = detectInteractiveHost({
      ctx: rpcCtx(),
      env: { 
        GENTLE_SHELL_GPUI_INSTANCE: '/path/to/instance.json',
        REX_BLOCK: 'block-123',
        REX_SERVER: 'localhost:8080',
      },
      existsSync: () => true,
    });
    assert.equal(host.type, 'gpui'); // GPUI wins
  });
});

// ============================================================================
// Type guard tests
// ============================================================================

describe('type guards', () => {
  test('isInteractiveHost returns true for all hosts except unknown', () => {
    assert.equal(isInteractiveHost({ type: 'tui', focusSource: 'unknown' }), true);
    assert.equal(isInteractiveHost({ type: 'dot', focusSource: 'none' }), true);
    assert.equal(isInteractiveHost({ type: 'gpui', instancePath: '', sessionFile: '', focusSource: 'workspaces' }), true);
    assert.equal(isInteractiveHost({ type: 'rex', blockId: '', server: '', focusSource: 'rex-api' }), true);
    assert.equal(isInteractiveHost({ type: 'herdr', paneId: '', focusSource: 'herdr-api' }), true);
    assert.equal(isInteractiveHost({ type: 'unknown' }), false);
  });

  test('individual type guards work correctly', () => {
    const tui: InteractiveHost = { type: 'tui', focusSource: 'unknown' };
    const dot: InteractiveHost = { type: 'dot', focusSource: 'none' };
    const gpui: InteractiveHost = { type: 'gpui', instancePath: '', sessionFile: '', focusSource: 'workspaces' };
    const rex: InteractiveHost = { type: 'rex', blockId: '', server: '', focusSource: 'rex-api' };
    const herdr: InteractiveHost = { type: 'herdr', paneId: '', focusSource: 'herdr-api' };

    assert.equal(isTuiHost(tui), true);
    assert.equal(isTuiHost(dot), false);
    
    assert.equal(isDotHost(dot), true);
    assert.equal(isDotHost(tui), false);
    
    assert.equal(isGpuiHost(gpui), true);
    assert.equal(isGpuiHost(tui), false);
    
    assert.equal(isRexHost(rex), true);
    assert.equal(isRexHost(gpui), false);
    
    assert.equal(isHerdrHost(herdr), true);
    assert.equal(isHerdrHost(rex), false);
  });
});

// ============================================================================
// canSpeak tests
// ============================================================================

describe('canSpeak', () => {
  test('returns true for TUI host', () => {
    assert.equal(canSpeak({ ctx: tuiCtx(), env: {} }), true);
  });

  test('returns true for Dot host', () => {
    assert.equal(canSpeak({ ctx: rpcCtx(), isDotEngine: () => true, env: {} }), true);
  });

  test('returns true for GPUI host', () => {
    assert.equal(canSpeak({
      ctx: rpcCtx(),
      env: { GENTLE_SHELL_GPUI_INSTANCE: '/path' },
      existsSync: () => true,
    }), true);
  });

  test('returns true for Rex host', () => {
    assert.equal(canSpeak({
      ctx: rpcCtx(),
      env: { REX_BLOCK: 'b', REX_SERVER: 's' },
    }), true);
  });

  test('returns true for Herdr host', () => {
    assert.equal(canSpeak({
      ctx: rpcCtx(),
      env: { HERDR_ENV: '1', HERDR_PANE_ID: 'p' },
    }), true);
  });

  test('returns false for unknown host', () => {
    assert.equal(canSpeak({ ctx: rpcCtx(), env: {} }), false);
  });

  test('returns false for child session', () => {
    assert.equal(canSpeak({ ctx: childCtx(), env: {} }), false);
  });

  test('returns false when settings.enabled is false', () => {
    assert.equal(canSpeak({
      ctx: tuiCtx(),
      env: {},
      settings: { enabled: false },
    }), false);
  });

  test('returns false for GPUI when gpuiSpeech is disabled', () => {
    const result = canSpeakWithDetails({
      ctx: rpcCtx(),
      env: { GENTLE_SHELL_GPUI_INSTANCE: '/path' },
      existsSync: () => true,
      settings: { enabled: true, gpuiSpeech: false },
    });
    assert.equal(result.canSpeak, false);
    assert.equal(result.host.type, 'gpui');
    assert.ok(result.reason?.includes('GPUI'));
  });

  test('returns false for Rex when rexSpeech is disabled', () => {
    const result = canSpeakWithDetails({
      ctx: rpcCtx(),
      env: { REX_BLOCK: 'b', REX_SERVER: 's' },
      settings: { enabled: true, rexSpeech: false },
    });
    assert.equal(result.canSpeak, false);
    assert.equal(result.host.type, 'rex');
    assert.ok(result.reason?.includes('Rex'));
  });

  test('returns false for Herdr when herdrSpeech is disabled', () => {
    const result = canSpeakWithDetails({
      ctx: rpcCtx(),
      env: { HERDR_ENV: '1', HERDR_PANE_ID: 'p' },
      settings: { enabled: true, herdrSpeech: false },
    });
    assert.equal(result.canSpeak, false);
    assert.equal(result.host.type, 'herdr');
    assert.ok(result.reason?.includes('Herdr'));
  });
});

// ============================================================================
// Label functions tests
// ============================================================================

describe('label functions', () => {
  test('hostLabel returns correct labels', () => {
    assert.equal(hostLabel({ type: 'tui', focusSource: 'unknown' }), 'Terminal');
    assert.equal(hostLabel({ type: 'dot', focusSource: 'none' }), 'Gentle Dot');
    assert.equal(hostLabel({ type: 'gpui', instancePath: '', sessionFile: '', focusSource: 'workspaces' }), 'GPUI Desktop');
    assert.equal(hostLabel({ type: 'rex', blockId: '', server: '', focusSource: 'rex-api' }), 'Rex');
    assert.equal(hostLabel({ type: 'herdr', paneId: '', focusSource: 'herdr-api' }), 'Herdr');
    assert.equal(hostLabel({ type: 'unknown' }), 'No interactivo');
  });

  test('focusSourceLabel returns correct labels', () => {
    assert.equal(focusSourceLabel({ type: 'unknown' }), 'N/A');
    assert.ok(focusSourceLabel({ type: 'tui', focusSource: 'terminal-events' }).includes('ESC'));
    assert.ok(focusSourceLabel({ type: 'dot', focusSource: 'none' }).includes('inmediatamente'));
    assert.ok(focusSourceLabel({ type: 'gpui', instancePath: '', sessionFile: '', focusSource: 'workspaces' }).includes('workspaces'));
    assert.ok(focusSourceLabel({ type: 'rex', blockId: '', server: '', focusSource: 'rex-api' }).includes('rex'));
    assert.ok(focusSourceLabel({ type: 'herdr', paneId: '', focusSource: 'herdr-api' }).includes('herdr'));
  });
});

// ============================================================================
// Focus deferral tests
// ============================================================================

describe('focus deferral', () => {
  test('requiresFocusDeferral returns false for Dot', () => {
    assert.equal(requiresFocusDeferral({ type: 'dot', focusSource: 'none' }), false);
  });

  test('requiresFocusDeferral returns false for unknown', () => {
    assert.equal(requiresFocusDeferral({ type: 'unknown' }), false);
  });

  test('requiresFocusDeferral returns true for all other hosts', () => {
    assert.equal(requiresFocusDeferral({ type: 'tui', focusSource: 'unknown' }), true);
    assert.equal(requiresFocusDeferral({ type: 'gpui', instancePath: '', sessionFile: '', focusSource: 'workspaces' }), true);
    assert.equal(requiresFocusDeferral({ type: 'rex', blockId: '', server: '', focusSource: 'rex-api' }), true);
    assert.equal(requiresFocusDeferral({ type: 'herdr', paneId: '', focusSource: 'herdr-api' }), true);
  });

  test('supportsSpeculation returns true for hosts with focus deferral', () => {
    assert.equal(supportsSpeculation({ type: 'tui', focusSource: 'unknown' }), true);
    assert.equal(supportsSpeculation({ type: 'gpui', instancePath: '', sessionFile: '', focusSource: 'workspaces' }), true);
    assert.equal(supportsSpeculation({ type: 'rex', blockId: '', server: '', focusSource: 'rex-api' }), true);
    assert.equal(supportsSpeculation({ type: 'herdr', paneId: '', focusSource: 'herdr-api' }), true);
  });

  test('supportsSpeculation returns false for Dot and unknown', () => {
    assert.equal(supportsSpeculation({ type: 'dot', focusSource: 'none' }), false);
    assert.equal(supportsSpeculation({ type: 'unknown' }), false);
  });
});

// ============================================================================
// probeGpuiFocus tests
// ============================================================================

describe('probeGpuiFocus', () => {
  const mockWorkspaces = (current: number, activeTab: number, sessionFile: string) => JSON.stringify({
    version: 1,
    current,
    workspaces: [
      {
        name: 'workspace-0',
        tabs: [
          { layout: { leaf: { session: '/path/to/session-0.jsonl' } } },
          { layout: { leaf: { session: '/path/to/session-1.jsonl' } } },
        ],
        active_tab: activeTab,
      },
      {
        name: 'workspace-1',
        tabs: [
          { layout: { leaf: { session: sessionFile } } },
        ],
        active_tab: 0,
      },
    ],
  });

  test('returns focused when session is in current workspace and active tab', () => {
    const sessionFile = '/path/to/my-session.jsonl';
    const result = probeGpuiFocus({
      instancePath: '/app/instance.json',
      sessionFile,
      readFileSync: () => mockWorkspaces(1, 0, sessionFile), // current=1, activeTab=0
    });
    assert.equal(result, 'focused');
  });

  test('returns unfocused when session is in non-current workspace', () => {
    const sessionFile = '/path/to/my-session.jsonl';
    const result = probeGpuiFocus({
      instancePath: '/app/instance.json',
      sessionFile,
      readFileSync: () => mockWorkspaces(0, 0, sessionFile), // current=0, session in workspace 1
    });
    assert.equal(result, 'unfocused');
  });

  test('returns unfocused when session is not in active tab', () => {
    const result = probeGpuiFocus({
      instancePath: '/app/instance.json',
      sessionFile: '/path/to/session-1.jsonl', // in workspace 0, tab 1
      readFileSync: () => mockWorkspaces(0, 0, '/other'), // current=0, activeTab=0 (not tab 1)
    });
    assert.equal(result, 'unfocused');
  });

  test('returns unknown when session not found', () => {
    const result = probeGpuiFocus({
      instancePath: '/app/instance.json',
      sessionFile: '/path/to/unknown-session.jsonl',
      readFileSync: () => mockWorkspaces(0, 0, '/other'),
    });
    assert.equal(result, 'unknown');
  });

  test('a session in no tab is hidden (unfocused) when the caller asks for it; the default stays unknown', () => {
    const base = { instancePath: '/app/instance.json', sessionFile: '/path/to/nowhere.jsonl', readFileSync: () => mockWorkspaces(0, 0, '/other') };
    assert.equal(probeGpuiFocus({ ...base, hideUnlisted: true }), 'unfocused');
    assert.equal(probeGpuiFocus(base), 'unknown');
    assert.equal(probeGpuiFocus({ ...base, hideUnlisted: true, readFileSync: () => '{broken' }), 'unknown');
  });

  test('split layout: only the focused pane of the active tab is focused', () => {
    const split = (focused: number) => JSON.stringify({ current: 0, workspaces: [{ active_tab: 0, tabs: [{ focused, layout: { split: { direction: 'horizontal', first: { leaf: { session: '/s/left.jsonl' } }, second: { leaf: { session: '/s/right.jsonl' } } } } }] }] });
    const at = (sessionFile: string, focused: number) => probeGpuiFocus({ instancePath: '/app/instance.json', sessionFile, readFileSync: () => split(focused) });
    assert.deepEqual([at('/s/left.jsonl', 0), at('/s/right.jsonl', 0)], ['focused', 'unfocused']);
    assert.deepEqual([at('/s/left.jsonl', 1), at('/s/right.jsonl', 1)], ['unfocused', 'focused']);
  });

  test('returns unknown on file read error', () => {
    const result = probeGpuiFocus({
      instancePath: '/app/instance.json',
      sessionFile: '/path/to/session.jsonl',
      readFileSync: () => { throw new Error('File not found'); },
    });
    assert.equal(result, 'unknown');
  });

  test('returns unknown when sessionFile is empty', () => {
    const result = probeGpuiFocus({
      instancePath: '/app/instance.json',
      sessionFile: '',
      readFileSync: () => mockWorkspaces(0, 0, '/other'),
    });
    assert.equal(result, 'unknown');
  });
});

// ============================================================================
// probeRexFocus tests
// ============================================================================

describe('probeRexFocus', () => {
  test('returns focused when rex reports focused: true', async () => {
    const result = await probeRexFocus({
      blockId: 'block-123',
      server: 'localhost:8080',
      timeoutMs: 1000,
      exec: async () => JSON.stringify({ focused: true }),
    });
    assert.equal(result, 'focused');
  });

  test('returns unfocused when rex reports focused: false', async () => {
    const result = await probeRexFocus({
      blockId: 'block-123',
      timeoutMs: 1000,
      exec: async () => JSON.stringify({ focused: false }),
    });
    assert.equal(result, 'unfocused');
  });

  test('handles nested result.block.focused format', async () => {
    const result = await probeRexFocus({
      blockId: 'block-123',
      timeoutMs: 1000,
      exec: async () => JSON.stringify({ result: { block: { focused: true } } }),
    });
    assert.equal(result, 'focused');
  });

  test('passes correct args to rex CLI', async () => {
    const calls: any[] = [];
    await probeRexFocus({
      blockId: 'my-block',
      server: 'remote:9000',
      timeoutMs: 500,
      exec: async (file, args, opts) => {
        calls.push({ file, args, opts });
        return JSON.stringify({ focused: true });
      },
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].file, 'rex');
    assert.deepEqual(calls[0].args, ['block', 'get', 'my-block', '--json', '--server', 'remote:9000']);
  });

  test('returns unknown on exec error', async () => {
    const result = await probeRexFocus({
      blockId: 'block-123',
      timeoutMs: 1000,
      exec: async () => { throw new Error('Command failed'); },
    });
    assert.equal(result, 'unknown');
  });

  test('returns unknown when blockId is empty', async () => {
    const result = await probeRexFocus({
      blockId: '',
      timeoutMs: 1000,
      exec: async () => JSON.stringify({ focused: true }),
    });
    assert.equal(result, 'unknown');
  });
});

// ============================================================================
// createUniversalFocusCheck tests
// ============================================================================

describe('createUniversalFocusCheck', () => {
  test('Dot host always returns focused', async () => {
    const check = createUniversalFocusCheck({
      host: { type: 'dot', focusSource: 'none' },
      env: {},
    });
    assert.equal(await check(), 'focused');
  });

  test('unknown host always returns unknown', async () => {
    const check = createUniversalFocusCheck({
      host: { type: 'unknown' },
      env: {},
    });
    assert.equal(await check(), 'unknown');
  });

  test('GPUI host uses probeGpuiFocus', async () => {
    const check = createUniversalFocusCheck({
      host: { type: 'gpui', instancePath: '/app/instance.json', sessionFile: '/session.jsonl', focusSource: 'workspaces' },
      env: {},
      readFileSync: () => JSON.stringify({
        current: 0,
        workspaces: [{ tabs: [{ layout: { leaf: { session: '/session.jsonl' } } }], active_tab: 0 }],
      }),
    });
    assert.equal(await check(), 'focused');
  });

  test('GPUI host hides a session that no tab holds', async () => {
    const check = createUniversalFocusCheck({
      host: { type: 'gpui', instancePath: '/app/instance.json', sessionFile: '/helper.jsonl', focusSource: 'workspaces' },
      env: {},
      readFileSync: () => JSON.stringify({ current: 0, workspaces: [{ tabs: [{ layout: { leaf: { session: '/session.jsonl' } } }], active_tab: 0 }] }),
    });
    assert.equal(await check(), 'unfocused');
  });

  test('Rex host uses probeRexFocus', async () => {
    const check = createUniversalFocusCheck({
      host: { type: 'rex', blockId: 'b1', server: 's1', focusSource: 'rex-api' },
      env: {},
      exec: async () => JSON.stringify({ focused: false }),
    });
    assert.equal(await check(), 'unfocused');
  });

  test('Herdr host uses probeHerdrFocus', async () => {
    const check = createUniversalFocusCheck({
      host: { type: 'herdr', paneId: 'w1:p1', focusSource: 'herdr-api' },
      env: {},
      exec: async () => JSON.stringify({ result: { pane: { focused: true, id: 'w1:p1' } } }),
    });
    assert.equal(await check(), 'focused');
  });
});
