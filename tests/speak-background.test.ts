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
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_SPEAK_SETTINGS, SPEAK_SETTINGS_SCHEMA } from '../lib/speak-settings.ts';
import gentleSpeak from '../extensions/gentle-speak.ts';
import { hermetic } from './helpers/hermetic.ts';
import { writeEntry } from './helpers/custom-voice-fixture.ts';

// Automatic speech plays in the background (Pi holds every prompt until the `agent_settled` handlers return) and the utterances of a session
// queue: each one plays to its end, in the order they were asked for. Only stop, shutdown or the caller's own abort cut one. All fakes; no audio.
const QS = 'gentle.speak.qwen/v1', AS = 'gentle.speak/v1';
const until = async (cond: () => boolean, what = 'condition') => {
  const deadline = Date.now() + 5000;
  while (!cond()) { if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 1)); }
};
/** Absence window for effects that must NOT happen; it never decides a positive outcome. */
const quiet = (ms = 30) => new Promise(r => setTimeout(r, ms));
const PENDING = Symbol('pending');
const outcomeOf = (promise: Promise<unknown>) => Promise.race([promise, quiet().then(() => PENDING)]);
const keys = DEFAULT_SPEAK_SETTINGS.shortcuts;

function fakeChild() {
  const writes: any[] = [];
  const child: any = Object.assign(new EventEmitter(), { stdin: { write: (line: string) => { writes.push(JSON.parse(line)); return true; } }, stdout: new EventEmitter(), stderr: new EventEmitter(), killed: 0, kill() { child.killed++; return true; } });
  return { child, writes, emit: (m: object) => child.stdout.emit('data', JSON.stringify(m) + '\n') };
}

const homes: Array<() => void> = [];
test.afterEach(() => { for (const close of homes.splice(0)) close(); });

