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
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SPEAK_SETTINGS, SPEAK_SETTINGS_SCHEMA } from '../lib/speak-settings.ts';
import gentleSpeak from '../extensions/gentle-speak.ts';
import { hermetic } from './helpers/hermetic.ts';

// Wiring for the hosts that are not a terminal TUI (GPUI, Rex, Herdr in a root RPC session): the extension must read focus from the host's own
// probe, and speech must never be blocked by the master switch or by an unreadable probe. All fakes; no rex, herdr or audio.
const until = async (cond: () => boolean, what = 'condition') => {
  const deadline = Date.now() + 5000;
  while (!cond()) { if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 1)); }
};
const quiet = (ms = 40) => new Promise(r => setTimeout(r, ms));
const msg = (text: string) => [{ type: 'message', message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text }] } }];
const mk = () => mkdtempSync(join(tmpdir(), 'speak-host-wiring-'));
const save = (home: string, patch: Record<string, unknown> = {}) => writeFileSync(join(home, 'speak-settings.json'), JSON.stringify({ schema: SPEAK_SETTINGS_SCHEMA, ...DEFAULT_SPEAK_SETTINGS, enabled: true, mode: 'all', ...patch }));

function host(home: string, o: { env: Record<string, string>; exec?: (f: string, a: string[]) => Promise<string>; mode?: string; sessionFile?: string }, execs: string[][] = []) {
  const children: any[] = []; const events = new Map<string, Function>();
  const ctx: any = { cwd: '/work/gentle-theme', mode: o.mode ?? 'rpc', hasUI: true, isIdle: () => true, sessionManager: { getHeader: () => ({ type: 'session' }), ...(o.sessionFile ? { getSessionFile: () => o.sessionFile } : {}), getBranch: () => msg('Resultado listo.') }, ui: { setStatus() {}, notify() {}, confirm: async () => false, select: async () => undefined, input: async () => undefined } };
  const spawn = () => { const c: any = Object.assign(new EventEmitter(), { writes: [] as string[], stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true }); c.stdin = { write: (l: string) => { c.writes.push(l); return true; } }; children.push(c); return c; };
  gentleSpeak({ on: (n: string, h: Function) => events.set(n, h), registerCommand() {}, registerShortcut() {}, registerTool() {} } as any, home, {
    modelStatus: async () => ({ state: 'installed', path: '/m' }), runtimeStatus: async () => ({ state: 'installed', path: '/r' }), spawn,
    focusPollMs: 1000, lockPollMs: 5, sayAvailable: () => false, ...hermetic(home), env: { ...hermetic(home).env, ...o.env },
    herdrExec: async (f: string, a: string[]) => { execs.push([f, ...a]); return o.exec ? o.exec(f, a) : '{}'; } } as any);
  return { children, settle: () => events.get('agent_settled')!({ aborted: false }, ctx), texts: () => children.filter(c => c.writes.length).map(c => JSON.parse(c.writes[0]).text), shutdown: () => events.get('session_shutdown')!({}, ctx) };
}
const REX = { REX_BLOCK: 'blk1', REX_SERVER: 'srv' };

test('Rex session: the rex block probe decides focus (focused speaks now, unfocused defers, unreadable speaks in turn with the project prefix)', async () => {
  const cases: Array<[(() => Promise<string>) | undefined, 'now' | 'deferred' | 'prefix']> = [
    [async () => JSON.stringify({ focused: true }), 'now'],
    [async () => JSON.stringify({ focused: false }), 'deferred'],
    [async () => { throw new Error('rex not installed'); }, 'prefix'],
    [async () => 'not json', 'prefix'],
  ];
  for (const [exec, expected] of cases) {
    const home = mk(); save(home); const execs: string[][] = [];
    const t = host(home, { env: REX, exec }, execs);
    const p = t.settle();
    await (expected === 'deferred' ? until(() => execs.length >= 1, 'rex probe').then(() => quiet()) : until(() => t.texts().length === 1, 'speech'));
    if (expected === 'deferred') assert.equal(t.children.length, 0);
    else assert.deepEqual(t.texts(), [expected === 'now' ? 'Resultado listo.' : 'gentle-theme: Resultado listo.']);
    assert.deepEqual(execs[0], ['rex', 'block', 'get', 'blk1', '--json', '--server', 'srv']);
    t.shutdown(); await p;
  }
});