function session(opts: { settings?: Record<string, unknown>; complete?: (signal: AbortSignal) => Promise<string>; focus?: () => Promise<string>; qwen?: boolean; desktop?: boolean; deps?: Record<string, unknown> } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'speak-background-')), scratch = join(home, 'scratch');
  mkdirSync(scratch);
  if (opts.qwen) {
    mkdirSync(join(home, 'voices', 'qwen3'), { recursive: true });
    writeFileSync(join(home, 'voices', 'qwen3', 'manifest.json'), JSON.stringify({ python: '/fake/python3' }));
    writeEntry(join(home, 'voices', 'custom'), 'intima', { meta: { label: 'intima' } });
  }
  writeFileSync(join(home, 'speak-settings.json'), JSON.stringify({ schema: SPEAK_SETTINGS_SCHEMA, ...DEFAULT_SPEAK_SETTINGS, enabled: true, mode: 'all', ...(opts.qwen ? { voice: 'custom:intima' } : {}), ...opts.settings }));
  if (opts.desktop) writeFileSync(join(home, 'instance.json'), '{}');
  const events = new Map<string, Function>(), shortcuts = new Map<string, any>(), tools = new Map<string, any>(), commands = new Map<string, any>(), menus: string[] = [];
  const audios: Array<ReturnType<typeof fakeChild>> = [], pythons: Array<ReturnType<typeof fakeChild>> = [];
  const notes: string[] = [];
  let branch: any[] = [];
  const ctx: any = { cwd: '/work/gentle-theme', mode: opts.desktop ? 'rpc' : 'tui', hasUI: true, isIdle: () => true,
    modelRegistry: { find: () => ({ provider: 'openai', id: 'gpt-5.2' }), hasConfiguredAuth: () => true, complete: async (_m: unknown, _c: unknown, o: any) => ({ content: [{ type: 'text', text: await opts.complete!(o.signal) }] }) },
    sessionManager: { getHeader: () => ({ type: 'session' }), getBranch: () => branch },
    ui: { setStatus() {}, notify: (t: string) => notes.push(t), confirm: async () => false, select: async (title: string) => { menus.push(title); return undefined; }, input: async () => undefined } };
  gentleSpeak({ on: (n: string, h: Function) => events.set(n, h), registerCommand: (n: string, c: any) => commands.set(n, c), registerShortcut: (k: string, s: any) => shortcuts.set(k, s), registerTool: (t: any) => tools.set(t.name, t) } as any, home, {
    modelStatus: async () => ({ state: 'installed', path: '/m' }), runtimeStatus: async () => ({ state: 'installed', path: '/r' }),
    spawn: () => { const a = fakeChild(); audios.push(a); return a.child; },
    spawnQwen: () => { const p = fakeChild(); pythons.push(p); return p.child; },
    focusCheck: opts.focus ?? (async () => 'focused'), focusPollMs: 5, lockPollMs: 5, sayAvailable: () => false, qwenTmpRoot: scratch, ...hermetic(home), ...(opts.desktop ? { env: { GENTLE_SHELL_GPUI_INSTANCE: join(home, 'instance.json') } } : {}), ...opts.deps } as any);
  const message = (text: string) => ({ role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text }] });
  const spoken = () => audios.flatMap(a => a.writes.map(w => w.text as string));
  const close = () => { events.get('session_shutdown')!({}, ctx); rmSync(home, { recursive: true, force: true }); };
  homes.push(close);
  return { home, scratch, ctx, notes, menus, command: (args: string) => commands.get('speak').handler(args, ctx) as Promise<void>, audios, pythons, spoken,
    /** Bounded: a handler that holds the caller fails the first test, it does not hang the others. */
    settle: (text: string) => { branch = [{ type: 'message', message: message(text) }]; return outcomeOf(Promise.resolve(events.get('agent_settled')!({ aborted: false }, ctx))); },
    stream: (text: string) => events.get('message_update')!({ message: { ...message(text), stopReason: undefined } }, ctx),
    tool: (text: string, signal?: AbortSignal) => tools.get('speak').execute('id', { text }, signal, undefined, ctx) as Promise<any>,
    press: (key: string) => shortcuts.get(key).handler(ctx),
    shutdown: () => events.get('session_shutdown')!({}, ctx),
    /** The Piper worker of utterance #n (1-based) reports the end of its playback, or a failure. */
    end: (n: number, type: 'done' | 'error' = 'done') => audios[n - 1].emit({ schema: AS, type, id: audios[n - 1].writes[0].id }),
    lockHeld: () => existsSync(join(home, 'voice.lock')) };
}

test('agent_settled returns while the answer is still being spoken, so the next prompt is not held', async () => {
  const s = session();
  assert.equal(await s.settle('Primera respuesta.'), undefined, 'the handler does not wait for the playback');
  await until(() => s.spoken().length === 1, 'speech');
  assert.deepEqual(s.spoken(), ['Primera respuesta.']);
  assert.equal(s.audios[0].child.killed, 0, 'the audio keeps playing in the background');
  s.end(1); await until(() => !s.lockHeld(), 'lock released');
  assert.deepEqual(s.notes, []);
});

test('answers queue: the next one starts only when the previous one has ended, in order', async () => {
  const s = session();
  await s.settle('Primera.'); await until(() => s.spoken().length === 1, 'first');
  await s.settle('Segunda.'); await s.settle('Tercera.'); await quiet();
  assert.deepEqual([s.spoken(), s.audios[0].child.killed], [['Primera.'], 0], 'nobody cuts the one that is playing');
  s.end(1); await until(() => s.spoken().length === 2, 'second'); await quiet();
  assert.deepEqual([s.spoken(), s.audios[1].child.killed], [['Primera.', 'Segunda.'], 0]);
  s.end(2); await until(() => s.spoken().length === 3, 'third');
  assert.deepEqual(s.spoken(), ['Primera.', 'Segunda.', 'Tercera.']);
  s.end(3); await until(() => !s.lockHeld(), 'lock released');
  assert.deepEqual(s.notes, []);
});

test('an utterance that fails is reported once and the queue goes on', async () => {
  const s = session();
  await s.settle('Primera.'); await until(() => s.spoken().length === 1, 'first');
  await s.settle('Segunda.');
  s.end(1, 'error'); await until(() => s.spoken().length === 2, 'second');
  assert.deepEqual([s.notes, s.spoken()], [['Audio playback failed.'], ['Primera.', 'Segunda.']]);
  s.end(2); await until(() => !s.lockHeld(), 'lock released');
  assert.deepEqual(s.notes, ['Audio playback failed.']);
});

test('the speak tool waits for its turn and still returns when its own playback ends', async () => {
  const s = session();
  await s.settle('Respuesta.'); await until(() => s.spoken().length === 1, 'answer');
  const call = s.tool('Aviso.');
  assert.equal(await outcomeOf(call), PENDING);
  assert.deepEqual(s.spoken(), ['Respuesta.']);
  s.end(1); await until(() => s.spoken().length === 2, 'tool speech');
  assert.equal(await outcomeOf(call), PENDING, 'the tool waits for its playback, as before');
  s.end(2);
  assert.deepEqual([(await call).isError, (await call).content[0].text], [undefined, 'Speech completed.']);
});

test('two speak calls at once are both spoken, even while the focus of the first is still being checked', async () => {
  const s = session({ focus: async () => { await quiet(5); return 'focused'; } });
  const first = s.tool('Uno.'), second = s.tool('Dos.');
  await until(() => s.spoken().length === 1, 'first'); await quiet();
  assert.deepEqual(s.spoken(), ['Uno.']);
  s.end(1); assert.equal((await first).content[0].text, 'Speech completed.');
  await until(() => s.spoken().length === 2, 'second');
  assert.deepEqual(s.spoken(), ['Uno.', 'Dos.']);
  s.end(2); assert.equal((await second).content[0].text, 'Speech completed.');
});

test('a queued speak call that is aborted leaves the queue at once without touching the one playing or letting others overtake it', async () => {
  const s = session();
  await s.settle('Primera.'); await until(() => s.spoken().length === 1, 'first');
  const controller = new AbortController(), call = s.tool('Cancelado.', controller.signal);
  await quiet(5); await s.settle('Tercera.'); await quiet(5);
  controller.abort();
  assert.deepEqual([(await call).isError, (await call).content[0].text], [true, 'Speech cancelled.']);
  await quiet();
  assert.deepEqual([s.spoken(), s.audios[0].child.killed], [['Primera.'], 0]);
  s.end(1); await until(() => s.spoken().length === 2, 'third');
  assert.deepEqual(s.spoken(), ['Primera.', 'Tercera.']);
});

test('stop cuts the voice and empties the queue; the next answer speaks normally', async () => {
  const s = session();
  await s.settle('Primera.'); await until(() => s.spoken().length === 1, 'first');
  await s.settle('Segunda.'); const call = s.tool('Aviso.'); await quiet(5);
  await s.press(keys.stop);
  assert.equal((await call).content[0].text, 'Speech cancelled.');
  await until(() => !s.lockHeld(), 'lock released'); await quiet();
  assert.deepEqual([s.spoken(), s.audios[0].child.killed >= 1, s.notes], [['Primera.'], true, []]);
  await s.settle('Nueva.'); await until(() => s.spoken().length === 2, 'speech after stop');
  assert.deepEqual(s.spoken(), ['Primera.', 'Nueva.']);
});

test('/speak stop does what the stop key does, also in a Desktop session, which has no shortcuts and no /speak menu', async () => {
  for (const desktop of [false, true]) {
    const s = session({ desktop });
    await s.settle('Primera.'); await until(() => s.spoken().length === 1, 'first');
    await s.settle('Segunda.'); await quiet(5);
    await s.command(' Stop ');
    await until(() => !s.lockHeld(), 'lock released'); await quiet();
    assert.deepEqual([s.spoken(), s.audios[0].child.killed >= 1, s.menus, s.notes], [['Primera.'], true, [], []], `desktop: ${desktop}`);
    await s.settle('Nueva.'); await until(() => s.spoken().length === 2, 'speech after stop');
    assert.deepEqual(s.spoken(), ['Primera.', 'Nueva.']);
    await s.command('');
    assert.equal(s.menus.length, desktop ? 0 : 1, 'the menu stays in the terminal');
  }
});