test('GPUI session: workspaces.json decides focus; a missing or unreadable file speaks in turn with the project prefix', async () => {
  const session = '/s/a.jsonl';
  const ws = (current: number) => JSON.stringify({ current, workspaces: [{ active_tab: 0, tabs: [{ layout: { leaf: { session } } }] }, { active_tab: 0, tabs: [] }] });
  const cases: Array<[string | undefined, 'now' | 'deferred' | 'prefix']> = [[ws(0), 'now'], [ws(1), 'deferred'], [undefined, 'prefix'], ['{broken', 'prefix']];
  for (const [workspaces, expected] of cases) {
    const home = mk(); save(home);
    const dir = join(home, 'gpui'); mkdirSync(dir); writeFileSync(join(dir, 'instance.json'), '{}');
    if (workspaces !== undefined) writeFileSync(join(dir, 'workspaces.json'), workspaces);
    const t = host(home, { env: { GENTLE_SHELL_GPUI_INSTANCE: join(dir, 'instance.json'), PI_SESSION_FILE: session } });
    const p = t.settle();
    await (expected === 'deferred' ? quiet(80) : until(() => t.texts().length === 1, 'speech'));
    if (expected === 'deferred') assert.equal(t.children.length, 0);
    else assert.deepEqual(t.texts(), [expected === 'now' ? 'Resultado listo.' : 'gentle-theme: Resultado listo.']);
    t.shutdown(); await p;
  }
});

test('gpuiSpeech, rexSpeech and herdrSpeech set to false keep that host quiet; the other hosts are unaffected', async () => {
  const home = mk(); save(home, { rexSpeech: false });
  const quietRex = host(home, { env: REX, exec: async () => JSON.stringify({ focused: true }) });
  const p = quietRex.settle(); await quiet(80); assert.equal(quietRex.children.length, 0); quietRex.shutdown(); await p;
  const home2 = mk(); save(home2, { rexSpeech: false });
  const herdr = host(home2, { env: { HERDR_ENV: '1', HERDR_PANE_ID: 'p1' }, exec: async () => JSON.stringify({ result: { pane: { focused: true } } }) });
  const p2 = herdr.settle(); await until(() => herdr.texts().length === 1, 'herdr speech'); herdr.shutdown(); await p2;
});

// Gentle Shell Desktop starts every tab as its own process without PI_SESSION_FILE: the session is identified through Pi's session manager.
function gpuiHome(workspaces: unknown) {
  const home = mk(); save(home);
  const dir = join(home, 'gpui'); mkdirSync(dir); writeFileSync(join(dir, 'instance.json'), '{}');
  writeFileSync(join(dir, 'workspaces.json'), typeof workspaces === 'string' ? workspaces : JSON.stringify(workspaces));
  return { home, dir, env: { GENTLE_SHELL_GPUI_INSTANCE: join(dir, 'instance.json') } };
}
const tab = (session: string) => ({ layout: { leaf: { kind: 'agent', session } }, focused: 0 });
const two = (active: number) => ({ current: 0, workspaces: [{ active_tab: active, tabs: [tab('/s/a.jsonl'), tab('/s/b.jsonl')] }] });

test('GPUI session without PI_SESSION_FILE is identified by its session file and speaks at once when its tab is the active one', async () => {
  const g = gpuiHome(two(0));
  const t = host(g.home, { env: g.env, sessionFile: '/s/a.jsonl' });
  const p = t.settle(); await until(() => t.texts().length === 1, 'speech');
  assert.deepEqual(t.texts(), ['Resultado listo.']); t.shutdown(); await p;
});

test('GPUI session in a background tab keeps its latest result and speaks it when the user enters that tab', async () => {
  const g = gpuiHome(two(1));
  const t = host(g.home, { env: g.env, sessionFile: '/s/a.jsonl' });
  const p = t.settle(); await quiet(80); assert.equal(t.children.length, 0);
  writeFileSync(join(g.dir, 'workspaces.json'), JSON.stringify(two(0)));
  await until(() => t.texts().length === 1, 'speech after entering the tab');
  assert.deepEqual(t.texts(), ['Resultado listo.']); t.shutdown(); await p;
});

test('GPUI session that no tab of a readable workspaces.json holds never speaks, even when nothing else is focused', async () => {
  const g = gpuiHome(two(0));
  const t = host(g.home, { env: g.env, sessionFile: '/s/hidden-helper.jsonl' });
  const p = t.settle(); await quiet(1300); assert.equal(t.children.length, 0); t.shutdown(); await p;
});

test('GPUI session without any session identity or with a malformed workspaces.json still speaks in turn with the project prefix', async () => {
  for (const [ws, sessionFile] of [[two(0), undefined], ['{broken', '/s/a.jsonl']] as const) {
    const g = gpuiHome(ws);
    const t = host(g.home, { env: g.env, sessionFile });
    const p = t.settle(); await until(() => t.texts().length === 1, 'speech');
    assert.deepEqual(t.texts(), ['gentle-theme: Resultado listo.']); t.shutdown(); await p;
  }
});