test('stop drops a request that waits behind a focus check, and one already kept for an unfocused pane', async () => {
  let focus = 'focused', checks = 0;
  const s = session({ focus: async () => { checks++; await quiet(5); return focus; } });
  const first = s.tool('Uno.'), second = s.tool('Dos.');
  await until(() => checks === 1, 'first focus check'); await s.press(keys.stop);
  assert.equal((await second).content[0].text, 'Speech cancelled.'); await first; await quiet();
  assert.deepEqual([checks, s.spoken()], [1, []]);
  focus = 'unfocused'; await s.settle('Guardada.'); await until(() => checks >= 3, 'the kept answer is checked again');
  await s.press(keys.stop); focus = 'focused'; await quiet(60);
  assert.deepEqual(s.spoken(), []);
});

test('shutdown cuts the voice and nothing queued speaks afterwards', async () => {
  const s = session();
  await s.settle('Primera.'); await until(() => s.spoken().length === 1, 'first');
  await s.settle('Segunda.'); const call = s.tool('Aviso.'); await quiet(5);
  s.shutdown();
  assert.equal((await call).isError, true); await quiet();
  assert.deepEqual([s.spoken(), s.audios[0].child.killed >= 1, s.lockHeld(), s.notes], [['Primera.'], true, false, []]);
});

test('turning auto-speak off lets the current answer end and drops the queued answers, not a queued speak call', async () => {
  const s = session();
  await s.settle('Primera.'); await until(() => s.spoken().length === 1, 'first');
  await s.settle('Segunda.'); await quiet(5); const call = s.tool('Aviso.'); await quiet(5);
  await s.press(keys.toggle); await quiet();
  assert.deepEqual([s.spoken(), s.audios[0].child.killed], [['Primera.'], 0]);
  s.end(1); await until(() => s.spoken().length === 2, 'tool speech');
  assert.deepEqual(s.spoken(), ['Primera.', 'Aviso.']);
  s.end(2); assert.equal((await call).content[0].text, 'Speech completed.');
  assert.deepEqual(s.notes, []);
});

test('answers dropped by turning auto-speak off stay dropped when it is turned on again', async () => {
  const s = session();
  await s.settle('Primera.'); await until(() => s.spoken().length === 1, 'first');
  await s.settle('Segunda.'); await quiet(5);
  await s.press(keys.toggle); await s.press(keys.toggle);
  s.end(1); await until(() => !s.lockHeld(), 'lock released'); await quiet();
  assert.deepEqual(s.spoken(), ['Primera.']);
  await s.settle('Tercera.'); await until(() => s.spoken().length === 2, 'speech after turning it on');
  assert.deepEqual(s.spoken(), ['Primera.', 'Tercera.']);
});

const SUMMARY = { mode: 'summary', summaryModel: { provider: 'openai', id: 'gpt-5.2' } };
test('summary mode: agent_settled returns before the model answers, and the summary then plays to its end', async () => {
  let answer!: (text: string) => void;
  const s = session({ settings: SUMMARY, complete: () => new Promise(resolve => { answer = resolve; }) });
  assert.equal(await s.settle('Resultado largo.'), undefined, 'neither the model call nor the playback is awaited');
  answer('Quedó listo.'); await until(() => s.spoken().length === 1, 'summary'); await quiet();
  assert.deepEqual([s.spoken(), s.audios[0].child.killed], [['Quedó listo.'], 0]);
  s.end(1); await until(() => !s.lockHeld(), 'lock released');
  assert.deepEqual(s.notes, []);
});

test('summary mode: an emoji around the sentence does not make it two sentences; two real sentences are still not spoken', async () => {
  for (const [written, said] of [['🎉 El resultado está listo.', '¡genial! El resultado está listo.'], ['El resultado está listo. 🎉', 'El resultado está listo. ¡genial!'], ['Está listo. Falta publicar.', undefined]] as const) {
    const s = session({ settings: SUMMARY, complete: async () => written });
    await s.settle('Resultado largo.');
    if (said) await until(() => s.spoken().length === 1, written); else await quiet();
    assert.deepEqual(s.spoken(), said ? [said] : []);
  }
});

test('summary mode: stop also cancels a summary the model is still writing', async () => {
  let answer!: (text: string) => void, signal!: AbortSignal;
  const s = session({ settings: SUMMARY, complete: given => { signal = given; return new Promise(resolve => { answer = resolve; }); } });
  void s.settle('Resultado largo.'); await until(() => signal !== undefined, 'model call');
  await s.press(keys.stop);
  assert.equal(signal.aborted, true);
  answer('Quedó listo.'); await quiet();
  assert.deepEqual([s.spoken(), s.notes], [[], []]);
});

test('summary mode: turning auto-speak off drops a summary the model is still writing, even if it is turned on again', async () => {
  let answer!: (text: string) => void;
  const s = session({ settings: SUMMARY, complete: () => new Promise(resolve => { answer = resolve; }) });
  await s.settle('Resultado largo.');
  await s.press(keys.toggle); await s.press(keys.toggle);
  answer('Quedó listo.'); await quiet();
  assert.deepEqual([s.spoken(), s.notes], [[], []]);
});

test('summary mode: summaries play in the order of their answers, whichever the model finishes first', async () => {
  const answers: Array<(text: string) => void> = [];
  const s = session({ settings: SUMMARY, complete: () => new Promise(resolve => { answers.push(resolve); }) });
  await s.settle('Uno.'); await s.settle('Dos.');
  answers[1]('Resumen dos.'); await quiet(); answers[0]('Resumen uno.');
  await until(() => s.spoken().length === 1, 'first summary'); s.end(1); await until(() => s.spoken().length === 2, 'second summary');
  assert.deepEqual(s.spoken(), ['Resumen uno.', 'Resumen dos.']);
});

test('summary mode: a model call that never answers holds the next summary only for a bounded time', async () => {
  let calls = 0;
  const s = session({ settings: SUMMARY, complete: () => ++calls === 1 ? new Promise(() => {}) : Promise.resolve('Resumen dos.'), deps: { summaryOrderMs: 100 } });
  await s.settle('Uno.'); await s.settle('Dos.'); await quiet();
  assert.deepEqual(s.spoken(), [], 'the second one waits for the first');
  await until(() => s.spoken().length === 1, 'second summary');
  assert.deepEqual(s.spoken(), ['Resumen dos.']);
});

test('summary mode: a dropped summary whose model call is still running does not delay the next one', async () => {
  let calls = 0;
  const s = session({ settings: SUMMARY, complete: () => ++calls === 1 ? new Promise(() => {}) : Promise.resolve('Resumen dos.'), deps: { summaryOrderMs: 60_000 } });
  await s.settle('Uno.');
  await s.press(keys.toggle); await s.press(keys.toggle);
  await s.settle('Dos.'); await until(() => s.spoken().length === 1, 'the next summary');
  assert.deepEqual(s.spoken(), ['Resumen dos.']);
});

test('Qwen: a last sentence still being synthesized when the prepared ones end is not dropped', async () => {
  const s = session({ qwen: true });
  const synths = () => s.pythons.flatMap(p => p.writes.filter(w => w.type === 'synth')), plays = () => s.audios.flatMap(a => a.writes.filter(w => w.type === 'play'));
  const answer = (w: any) => { const wav = join(w.outDir, `chunk-${w.id}-0.wav`); writeFileSync(wav, 'RIFF'); s.pythons[0].emit({ schema: QS, type: 'chunk', id: w.id, seq: 0, wav, seconds: 1 }); s.pythons[0].emit({ schema: QS, type: 'done', id: w.id }); };
  void s.stream('Listo. Todos pasan. '); await until(() => s.pythons.length === 1, 'python'); s.pythons[0].emit({ schema: QS, type: 'ready' });
  await until(() => synths().length === 1, 'first sentence'); answer(synths()[0]); await until(() => synths().length === 2, 'last sentence');
  await s.settle('Listo. Todos pasan.'); await until(() => plays().length === 1, 'first sentence plays');
  s.audios[0].emit({ schema: AS, type: 'done', id: plays()[0].id }); await quiet();
  assert.equal(existsSync(synths()[1].outDir), true, 'the last sentence is not cancelled');
  answer(synths()[1]); await until(() => plays().length === 2, 'last sentence plays');
  s.audios[0].emit({ schema: AS, type: 'done', id: plays()[1].id }); await until(() => !s.lockHeld(), 'the utterance ends');
  assert.deepEqual(s.notes, []);
});

test('Qwen: an answer whose audio ahead was cancelled while it queued is spoken whole, and leaves no files', async () => {
  const s = session({ qwen: true });
  const synths = () => s.pythons.flatMap(p => p.writes.filter(w => w.type === 'synth'));
  const plays = () => s.audios.flatMap(a => a.writes.filter(w => w.type === 'play'));
  /** Answers the newest synth with one chunk. */
  const answer = () => {
    const w = synths().at(-1), wav = join(w.outDir, `chunk-${w.id}-0.wav`); writeFileSync(wav, 'RIFF');
    s.pythons[0].emit({ schema: QS, type: 'chunk', id: w.id, seq: 0, wav, seconds: 1 }); s.pythons[0].emit({ schema: QS, type: 'done', id: w.id });
  };
  const endPlay = () => { const audio = s.audios.at(-1)!; audio.emit({ schema: AS, type: 'done', id: audio.writes.at(-1).id }); };
  await s.settle('Primera.'); await until(() => s.pythons.length === 1, 'python');
  s.pythons[0].emit({ schema: QS, type: 'ready' }); await until(() => synths().length === 1, 'first synth');
  answer(); await until(() => plays().length === 1, 'first plays');
  // Both queued answers adopt a sentence whose synthesis still waits for the worker; the second one's start cancels the third one's.
  for (const text of ['Segunda uno. Segunda dos.', 'Tercera uno. Tercera dos.']) { await s.stream(`${text} `); await quiet(5); await s.settle(text); await quiet(5); }
  assert.equal(synths().length, 1, 'nothing is synthesized while the first one plays');
  endPlay(); await until(() => synths().at(-1).text === 'Segunda uno.', 'second answer, first sentence');
  answer(); await until(() => synths().at(-1).text === 'Segunda dos.', 'second answer, rest');
  await until(() => plays().length === 2, 'second plays'); endPlay();
  answer(); await until(() => plays().length === 3, 'second rest plays'); endPlay();
  await until(() => synths().at(-1).text.startsWith('Tercera uno.'), 'third answer');
  const from = synths().findLastIndex(w => w.text === 'Segunda dos.') + 1;
  const third = () => synths().slice(from).map(w => w.text).join(' ');
  while (third() !== 'Tercera uno. Tercera dos.') { const seen = synths().length; answer(); await until(() => synths().length > seen, 'the rest of the third answer'); }
  answer(); await until(() => plays().length === 4, 'third plays'); endPlay();
  await until(() => !s.lockHeld(), 'lock released');
  assert.equal(third(), 'Tercera uno. Tercera dos.', 'no sentence of the queued answer is lost');
  assert.deepEqual(s.notes, []);
  await until(() => readdirSync(s.scratch).filter(name => name.startsWith('gentle-speak-prep-')).length === 0, 'prepared files deleted');
});
