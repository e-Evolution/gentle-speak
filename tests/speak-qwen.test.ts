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
import { assertMode } from './helpers/platform.ts';
import assert from 'node:assert/strict';
import { test, mock } from 'node:test';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { DEFAULT_SPEAK_SETTINGS, SPEAK_SETTINGS_SCHEMA } from '../lib/speak-settings.ts';
import { writeEntry } from './helpers/custom-voice-fixture.ts';
import gentleSpeak from '../extensions/gentle-speak.ts';
import { hermetic } from './helpers/hermetic.ts';
import { createQwenSpeech, QWEN_AUDIO_WINDOW } from '../lib/speak-qwen.ts';

const QS = 'gentle.speak.qwen/v1', AS = 'gentle.speak/v1';
// T45: Qwen voices are custom voices (`custom:intima` here), seeded under voices/custom/ with a known transcript.
const voice = { transcript: 'Hola, soy Íntima.' };
const message = { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'Resultado listo.' }] };
// T62: bounded by wall-clock time, not by a count of event-loop turns: real fs work (custom-voice sha256, mkdtemp) can outlast a fixed number of turns on a loaded CI runner.
const until = async (predicate: () => boolean) => { const end = Date.now() + 5000; while (!predicate() && Date.now() < end) await new Promise(r => setImmediate(r)); assert.ok(predicate(), 'condition not reached'); };
function fakeChild() {
  const writes: any[] = [];
  const child: any = Object.assign(new EventEmitter(), { stdin: { write: (line: string) => { writes.push(JSON.parse(line)); return true; } }, stdout: new EventEmitter(), stderr: new EventEmitter(), killed: 0, kill() { child.killed++; return true; } });
  return { child, writes, emit: (m: object) => child.stdout.emit('data', JSON.stringify(m) + '\n') };
}
function harness(opts: { custom?: 'ok' | 'missing' | 'invalid'; voiceId?: string; manifest?: boolean; spawnFailures?: number } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'speak-qwen-ext-'));
  const events = new Map<string, Function>(), shortcuts = new Map<string, any>(), tools = new Map<string, any>();
  const notifications: Array<[string, string]> = [];
  const pythons: Array<ReturnType<typeof fakeChild> & { python: string; script: string }> = [];
  const audios: Array<ReturnType<typeof fakeChild>> = [];
  const piperSpawns: string[] = [];
  let failures = opts.spawnFailures ?? 0;
  const tmp = join(home, 'tmp'); mkdirSync(tmp); // private tmp root: only this harness's dirs are ever counted (T48, L95)
  mkdirSync(join(home, 'voices', 'qwen3'), { recursive: true });
  if (opts.manifest !== false) writeFileSync(join(home, 'voices', 'qwen3', 'manifest.json'), JSON.stringify({ python: '/fake/python3' }));
  if (opts.custom !== 'missing') writeEntry(join(home, 'voices', 'custom'), 'intima', { meta: { label: 'Íntima', transcript: voice.transcript, ...(opts.custom === 'invalid' ? { sha256: '0'.repeat(64) } : {}) } });
  writeFileSync(join(home, 'speak-settings.json'), JSON.stringify({ schema: SPEAK_SETTINGS_SCHEMA, ...DEFAULT_SPEAK_SETTINGS, voice: opts.voiceId ?? 'custom:intima', speed: 1.25 }));
  const ctx = { mode: 'tui', hasUI: true, sessionManager: { getHeader: () => ({ type: 'session' }), getBranch: () => [{ type: 'message', message }] }, ui: { notify: (text: string, level: string) => notifications.push([text, level]) } };
  const dependencies = {
    ...hermetic(home), qwenTmpRoot: tmp,
    modelStatus: async () => ({ state: 'installed', path: '/verified/model' }),
    runtimeStatus: async () => ({ state: 'installed', path: '/verified/runtime' }),
    spawn: () => { const a = fakeChild(); if (opts.voiceId && opts.voiceId.startsWith('es_')) piperSpawns.push('piper'); audios.push(a); return a.child; },
    spawnQwen: (python: string, script: string) => { if (failures > 0) { failures--; throw new Error('spawn failed'); } const p = Object.assign(fakeChild(), { python, script }); pythons.push(p); return p.child; },
  };
  gentleSpeak({ on: (n: string, h: Function) => events.set(n, h), registerCommand() {}, registerShortcut: (k: string, s: any) => shortcuts.set(k, s), registerTool: (t: any) => tools.set(t.name, t) } as any, home, { focusCheck: async () => 'focused', sayAvailable: () => false, ...dependencies } as any);
  const speak = (text = 'Hola mundo.', signal?: AbortSignal) => tools.get('speak').execute('id', { text }, signal, undefined, ctx);
  return { home, tmp, events, shortcuts, tools, notifications, pythons, audios, ctx, speak, piperSpawns, close: () => rmSync(home, { recursive: true, force: true }) };
}
const outDirOf = (p: { writes: any[] }) => p.writes.find(w => w.type === 'synth').outDir as string;

test('Piper voices keep the exact current path and never touch the Qwen route', async () => {
  const h = harness({ voiceId: 'es_MX' });
  try {
    const run = h.speak();
    await until(() => h.audios.length === 1);
    assert.equal(h.pythons.length, 0);
    assert.deepEqual(h.audios[0].writes[0], { schema: AS, type: 'speak', id: 1, text: 'Hola mundo.', speed: 1.25, runtime: '/verified/runtime', model: { root: '/verified/model', name: 'es_MX-claude-high.onnx' } });
    h.audios[0].emit({ schema: AS, type: 'done', id: 1 });
    assert.equal((await run).isError, undefined);
  } finally { h.close(); }
});

test('a Qwen voice that is not usable (missing, invalid sha256, or no Python recorded) notifies why and spawns nothing', async () => {
  for (const [opts, message] of [[{ custom: 'missing' }, /Custom voice "intima" is not installed or is invalid.*Crear voz propia…/], [{ custom: 'invalid' }, /Custom voice "intima" is not installed or is invalid/], [{ manifest: false }, /Custom voice "intima" needs the Qwen Python environment.*README/]] as const) {
    const h = harness(opts);
    try {
      const result = await h.speak();
      assert.equal(result.isError, true);
      assert.equal(h.notifications.length, 1);
      assert.equal(h.notifications[0][1], 'error');
      assert.match(h.notifications[0][0], message);
      assert.equal(h.pythons.length + h.audios.length, 0);
    } finally { h.close(); }
  }
});

test('an installed Qwen voice spawns the manifest python lazily and sends synth with the exact ref and transcript', async () => {
  const h = harness();
  try {
    assert.equal(h.pythons.length, 0, 'nothing starts at registration');
    const run = h.speak('Hola mundo.');
    await until(() => h.pythons.length === 1);
    assert.equal(h.pythons[0].python, '/fake/python3');
    assert.equal(basename(h.pythons[0].script), 'speak-qwen-worker.py');
    assert.equal(h.pythons[0].writes.length, 0, 'waits for ready before synth');
    h.pythons[0].emit({ schema: QS, type: 'ready' });
    await until(() => h.pythons[0].writes.length === 1);
    const synth = h.pythons[0].writes[0];
    assert.deepEqual({ ...synth, outDir: undefined }, { schema: QS, type: 'synth', id: 1, text: 'Hola mundo.', ref: join(h.home, 'voices', 'custom', 'intima', 'reference.wav'), refText: voice.transcript, outDir: undefined, speed: 1.25 });
    assertMode(synth.outDir, 0o700);
    h.events.get('session_shutdown')!({}, h.ctx);
    assert.equal((await run).isError, true);
  } finally { h.close(); }
});

test('chunks are forwarded to the audio worker as play in seq order, and out-of-order chunks are rejected', async () => {
  const h = harness();
  try {
    const run = h.speak();
    await until(() => h.pythons.length === 1);
    const py = h.pythons[0];
    py.emit({ schema: QS, type: 'ready' }); await until(() => py.writes.length === 1);
    const dir = outDirOf(py);
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 0, wav: join(dir, 'chunk-1-0.wav'), seconds: 1 });
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 1, wav: join(dir, 'chunk-1-1.wav'), seconds: 1 });
    await until(() => h.audios[0]?.writes.length === 2);
    assert.deepEqual(h.audios[0].writes, [
      { schema: AS, type: 'play', id: 1, wav: join(dir, 'chunk-1-0.wav'), speed: 1, runtime: '/verified/runtime' },
      { schema: AS, type: 'play', id: 2, wav: join(dir, 'chunk-1-1.wav'), speed: 1, runtime: '/verified/runtime' },
    ]);
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 5, wav: join(dir, 'chunk-1-5.wav'), seconds: 1 });
    const result = await run;
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Invalid Qwen worker response/);
    assert.equal(h.audios[0].writes.length, 2, 'the bad chunk is never played');
  } finally { h.close(); }
});

test('a chunk file is deleted once the audio worker reports done, and speech completes after the last chunk', async () => {
  const h = harness();
  try {
    const run = h.speak();
    await until(() => h.pythons.length === 1);
    const py = h.pythons[0];
    py.emit({ schema: QS, type: 'ready' }); await until(() => py.writes.length === 1);
    const wav = join(outDirOf(py), 'chunk-1-0.wav'); writeFileSync(wav, 'RIFF');
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 0, wav, seconds: 1 });
    py.emit({ schema: QS, type: 'done', id: 1 });
    await until(() => h.audios[0]?.writes.length === 1);
    assert.equal(existsSync(wav), true, 'kept while it has not played');
    h.audios[0].emit({ schema: AS, type: 'done', id: 1 });
    const result = await run;
    assert.equal(result.isError, undefined);
    assert.equal(existsSync(wav), false);
    assert.equal(py.child.killed, 0, 'the synth worker stays warm for the next utterance');
    const again = h.speak('Otra vez.'); await until(() => py.writes.length === 2);
    assert.equal(h.pythons.length, 1, 'second utterance reuses the running worker');
    assert.equal(py.writes[1].id, 2);
    h.events.get('session_shutdown')!({}, h.ctx); await again;
  } finally { h.close(); }
});

test('stop kills the python worker and the audio worker, drops chunks, and the next speech respawns lazily', async () => {
  const h = harness();
  try {
    const run = h.speak();
    await until(() => h.pythons.length === 1);
    const py = h.pythons[0];
    py.emit({ schema: QS, type: 'ready' }); await until(() => py.writes.length === 1);
    const wav = join(outDirOf(py), 'chunk-1-0.wav'); writeFileSync(wav, 'RIFF');
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 0, wav, seconds: 1 });
    await until(() => h.audios.length === 1);
    await h.shortcuts.get(DEFAULT_SPEAK_SETTINGS.shortcuts.stop).handler(h.ctx);
    assert.equal(py.child.killed, 1);
    assert.equal(h.audios[0].child.killed >= 1, true);
    assert.equal(existsSync(wav), false);
    assert.deepEqual([(await run).isError, (await run).content[0].text], [true, 'Speech cancelled.']);
    assert.deepEqual(h.notifications, []);
    const next = h.speak(); await until(() => h.pythons.length === 2);
    h.events.get('session_shutdown')!({}, h.ctx); await next;
  } finally { h.close(); }
});

test('shutdown kills both workers and removes the private temp dir', async () => {
  const h = harness();
  try {
    const run = h.speak();
    await until(() => h.pythons.length === 1);
    const py = h.pythons[0];
    py.emit({ schema: QS, type: 'ready' }); await until(() => py.writes.length === 1);
    const dir = outDirOf(py);
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 0, wav: join(dir, 'chunk-1-0.wav'), seconds: 1 });
    await until(() => h.audios.length === 1);
    assert.equal(existsSync(dir), true);
    h.events.get('session_shutdown')!({}, h.ctx);
    assert.equal(py.child.killed, 1);
    assert.equal(h.audios[0].child.killed >= 1, true);
    assert.equal(existsSync(dir), false);
    await run;
  } finally { h.close(); }
});

test('Qwen speech keeps the interactive-parent guard: non-TUI and child sessions spawn nothing', async () => {
  const h = harness();
  try {
    for (const ctx of [{ ...h.ctx, mode: 'rpc' }, { ...h.ctx, sessionManager: { ...h.ctx.sessionManager, getHeader: () => ({ type: 'session', parentSession: '/p.jsonl' }) } }]) {
      const result = await h.tools.get('speak').execute('id', { text: 'Hola' }, undefined, undefined, ctx);
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /interactive parent TUI/);
    }
    assert.equal(h.pythons.length + h.audios.length + h.notifications.length, 0);
  } finally { h.close(); }
});

// ---- timeouts and failure paths (fake clock; no real python) ----
const READY_MS = 180_000, IDLE_MS = 120_000, PLAYBACK_MS = 150_000;
const withClock = async (body: () => Promise<void>) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try { await body(); } finally { mock.timers.reset(); }
};
const ready = async (h: ReturnType<typeof harness>, n = 0) => { await until(() => h.pythons.length > n); const py = h.pythons[n]; py.emit({ schema: QS, type: 'ready' }); await until(() => py.writes.length >= 1); return py; };
/** Runs one automatic utterance the way agent_settled does, so failures reach the user as notifications. */
const auto = (h: ReturnType<typeof harness>) => {
  writeFileSync(join(h.home, 'speak-settings.json'), JSON.stringify({ schema: SPEAK_SETTINGS_SCHEMA, ...DEFAULT_SPEAK_SETTINGS, enabled: true, mode: 'all', voice: 'custom:intima', speed: 1.25 }));
  return h.events.get('agent_settled')!({ aborted: false }, h.ctx) as Promise<void>;
};
const errorNotes = (h: ReturnType<typeof harness>) => h.notifications.filter(n => n[1] === 'error');
/** Automatic speech plays in the background, so its failure is seen as the notification, not as the end of the handler. */
const failed = (h: ReturnType<typeof harness>) => until(() => errorNotes(h).length > 0);

test('playback time is never counted against synthesis: long playback after fast synthesis completes without a timeout', async () => {
  await withClock(async () => {
    const h = harness();
    try {
      const run = h.speak();
      const py = await ready(h);
      const dir = outDirOf(py);
      for (let i = 0; i < 3; i++) py.emit({ schema: QS, type: 'chunk', id: 1, seq: i, wav: join(dir, `chunk-1-${i}.wav`), seconds: 120 });
      py.emit({ schema: QS, type: 'done', id: 1 });
      await until(() => h.audios[0]?.writes.length === 3);
      for (const id of [1, 2, 3]) { // 369 s of legitimate playback in the longest parts the audio worker accepts, past the old 300 s utterance timeout
        mock.timers.tick(123_000);
        assert.deepEqual([py.child.killed, h.audios[0].child.killed], [0, 0]);
        h.audios[0].emit({ schema: AS, type: 'done', id });
      }
      const result = await run;
      assert.equal(result.isError, undefined);
      assert.equal(result.content[0].text, 'Speech completed.');
      assert.equal(py.child.killed, 0, 'the synth worker stays warm');
    } finally { h.close(); }
  });
});

const OK_TEXT = 'Speech completed.';
/** Every failure must leave no `play` traffic, no chunk files, and no stuck state: the next utterance respawns cleanly. */
async function assertRecovers(h: ReturnType<typeof harness>, pythonsBefore: number, audiosBefore: number) {
  const again = h.speak('Otra vez.');
  const py = await ready(h, pythonsBefore);
  assert.equal(h.pythons.length, pythonsBefore + 1, 'a fresh synth worker was spawned');
  assert.equal(py.writes[0].id, 2);
  const wav = join(outDirOf(py), 'chunk-2-0.wav'); writeFileSync(wav, 'RIFF');
  py.emit({ schema: QS, type: 'chunk', id: 2, seq: 0, wav, seconds: 1 });
  py.emit({ schema: QS, type: 'done', id: 2 });
  await until(() => h.audios.length === audiosBefore + 1 && h.audios[audiosBefore].writes.length === 1);
  h.audios[audiosBefore].emit({ schema: AS, type: 'done', id: h.audios[audiosBefore].writes[0].id });
  const result = await again;
  assert.deepEqual([result.isError, result.content[0].text], [undefined, OK_TEXT]);
  assert.equal(existsSync(wav), false);
}
/** Starts an utterance and drives it to "one chunk is playing", returning what the failure assertions need. */
async function playing(h: ReturnType<typeof harness>) {
  await auto(h);
  const py = await ready(h);
  const dir = outDirOf(py), wav = join(dir, 'chunk-1-0.wav'); writeFileSync(wav, 'RIFF');
  py.emit({ schema: QS, type: 'chunk', id: 1, seq: 0, wav, seconds: 1 });
  await until(() => h.audios[0]?.writes.length === 1);
  return { py, dir, wav, audio: h.audios[0] };
}
const lateTrafficIgnored = (h: ReturnType<typeof harness>, py: any, dir: string, plays: number) => {
  py.emit({ schema: QS, type: 'chunk', id: 1, seq: 1, wav: join(dir, 'chunk-1-1.wav'), seconds: 1 });
  py.emit({ schema: QS, type: 'done', id: 1 });
  assert.equal(h.audios.reduce((n, a) => n + a.writes.length, 0), plays, 'no further play writes after the failure');
};

test('failure: the python spawn fails -> error notification, no workers, no temp dir leaked, next utterance respawns', async () => {
  const h = harness({ spawnFailures: 1 });
  const leftovers = () => readdirSync(h.tmp).filter(n => n.startsWith('gentle-speak-')).length;
  const before = leftovers();
  try {
    await auto(h); await failed(h);
    assert.deepEqual(h.notifications, [['Qwen worker could not start.', 'error']]);
    assert.equal(h.pythons.length + h.audios.length, 0, 'no child was created');
    assert.equal(leftovers(), before, 'the private temp dir was removed');
    h.notifications.length = 0;
    await assertRecovers(h, 0, 0);
    assert.deepEqual(h.notifications, []);
    h.events.get('session_shutdown')!({}, h.ctx);
  } finally { h.close(); }
});

test('failure: the worker emits error for the synth -> notified, python and audio killed, chunk removed, nothing more played, respawns', async () => {
  await withClock(async () => {
    const h = harness();
    try {
      const { py, dir, wav, audio } = await playing(h);
      py.emit({ schema: QS, type: 'error', id: 1, code: 'synth' });
      await failed(h);
      assert.deepEqual(errorNotes(h), [['Qwen synthesis failed. Check that mlx-audio and the model are installed (see README, "Qwen voices").', 'error']]);
      assert.equal(py.child.killed, 1);
      assert.equal(audio.child.killed, 1);
      assert.equal(existsSync(wav), false);
      lateTrafficIgnored(h, py, dir, 1);
      await assertRecovers(h, 1, 1);
      assert.equal(existsSync(dir), false, 'the previous utterance directory is gone once the next one starts');
      h.events.get('session_shutdown')!({}, h.ctx);
    } finally { h.close(); }
  });
});

test('failure: the worker crashes mid-synthesis -> notified, exited python is not killed again, audio killed, chunk removed, respawns', async () => {
  const h = harness();
  try {
    const { py, dir, wav, audio } = await playing(h);
    py.child.emit('exit', 1, null);
    await failed(h);
    assert.deepEqual(errorNotes(h), [['Qwen worker exited before speech finished.', 'error']]);
    assert.equal(py.child.killed, 0, 'an already-exited worker is not killed');
    assert.equal(audio.child.killed, 1);
    assert.equal(existsSync(wav), false);
    lateTrafficIgnored(h, py, dir, 1);
    await assertRecovers(h, 1, 1);
    assert.equal(existsSync(dir), false);
    h.events.get('session_shutdown')!({}, h.ctx);
  } finally { h.close(); }
});

test('failure: ready never arrives -> readiness timeout, python killed, no synth and no audio, respawns', async () => {
  await withClock(async () => {
    const h = harness();
    try {
      await auto(h);
      await until(() => h.pythons.length === 1);
      const py = h.pythons[0];
      mock.timers.tick(READY_MS - 1);
      assert.deepEqual(h.notifications, []);
      mock.timers.tick(1);
      await failed(h);
      assert.deepEqual(errorNotes(h), [['Qwen worker did not become ready.', 'error']]);
      assert.equal(py.child.killed, 1);
      assert.equal(py.writes.length, 0, 'synth is never sent');
      assert.equal(h.audios.length, 0);
      py.emit({ schema: QS, type: 'ready' });
      assert.equal(py.writes.length, 0, 'a late ready from the dead worker does nothing');
      await assertRecovers(h, 1, 0);
      h.events.get('session_shutdown')!({}, h.ctx);
    } finally { h.close(); }
  });
});

test('failure: no chunk within the progress timeout -> timed out, killed, chunk removed; every chunk re-arms the timer', async () => {
  await withClock(async () => {
    const h = harness();
    try {
      const { py, dir, wav, audio } = await playing(h);
      mock.timers.tick(IDLE_MS - 1);
      py.emit({ schema: QS, type: 'chunk', id: 1, seq: 1, wav: join(dir, 'chunk-1-1.wav'), seconds: 1 });
      await until(() => audio.writes.length === 2);
      audio.emit({ schema: AS, type: 'done', id: 1 }); // playback goes on: only the synthesis is stuck
      mock.timers.tick(IDLE_MS - 1);
      assert.deepEqual(h.notifications, [], 'a chunk reset the progress timer');
      mock.timers.tick(1);
      await failed(h);
      assert.deepEqual(errorNotes(h), [['Qwen worker timed out.', 'error']]);
      assert.equal(py.child.killed, 1);
      assert.equal(audio.child.killed, 1);
      assert.equal(existsSync(wav), false);
      lateTrafficIgnored(h, py, dir, 2);
      await assertRecovers(h, 1, 1);
      h.events.get('session_shutdown')!({}, h.ctx);
    } finally { h.close(); }
  });
});

test('failure: the audio worker reports a playback error -> notified, both children killed, chunk removed, nothing more played, respawns', async () => {
  const h = harness();
  try {
    const { py, dir, wav, audio } = await playing(h);
    audio.emit({ schema: AS, type: 'error', id: 1, code: 'playback' });
    await failed(h);
    assert.deepEqual(errorNotes(h), [['Audio playback failed.', 'error']]);
    assert.equal(py.child.killed, 1);
    assert.equal(audio.child.killed, 1);
    assert.equal(existsSync(wav), false);
    lateTrafficIgnored(h, py, dir, 1);
    await assertRecovers(h, 1, 1);
    assert.equal(h.audios.length, 2, 'the audio worker is respawned too');
    h.events.get('session_shutdown')!({}, h.ctx);
  } finally { h.close(); }
});

test('failure: the audio worker stops answering -> playback timeout, notified, both children killed and the queue goes on; every finished part re-arms it', async () => {
  await withClock(async () => {
    const h = harness();
    try {
      const { py, dir, wav, audio } = await playing(h);
      py.emit({ schema: QS, type: 'chunk', id: 1, seq: 1, wav: join(dir, 'chunk-1-1.wav'), seconds: 1 });
      py.emit({ schema: QS, type: 'done', id: 1 });
      await until(() => audio.writes.length === 2);
      const queued = h.speak('En cola.');
      mock.timers.tick(PLAYBACK_MS - 1);
      audio.emit({ schema: AS, type: 'done', id: 1 });
      mock.timers.tick(PLAYBACK_MS - 1);
      assert.deepEqual(h.notifications, [], 'a finished part reset the playback timer');
      mock.timers.tick(1);
      await failed(h);
      assert.deepEqual(errorNotes(h), [['Audio playback failed: the audio process stopped responding.', 'error']]);
      assert.deepEqual([py.child.killed, audio.child.killed, existsSync(wav)], [1, 1, false]);
      const next = await ready(h, 1);
      assert.equal(next.writes[0].text, 'En cola.', 'the queued utterance starts');
      h.events.get('session_shutdown')!({}, h.ctx); await queued;
    } finally { h.close(); }
  });
});

test('replay: late messages of an aborted request id are ignored; the request queued behind it speaks normally', async () => {
  const h = harness();
  try {
    const caller = new AbortController(), first = h.speak('Primero.', caller.signal);
    const py = await ready(h);
    const oldDir = outDirOf(py);
    const second = h.speak('Segundo.'); caller.abort();
    await until(() => py.writes.filter(w => w.type === 'synth').length === 2); // the warm synth worker is reused
    assert.equal((await first).content[0].text, 'Speech cancelled.');
    assert.equal(py.child.killed, 0);
    const synth = py.writes.filter(w => w.type === 'synth')[1];
    assert.equal(synth.id, 2);
    // The old synthesis is still finishing in the same worker: its late traffic must not fail request 2.
    py.emit({ schema: QS, type: 'error', id: 1, message: 'output dir removed' });
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 5, wav: join(oldDir, 'chunk-1-5.wav'), seconds: 1 });
    py.emit({ schema: QS, type: 'done', id: 1 });
    assert.equal(h.audios.length, 0, 'no playback was started for the aborted request');
    const wav = join(synth.outDir, 'chunk-2-0.wav'); writeFileSync(wav, 'RIFF');
    py.emit({ schema: QS, type: 'chunk', id: 2, seq: 0, wav, seconds: 1 });
    py.emit({ schema: QS, type: 'done', id: 2 });
    await until(() => h.audios.length === 1 && h.audios[0].writes.length === 1);
    h.audios[0].emit({ schema: AS, type: 'done', id: h.audios[0].writes[0].id });
    const result = await second;
    assert.deepEqual([result.isError, result.content[0].text], [undefined, OK_TEXT]);
    assert.equal(py.child.killed, 0);
  } finally { h.close(); }
});

test('replay: a message with an id that was never issued still fails the request as invalid', async () => {
  for (const bad of [{ type: 'error', id: 7 }, { type: 'done', id: 7 }, { type: 'chunk', id: 7, seq: 0, wav: '/x/y.wav', seconds: 1 }]) {
    const h = harness();
    try {
      const first = h.speak('Primero.');
      const py = await ready(h);
      py.emit({ schema: QS, ...bad });
      const result = await first;
      assert.deepEqual([result.isError, result.content[0].text], [true, 'Invalid Qwen worker response.'], JSON.stringify(bad));
    } finally { h.close(); }
  }
});

test('the audio worker error cause reaches the user: `Audio playback failed: <cause>.`, bounded and without paths; no cause keeps the bare message', async () => {
  const cases: Array<[unknown, string]> = [
    ['Sample rate update timed out', 'Audio playback failed: Sample rate update timed out.'],
    ['x'.repeat(500), `Audio playback failed: ${'x'.repeat(120)}.`],
    ['bad /Users/me/file now', 'Audio playback failed: bad now.'],
    ['', 'Audio playback failed.'],
    [42, 'Audio playback failed.'],
    [undefined, 'Audio playback failed.'],
  ];
  for (const [cause, text] of cases) {
    const h = harness();
    try {
      const { audio } = await playing(h);
      audio.emit({ schema: AS, type: 'error', id: 1, code: 'playback', ...(cause === undefined ? {} : { cause }) });
      await failed(h);
      assert.deepEqual(errorNotes(h), [[text, 'error']], String(cause).slice(0, 20));
    } finally { h.close(); }
  }
});

test('S9: a Qwen utterance holds the single-voice lock for its whole duration and releases it on done and on stop', async () => {
  const h = harness();
  try {
    const locked = () => existsSync(join(h.home, 'voice.lock'));
    const run = h.speak();
    await until(() => h.pythons.length === 1);
    assert.equal(locked(), true, 'held before synthesis starts');
    const py = h.pythons[0];
    py.emit({ schema: QS, type: 'ready' }); await until(() => py.writes.length === 1);
    const wav = join(outDirOf(py), 'chunk-1-0.wav'); writeFileSync(wav, 'RIFF');
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 0, wav, seconds: 1 });
    py.emit({ schema: QS, type: 'done', id: 1 });
    await until(() => h.audios.length === 1 && h.audios[0].writes.length === 1);
    assert.equal(locked(), true, 'still held while playing');
    h.audios[0].emit({ schema: AS, type: 'done', id: h.audios[0].writes[0].id });
    assert.equal((await run).isError, undefined);
    await until(() => !locked());
    const again = h.speak();
    await until(() => h.pythons.length >= 1 && locked());
    await h.shortcuts.get(DEFAULT_SPEAK_SETTINGS.shortcuts.stop).handler(h.ctx);
    assert.equal((await again).content[0].text, 'Speech cancelled.');
    await until(() => !locked());
  } finally { h.events.get('session_shutdown')!({}, h.ctx); h.close(); }
});

test('streamed parts: every part plays in arrival order, and speech finishes only after worker done and the last play', async () => {
  const h = harness();
  try {
    const run = h.speak();
    await until(() => h.pythons.length === 1);
    const py = h.pythons[0];
    py.emit({ schema: QS, type: 'ready' }); await until(() => py.writes.length === 1);
    const dir = outDirOf(py);
    const wavs = [0, 1, 2].map(i => join(dir, `chunk-1-${i}.wav`)); wavs.forEach(w => writeFileSync(w, 'RIFF'));
    let outcome: any; run.then(r => { outcome = r; });
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 0, wav: wavs[0], seconds: 2 });
    await until(() => h.audios[0]?.writes.length === 1);
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 1, wav: wavs[1], seconds: 2 });
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 2, wav: wavs[2], seconds: 2 });
    py.emit({ schema: QS, type: 'done', id: 1 });
    await until(() => h.audios[0].writes.length === 3);
    assert.deepEqual(h.audios[0].writes.map(w => w.wav), wavs, 'played in arrival order');
    h.audios[0].emit({ schema: AS, type: 'done', id: 1 }); h.audios[0].emit({ schema: AS, type: 'done', id: 2 });
    await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
    assert.equal(outcome, undefined, 'worker done alone does not finish while a chunk is still playing');
    assert.equal(existsSync(wavs[2]), true);
    h.audios[0].emit({ schema: AS, type: 'done', id: 3 });
    assert.equal((await run).isError, undefined);
    assert.deepEqual(wavs.map(existsSync), [false, false, false]);
  } finally { h.close(); }
});

test('streamed parts: a duplicate seq is rejected as invalid and the repeated part is never played', async () => {
  const h = harness();
  try {
    const run = h.speak();
    await until(() => h.pythons.length === 1);
    const py = h.pythons[0];
    py.emit({ schema: QS, type: 'ready' }); await until(() => py.writes.length === 1);
    const dir = outDirOf(py);
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 0, wav: join(dir, 'chunk-1-0.wav'), seconds: 2 });
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 0, wav: join(dir, 'chunk-1-0.wav'), seconds: 2 });
    const result = await run;
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Invalid Qwen worker response/);
    assert.equal(h.audios[0].writes.length, 1);
  } finally { h.close(); }
});

test('streamed parts + replay: parts of an aborted id that arrive mid-stream are ignored; the id queued behind it plays its own parts', async () => {
  const h = harness();
  try {
    const caller = new AbortController(), first = h.speak('Primera.', caller.signal);
    await until(() => h.pythons.length === 1);
    const py = h.pythons[0];
    py.emit({ schema: QS, type: 'ready' }); await until(() => py.writes.length === 1);
    const dir = outDirOf(py);
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 0, wav: join(dir, 'chunk-1-0.wav'), seconds: 2 });
    await until(() => h.audios[0]?.writes.length === 1);
    const second = h.speak('Segunda.'); caller.abort();
    assert.equal((await first).content[0].text, 'Speech cancelled.');
    await until(() => py.writes.length === 2);
    py.emit({ schema: QS, type: 'chunk', id: 1, seq: 1, wav: join(dir, 'chunk-1-1.wav'), seconds: 2 }); // late part of id 1
    py.emit({ schema: QS, type: 'done', id: 1 });
    py.emit({ schema: QS, type: 'chunk', id: 2, seq: 0, wav: join(outDirOf({ writes: [py.writes[1]] }), 'chunk-2-0.wav'), seconds: 2 });
    py.emit({ schema: QS, type: 'chunk', id: 2, seq: 1, wav: join(outDirOf({ writes: [py.writes[1]] }), 'chunk-2-1.wav'), seconds: 2 });
    py.emit({ schema: QS, type: 'done', id: 2 });
    await until(() => h.audios.at(-1)!.writes.length === 2);
    const audio = h.audios.at(-1)!;
    audio.emit({ schema: AS, type: 'done', id: 3 }); // play ids continue across utterances: parts of id 2 are play ids 2 and 3
    audio.emit({ schema: AS, type: 'done', id: 2 });
    assert.equal((await second).isError, undefined);
  } finally { h.close(); }
});

// ---- T30a: prepare (synthesize without playing) and speakPrepared, driven directly through createQwenSpeech ----
const tickMany = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
function direct() {
  const root = mkdtempSync(join(tmpdir(), 'speak-qwen-prep-'));
  const pythons: Array<ReturnType<typeof fakeChild>> = [], audios: Array<ReturnType<typeof fakeChild>> = [];
  const qwen = createQwenSpeech({ tmpRoot: root, spawnPython: () => { const p = fakeChild(); pythons.push(p); return p.child; }, spawnAudio: () => { const a = fakeChild(); audios.push(a); return a.child; } });
  const base = { python: '/fake/python3', ref: '/ref.wav', refText: 'ref', speed: 1.25 };
  const synths = () => pythons.flatMap(p => p.writes.filter(w => w.type === 'synth'));
  const chunk = (py: ReturnType<typeof fakeChild>, id: number, seq: number) => {
    const wav = join(synths().find(w => w.id === id).outDir, `chunk-${id}-${seq}.wav`); writeFileSync(wav, 'RIFF');
    py.emit({ schema: QS, type: 'chunk', id, seq, wav, seconds: 1 }); return wav;
  };
  const leftovers = () => readdirSync(root);
  return { root, pythons, audios, qwen, base, synths, chunk, leftovers, close: () => { qwen.dispose(); rmSync(root, { recursive: true, force: true }); } };
}
const readyOne = async (d: ReturnType<typeof direct>, count = 1) => { await until(() => d.pythons.length === 1); d.pythons[0].emit({ schema: QS, type: 'ready' }); await until(() => d.synths().length === count); };

test('prepare synthesizes WAV chunks in order without spawning the audio worker or playing', async () => {
  const d = direct();
  try {
    const result = d.qwen.prepare({ ...d.base, text: 'Hola. Adios.' });
    await readyOne(d);
    assert.deepEqual({ ...d.synths()[0], outDir: undefined }, { schema: QS, type: 'synth', id: 1, text: 'Hola. Adios.', ref: '/ref.wav', refText: 'ref', outDir: undefined, speed: 1.25 });
    const a = d.chunk(d.pythons[0], 1, 0), b = d.chunk(d.pythons[0], 1, 1);
    d.pythons[0].emit({ schema: QS, type: 'done', id: 1 });
    assert.deepEqual(await result, { ok: true, wavs: [a, b] });
    assert.equal(d.audios.length, 0, 'nothing plays');
    assert.equal(existsSync(a) && existsSync(b), true, 'the files wait for speakPrepared or discard');
    d.qwen.discard([a, b]);
    assert.equal(existsSync(a) || existsSync(b), false);
    assert.deepEqual(d.leftovers(), [], 'discarding every WAV removes the prepare directory');
  } finally { d.close(); }
});

test('prepare rejects an out-of-order chunk, deleting what it wrote and not reusing the worker', async () => {
  const d = direct();
  try {
    const bad = d.qwen.prepare({ ...d.base, text: 'Uno.' });
    await readyOne(d);
    const first = d.chunk(d.pythons[0], 1, 0);
    d.chunk(d.pythons[0], 1, 5);
    assert.deepEqual(await bad, { ok: false, message: 'Invalid Qwen worker response.' });
    assert.equal(existsSync(first), false);
    assert.equal(d.pythons[0].child.killed, 1);
    assert.deepEqual(d.leftovers(), []);
  } finally { d.close(); }
});

test('cancelling a prepare through its AbortSignal resolves cancelled and deletes its WAVs but keeps the worker warm', async () => {
  const d = direct();
  try {
    const controller = new AbortController();
    const result = d.qwen.prepare({ ...d.base, text: 'Uno.', signal: controller.signal });
    await readyOne(d);
    const wav = d.chunk(d.pythons[0], 1, 0);
    controller.abort();
    assert.deepEqual(await result, { ok: false, message: 'Speech cancelled.', cancelled: true });
    assert.equal(existsSync(wav), false);
    assert.deepEqual(d.leftovers(), []);
    assert.equal(d.pythons[0].child.killed, 0);
    const already = await d.qwen.prepare({ ...d.base, text: 'Dos.', signal: controller.signal });
    assert.equal(already.ok === false && already.cancelled, true, 'an already-aborted signal never starts');
    assert.equal(d.synths().length, 1);
  } finally { d.close(); }
});

test('speakPrepared plays the prepared WAVs in order, then synthesizes and plays the remainder', async () => {
  const d = direct();
  try {
    const prep = d.qwen.prepare({ ...d.base, text: 'Uno.' });
    await readyOne(d);
    const a = d.chunk(d.pythons[0], 1, 0), b = d.chunk(d.pythons[0], 1, 1);
    d.pythons[0].emit({ schema: QS, type: 'done', id: 1 });
    assert.equal((await prep).ok, true);
    const run = d.qwen.speakPrepared({ ...d.base, wavs: [a, b], remainderText: ' Dos tres. ', runtime: '/rt' });
    await until(() => d.audios[0]?.writes.length === 2 && d.synths().length === 2);
    assert.deepEqual(d.audios[0].writes, [
      { schema: AS, type: 'play', id: 1, wav: a, speed: 1, runtime: '/rt' },
      { schema: AS, type: 'play', id: 2, wav: b, speed: 1, runtime: '/rt' },
    ]);
    assert.deepEqual([d.synths()[1].id, d.synths()[1].text], [2, 'Dos tres.']);
    assert.equal(d.pythons.length, 1, 'the same warm worker');
    const c = d.chunk(d.pythons[0], 2, 0);
    await until(() => d.audios[0].writes.length === 3);
    assert.equal(d.audios[0].writes[2].wav, c);
    d.pythons[0].emit({ schema: QS, type: 'done', id: 2 });
    for (const id of [1, 2, 3]) d.audios[0].emit({ schema: AS, type: 'done', id });
    assert.deepEqual(await run, { ok: true });
    assert.equal([a, b, c].some(existsSync), false, 'every WAV is deleted once played');
    assert.deepEqual(d.leftovers().filter(name => name.startsWith('gentle-speak-prep-')), [], 'the prepare directory is gone');
  } finally { d.close(); }
});

test('speakPrepared with an empty remainder plays the WAVs and synthesizes nothing', async () => {
  const d = direct();
  try {
    const prep = d.qwen.prepare({ ...d.base, text: 'Uno.' });
    await readyOne(d);
    const a = d.chunk(d.pythons[0], 1, 0);
    d.pythons[0].emit({ schema: QS, type: 'done', id: 1 }); await prep;
    const run = d.qwen.speakPrepared({ ...d.base, wavs: [a], remainderText: '', runtime: '/rt' });
    await until(() => d.audios[0]?.writes.length === 1);
    d.audios[0].emit({ schema: AS, type: 'done', id: 1 });
    assert.deepEqual(await run, { ok: true });
    assert.equal(d.synths().length, 1);
    assert.equal(existsSync(a), false);
  } finally { d.close(); }
});

test('a failing audio worker fails speakPrepared with the same outcome shape as speak and deletes the WAVs', async () => {
  const d = direct();
  try {
    const prep = d.qwen.prepare({ ...d.base, text: 'Uno.' });
    await readyOne(d);
    const a = d.chunk(d.pythons[0], 1, 0);
    d.pythons[0].emit({ schema: QS, type: 'done', id: 1 }); await prep;
    const run = d.qwen.speakPrepared({ ...d.base, wavs: [a], remainderText: '', runtime: '/rt' });
    await until(() => d.audios[0]?.writes.length === 1);
    d.audios[0].emit({ schema: AS, type: 'error', id: 1, cause: 'device gone' });
    assert.deepEqual(await run, { ok: false, message: 'Audio playback failed: device gone.' });
    assert.equal(existsSync(a), false);
  } finally { d.close(); }
});

// S19: the audio worker queues at most 64 plays; a long prepared reply is fed through a small window instead of all at once.
const preparedMany = async (d: ReturnType<typeof direct>, count: number) => {
  const prep = d.qwen.prepare({ ...d.base, text: 'Largo.' });
  await readyOne(d);
  const wavs = Array.from({ length: count }, (_, seq) => d.chunk(d.pythons[0], 1, seq));
  d.pythons[0].emit({ schema: QS, type: 'done', id: 1 }); await prep;
  return wavs;
};
test('S19: a long prepared reply keeps at most a small window of parts in the audio worker and plays every part in order', async () => {
  const d = direct();
  try {
    assert.ok(QWEN_AUDIO_WINDOW >= 2 && QWEN_AUDIO_WINDOW < 64, 'the window stays well under the worker queue cap');
    const wavs = await preparedMany(d, 70);
    const run = d.qwen.speakPrepared({ ...d.base, wavs, remainderText: '', runtime: '/rt' });
    await until(() => d.audios[0]?.writes.length === QWEN_AUDIO_WINDOW);
    await tickMany();
    assert.equal(d.audios[0].writes.length, QWEN_AUDIO_WINDOW, 'no more than the window is sent before a part finishes');
    for (let done = 1; done <= wavs.length; done++) {
      const sent = d.audios[0].writes;
      assert.ok(sent.length - (done - 1) <= QWEN_AUDIO_WINDOW, `at most the window in flight before done ${done}`);
      d.audios[0].emit({ schema: AS, type: 'done', id: sent[done - 1].id });
      await tickMany();
    }
    assert.deepEqual(await run, { ok: true });
    assert.deepEqual(d.audios[0].writes.map(w => w.wav), wavs, 'every part, once, in order');
    assert.equal(wavs.some(existsSync), false, 'every played part is deleted');
  } finally { d.close(); }
});

test('S19: a playback failure with parts still waiting for the window deletes them and plays nothing more', async () => {
  const d = direct();
  try {
    const wavs = await preparedMany(d, QWEN_AUDIO_WINDOW + 5);
    const run = d.qwen.speakPrepared({ ...d.base, wavs, remainderText: '', runtime: '/rt' });
    await until(() => d.audios[0]?.writes.length === QWEN_AUDIO_WINDOW);
    d.audios[0].emit({ schema: AS, type: 'error', id: 1, code: 'playback', cause: 'output device stopped responding' });
    assert.deepEqual(await run, { ok: false, message: 'Audio playback failed: output device stopped responding.' });
    await tickMany();
    assert.equal(d.audios[0].writes.length, QWEN_AUDIO_WINDOW, 'waiting parts are never sent');
    assert.equal(wavs.some(existsSync), false, 'sent and waiting parts are all deleted');
  } finally { d.close(); }
});

test('S19: a long prepared reply plays every part through the real audio worker without a queue-full refusal', async () => {
  const require = createRequire(import.meta.url);
  const { runSpeakWorker } = require('../scripts/speak-worker.cjs');
  const runtime = mkdtempSync(join(tmpdir(), 'speak-qwen-rt-'));
  mkdirSync(join(runtime, 'node_modules', 'node-cpal'), { recursive: true }); writeFileSync(join(runtime, 'node_modules', 'node-cpal', 'index.js'), 'mock');
  const played: number[] = [], replies: any[] = [];
  const cpal = { SampleFormat: { F32: 'f32' }, defaultHost() { return { close() {}, defaultOutputDevice() { return {
    defaultOutputConfig: () => ({ sampleFormat: () => 'f32', config: () => ({ channels: 1, sampleRate: 16000 }) }),
    supportedOutputConfigs() { return []; },
    buildOutputStream(_c: any, _f: any, callback: any) { return { play() { played.push(1); setImmediate(() => { callback(new Float32Array(8)); callback(new Float32Array(8)); }); }, close() {} }; },
    close() {} }; } }; } };
  const root = mkdtempSync(join(tmpdir(), 'speak-qwen-e2e-'));
  const pythons: Array<ReturnType<typeof fakeChild>> = [];
  const qwen = createQwenSpeech({ tmpRoot: root, spawnPython: () => { const p = fakeChild(); pythons.push(p); return p.child; }, spawnAudio: () => {
    const input = new PassThrough();
    const child: any = Object.assign(new EventEmitter(), { stdin: { write: (line: string) => input.write(line) }, stdout: new EventEmitter(), stderr: new EventEmitter(), kill() { input.end(); return true; } });
    runSpeakWorker({ input, write: (line: string) => { replies.push(JSON.parse(line)); child.stdout.emit('data', line); }, exit: () => {}, loadModule: () => cpal });
    return child;
  } });
  try {
    const parts = 70;
    const prep = qwen.prepare({ python: '/fake/python3', ref: '/ref.wav', refText: 'ref', speed: 1, text: 'Largo.' });
    await until(() => pythons.length === 1); pythons[0].emit({ schema: QS, type: 'ready' });
    await until(() => pythons[0].writes.some(w => w.type === 'synth'));
    const outDir = pythons[0].writes.find(w => w.type === 'synth').outDir;
    const pcm = Buffer.alloc(4); pcm.writeInt16LE(1000, 0); pcm.writeInt16LE(-1000, 2);
    const header = Buffer.alloc(44);
    header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVE', 8); header.write('fmt ', 12); header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(16000, 24); header.writeUInt32LE(32000, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
    header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
    const wavs = Array.from({ length: parts }, (_, seq) => {
      const wav = join(outDir, `chunk-1-${seq}.wav`); writeFileSync(wav, Buffer.concat([header, pcm]));
      pythons[0].emit({ schema: QS, type: 'chunk', id: 1, seq, wav, seconds: 2 }); return wav;
    });
    pythons[0].emit({ schema: QS, type: 'done', id: 1 });
    const prepared = await prep; assert.equal(prepared.ok, true);
    assert.deepEqual(await qwen.speakPrepared({ python: '/fake/python3', ref: '/ref.wav', refText: 'ref', speed: 1, wavs, remainderText: '', runtime }), { ok: true });
    assert.equal(played.length, parts, 'every part reached the output device');
    assert.deepEqual(replies.filter(r => r.type === 'error'), [], 'no queue-full or playback error');
    assert.equal(wavs.some(existsSync), false);
  } finally { qwen.dispose(); rmSync(root, { recursive: true, force: true }); rmSync(runtime, { recursive: true, force: true }); }
});

// S19 regression probes from the independent verification of 804d4fd (L148).
const inFlightOf = (a: any, doneCount: number) => a.writes.length - doneCount;

test('S19 (verify P1): window + adopted prepare onPart + remainder synthesis interleaved: strict order, never > QWEN_AUDIO_WINDOW in flight', async () => {
  const d = direct();
  try {
    const initial = await preparedMany(d, QWEN_AUDIO_WINDOW + 2);
    const second = d.qwen.prepare({ ...d.base, text: 'Dos.' });
    await until(() => d.synths().length === 2);
    const b: string[] = [d.chunk(d.pythons[0], 2, 0), d.chunk(d.pythons[0], 2, 1)]; // finished before adoption (replayed via onPart)
    const run = d.qwen.speakPrepared({ ...d.base, wavs: initial, inflight: second.handle, remainderText: 'Tres.', runtime: '/rt' });
    await until(() => d.audios[0]?.writes.length === QWEN_AUDIO_WINDOW);
    await tickMany(); assert.equal(d.audios[0].writes.length, QWEN_AUDIO_WINDOW);
    let done = 0; const a = d.audios[0];
    const ack = async () => { a.emit({ schema: AS, type: 'done', id: a.writes[done].id }); done++; await tickMany(); assert.ok(inFlightOf(a, done) <= QWEN_AUDIO_WINDOW, 'window'); };
    await ack();
    b.push(d.chunk(d.pythons[0], 2, 2)); await tickMany();       // part arrives while window full
    await ack(); await ack();
    b.push(d.chunk(d.pythons[0], 2, 3)); await tickMany();
    d.pythons[0].emit({ schema: QS, type: 'done', id: 2 });
    await until(() => d.synths().length === 3);
    const c: string[] = [];
    for (let s = 0; s < 6; s++) { c.push(d.chunk(d.pythons[0], 3, s)); await tickMany(); if (s % 2) await ack(); }
    d.pythons[0].emit({ schema: QS, type: 'done', id: 3 }); await tickMany();
    let resolved = false; run.then(() => { resolved = true; });
    const expected = [...initial, ...b, ...c];
    while (done < expected.length) { assert.equal(resolved, false, `resolved early at done ${done}`); await ack(); }
    assert.deepEqual(await run, { ok: true });
    assert.deepEqual(a.writes.map((w: any) => w.wav), expected, 'strict order');
    assert.equal(expected.some(existsSync), false);
  } finally { d.close(); }
});

test('S19 (verify P2): done for an unknown or repeated id sends nothing from the waiting list', async () => {
  const d = direct();
  try {
    const wavs = await preparedMany(d, QWEN_AUDIO_WINDOW + 3);
    const run = d.qwen.speakPrepared({ ...d.base, wavs, remainderText: '', runtime: '/rt' });
    const a = () => d.audios[0];
    await until(() => a()?.writes.length === QWEN_AUDIO_WINDOW);
    a().emit({ schema: AS, type: 'done', id: 99999 }); await tickMany();
    assert.equal(a().writes.length, QWEN_AUDIO_WINDOW, 'unknown id: no send');
    const first = a().writes[0].id;
    a().emit({ schema: AS, type: 'done', id: first }); await tickMany();
    assert.equal(a().writes.length, QWEN_AUDIO_WINDOW + 1);
    a().emit({ schema: AS, type: 'done', id: first }); await tickMany();
    assert.equal(a().writes.length, QWEN_AUDIO_WINDOW + 1, 'repeated id: no send');
    for (const w of a().writes.slice(1)) a().emit({ schema: AS, type: 'done', id: w.id });
    await tickMany();
    for (let i = QWEN_AUDIO_WINDOW + 1; i < wavs.length; i++) { a().emit({ schema: AS, type: 'done', id: a().writes[i].id }); await tickMany(); }
    assert.deepEqual(await run, { ok: true });
    assert.deepEqual(a().writes.map((w: any) => w.wav), wavs);
  } finally { d.close(); }
});

test('S19 (verify P3): stop while parts wait deletes all of them and sends nothing more', async () => {
  const d = direct();
  try {
    const wavs = await preparedMany(d, QWEN_AUDIO_WINDOW + 4);
    const run = d.qwen.speakPrepared({ ...d.base, wavs, remainderText: '', runtime: '/rt' });
    await until(() => d.audios[0]?.writes.length === QWEN_AUDIO_WINDOW);
    d.qwen.stop(false);
    const out = await run; assert.equal(out.ok, false); assert.equal((out as any).cancelled, true);
    await tickMany();
    assert.equal(d.audios[0].writes.length, QWEN_AUDIO_WINDOW);
    assert.equal(wavs.some(existsSync), false);
    assert.ok(d.audios[0].child.killed >= 1);
  } finally { d.close(); }
});

test('S19 (verify P4): playId continues across utterances; a late done on the old audio child does not touch the next utterance', async () => {
  const d = direct();
  try {
    const wavs1 = await preparedMany(d, QWEN_AUDIO_WINDOW + 2);
    const prep2 = d.qwen.prepare({ ...d.base, text: 'Otro.' });
    await until(() => d.synths().length === 2);
    const wavs2 = Array.from({ length: QWEN_AUDIO_WINDOW + 2 }, (_, s) => d.chunk(d.pythons[0], 2, s));
    d.pythons[0].emit({ schema: QS, type: 'done', id: 2 }); await prep2;
    const run1 = d.qwen.speakPrepared({ ...d.base, wavs: wavs1, remainderText: '', runtime: '/rt' });
    await until(() => d.audios[0]?.writes.length === QWEN_AUDIO_WINDOW);
    const ids1 = d.audios[0].writes.map((w: any) => w.id);
    const run2 = d.qwen.speakPrepared({ ...d.base, wavs: wavs2, remainderText: '', runtime: '/rt' });
    assert.equal((await run1).ok, false);
    await until(() => d.audios[1]?.writes.length === QWEN_AUDIO_WINDOW);
    const ids2 = d.audios[1].writes.map((w: any) => w.id);
    assert.ok(Math.min(...ids2) > Math.max(...ids1), `ids continue: ${ids1} -> ${ids2}`);
    for (const id of ids1) d.audios[0].emit({ schema: AS, type: 'done', id }); // late traffic on the killed child
    for (const id of ids2) d.audios[0].emit({ schema: AS, type: 'done', id });
    await tickMany();
    assert.equal(d.audios[1].writes.length, QWEN_AUDIO_WINDOW, 'old child traffic never advances the new window');
    for (let i = 0; i < wavs2.length; i++) { d.audios[1].emit({ schema: AS, type: 'done', id: d.audios[1].writes[i].id }); await tickMany(); }
    assert.deepEqual(await run2, { ok: true });
    assert.deepEqual(d.audios[1].writes.map((w: any) => w.wav), wavs2);
    assert.equal([...wavs1, ...wavs2].some(existsSync), false);
  } finally { d.close(); }
});

test('S19 (verify P5): an audio-worker exit while parts wait deletes the waiting parts', async () => {
  const d = direct();
  try {
    const wavs = await preparedMany(d, QWEN_AUDIO_WINDOW + 3);
    const run = d.qwen.speakPrepared({ ...d.base, wavs, remainderText: '', runtime: '/rt' });
    await until(() => d.audios[0]?.writes.length === QWEN_AUDIO_WINDOW);
    d.audios[0].child.emit('exit', 1);
    assert.deepEqual(await run, { ok: false, message: 'Audio worker exited before playback finished.' });
    assert.equal(wavs.some(existsSync), false);
  } finally { d.close(); }
});

test('S19 (verify P6): plain speak with many synthesized chunks: window holds, synth done before audio done waits for every waiting part', async () => {
  const d = direct();
  try {
    const run = d.qwen.speak({ ...d.base, text: 'Muy largo.', runtime: '/rt' } as any);
    await readyOne(d);
    const c = Array.from({ length: 3 * QWEN_AUDIO_WINDOW }, (_, s) => d.chunk(d.pythons[0], 1, s));
    d.pythons[0].emit({ schema: QS, type: 'done', id: 1 });
    await until(() => d.audios[0]?.writes.length === QWEN_AUDIO_WINDOW); await tickMany();
    assert.equal(d.audios[0].writes.length, QWEN_AUDIO_WINDOW);
    let resolved = false; run.then(() => { resolved = true; });
    for (let i = 0; i < c.length; i++) { assert.equal(resolved, false); d.audios[0].emit({ schema: AS, type: 'done', id: d.audios[0].writes[i].id }); await tickMany(); }
    assert.deepEqual(await run, { ok: true });
    assert.deepEqual(d.audios[0].writes.map((w: any) => w.wav), c);
    assert.equal(c.some(existsSync), false);
  } finally { d.close(); }
});

test('a prepare requested while a speak runs waits for it: the worker is never given two requests at once', async () => {
  const d = direct();
  try {
    const speaking = d.qwen.speak({ ...d.base, text: 'Habla.', runtime: '/rt' });
    await until(() => d.pythons.length === 1);
    const prep = d.qwen.prepare({ ...d.base, text: 'Luego.' });
    d.pythons[0].emit({ schema: QS, type: 'ready' }); await until(() => d.synths().length === 1);
    await tickMany();
    assert.deepEqual(d.synths().map(w => w.text), ['Habla.'], 'prepare has not reached the worker');
    d.pythons[0].emit({ schema: QS, type: 'done', id: 1 });
    assert.deepEqual(await speaking, { ok: true });
    await until(() => d.synths().length === 2);
    assert.deepEqual(d.synths().map(w => [w.id, w.text]), [[1, 'Habla.'], [2, 'Luego.']]);
    d.pythons[0].emit({ schema: QS, type: 'done', id: 2 });
    assert.deepEqual(await prep, { ok: true, wavs: [] });
  } finally { d.close(); }
});

test('a speak that arrives while a prepare runs cancels the prepare (its WAVs are deleted) and takes the worker', async () => {
  const d = direct();
  try {
    const prep = d.qwen.prepare({ ...d.base, text: 'Especula.' });
    await readyOne(d);
    const wav = d.chunk(d.pythons[0], 1, 0);
    const speaking = d.qwen.speak({ ...d.base, text: 'Real.', runtime: '/rt' });
    assert.deepEqual(await prep, { ok: false, message: 'Speech cancelled.', cancelled: true });
    assert.equal(existsSync(wav), false);
    await until(() => d.synths().length === 2);
    assert.deepEqual([d.synths()[1].id, d.synths()[1].text], [2, 'Real.']);
    d.pythons[0].emit({ schema: QS, type: 'chunk', id: 1, seq: 1, wav: join(d.root, 'late.wav'), seconds: 1 }); // late traffic of the cancelled prepare is ignored
    d.pythons[0].emit({ schema: QS, type: 'done', id: 1 });
    d.pythons[0].emit({ schema: QS, type: 'done', id: 2 });
    assert.deepEqual(await speaking, { ok: true });
  } finally { d.close(); }
});

test('stop cancels a running prepare and deletes finished prepared WAVs; a plain speak does not touch them', async () => {
  const d = direct();
  try {
    const first = d.qwen.prepare({ ...d.base, text: 'Uno.' });
    await readyOne(d);
    const kept = d.chunk(d.pythons[0], 1, 0);
    d.pythons[0].emit({ schema: QS, type: 'done', id: 1 }); await first;
    const other = d.qwen.speak({ ...d.base, text: 'Otro.', runtime: '/rt' });
    await until(() => d.synths().length === 2);
    assert.equal(existsSync(kept), true, 'a speak keeps buffered speculative audio');
    d.pythons[0].emit({ schema: QS, type: 'done', id: 2 }); await other;
    const second = d.qwen.prepare({ ...d.base, text: 'Dos.' });
    await until(() => d.synths().length === 3);
    const wav = d.chunk(d.pythons[0], 3, 0);
    d.qwen.stop();
    assert.deepEqual(await second, { ok: false, message: 'Speech cancelled.', cancelled: true });
    assert.equal(existsSync(kept) || existsSync(wav), false);
    assert.deepEqual(d.leftovers(), []);
  } finally { d.close(); }
});

test('preserve: speak alone still uses its own directory, plays chunks in order, and removes its temp dir on stop', async () => {
  const d = direct();
  try {
    const run = d.qwen.speak({ ...d.base, text: 'Solo.', runtime: '/rt' });
    await readyOne(d);
    assert.match(basename(d.synths()[0].outDir), /^gentle-speak-\w/);
    const wav = d.chunk(d.pythons[0], 1, 0);
    await until(() => d.audios[0]?.writes.length === 1);
    assert.equal(d.audios[0].writes[0].wav, wav);
    d.qwen.stop();
    assert.deepEqual(await run, { ok: false, message: 'Speech cancelled.', cancelled: true });
    assert.deepEqual(d.leftovers(), []);
  } finally { d.close(); }
});

// ---- T30b: a prepare handle streams parts; speakPrepared adopts a still-running prepare ----
test('a prepare handle replays its parts to a late subscriber and then delivers new ones in order', async () => {
  const d = direct();
  try {
    const prep = d.qwen.prepare({ ...d.base, text: 'Uno.' });
    await readyOne(d);
    const a = d.chunk(d.pythons[0], 1, 0);
    const seen: string[] = [];
    prep.handle.onPart(wav => seen.push(wav));
    assert.deepEqual(seen, [a], 'existing parts are replayed');
    const b = d.chunk(d.pythons[0], 1, 1);
    assert.deepEqual(seen, [a, b]);
    d.pythons[0].emit({ schema: QS, type: 'done', id: 1 });
    assert.deepEqual(await prep, { ok: true, wavs: [a, b] });
    assert.deepEqual(await prep.handle.done, { ok: true, wavs: [a, b] });
    d.qwen.discard([a, b]);
  } finally { d.close(); }
});

test('speakPrepared adopts a running prepare: finished WAVs, then each part as it arrives, then the remainder after it finishes', async () => {
  const d = direct();
  try {
    const first = d.qwen.prepare({ ...d.base, text: 'Uno.' });
    await readyOne(d);
    const a = d.chunk(d.pythons[0], 1, 0);
    d.pythons[0].emit({ schema: QS, type: 'done', id: 1 });
    await first;
    const second = d.qwen.prepare({ ...d.base, text: 'Dos.' });
    await until(() => d.synths().length === 2);
    const b0 = d.chunk(d.pythons[0], 2, 0);
    const run = d.qwen.speakPrepared({ ...d.base, wavs: [a], inflight: second.handle, remainderText: 'Tres.', runtime: '/rt' });
    await until(() => d.audios[0]?.writes.length === 2);
    assert.deepEqual(d.audios[0].writes.map(w => w.wav), [a, b0], 'the first part plays before the prepare finished');
    assert.equal(d.synths().length, 2, 'the adopted prepare was not cancelled and the remainder waits');
    const b1 = d.chunk(d.pythons[0], 2, 1);
    await until(() => d.audios[0].writes.length === 3);
    assert.equal(d.audios[0].writes[2].wav, b1);
    d.pythons[0].emit({ schema: QS, type: 'done', id: 2 });
    await until(() => d.synths().length === 3);
    assert.deepEqual([d.synths()[2].id, d.synths()[2].text], [3, 'Tres.']);
    const c = d.chunk(d.pythons[0], 3, 0);
    await until(() => d.audios[0].writes.length === 4);
    assert.equal(d.audios[0].writes[3].wav, c);
    d.pythons[0].emit({ schema: QS, type: 'done', id: 3 });
    for (const id of [1, 2, 3, 4]) d.audios[0].emit({ schema: AS, type: 'done', id });
    assert.deepEqual(await run, { ok: true });
    assert.equal([a, b0, b1, c].some(existsSync), false);
    assert.deepEqual(d.leftovers().filter(name => name.startsWith('gentle-speak-prep-')), []);
  } finally { d.close(); }
});

test('cancelling a speakPrepared that adopted a running prepare cancels it and deletes its files', async () => {
  const d = direct();
  try {
    const second = d.qwen.prepare({ ...d.base, text: 'Dos.' });
    await readyOne(d);
    const b0 = d.chunk(d.pythons[0], 1, 0);
    const run = d.qwen.speakPrepared({ ...d.base, wavs: [], inflight: second.handle, remainderText: '', runtime: '/rt' });
    await until(() => d.audios[0]?.writes.length === 1);
    d.qwen.stop(false);
    const outcome = await run;
    assert.equal(outcome.ok, false);
    assert.equal((await second).ok, false);
    assert.equal(existsSync(b0), false);
    assert.deepEqual(d.leftovers().filter(name => name.startsWith('gentle-speak-prep-')), []);
  } finally { d.close(); }
});

test('playback timeout covers the very first part, and stop leaves no timer behind', async () => {
  await withClock(async () => {
    const d = direct();
    try {
      const wavs = await preparedMany(d, QWEN_AUDIO_WINDOW + 4);
      const run = d.qwen.speakPrepared({ ...d.base, wavs, remainderText: '', runtime: '/rt' });
      await tickMany(); mock.timers.tick(PLAYBACK_MS); // not one part ever finishes
      assert.deepEqual(await Promise.race([run, tickMany()]), { ok: false, message: 'Audio playback failed: the audio process stopped responding.' });
      assert.deepEqual([d.audios[0].child.killed, wavs.some(existsSync)], [1, false]);
      const cleared = mock.method(globalThis, 'clearTimeout'), armed = mock.method(globalThis, 'setTimeout');
      try {
        const second = d.qwen.speakPrepared({ ...d.base, wavs: [join(d.root, 'x.wav')], remainderText: '', runtime: '/rt' });
        const timer = armed.mock.calls.find(call => call.arguments[1] === PLAYBACK_MS)!.result;
        d.qwen.stop(); await second;
        assert.ok(cleared.mock.calls.some(call => call.arguments[0] === timer), 'the playback timer is cleared');
      } finally { cleared.mock.restore(); armed.mock.restore(); }
    } finally { d.close(); }
  });
});

test('an audio worker that cannot start ends the utterance at the first prepared part: one attempt, no timer left', async () => {
  let attempts = 0;
  const qwen = createQwenSpeech({ spawnPython: () => fakeChild().child, spawnAudio: () => { attempts++; throw new Error('no audio'); } });
  const armed = mock.method(globalThis, 'setTimeout'), cleared = mock.method(globalThis, 'clearTimeout');
  try {
    const outcome = await qwen.speakPrepared({ python: '/fake/python3', ref: '/ref.wav', refText: 'ref', speed: 1, runtime: '/rt', wavs: ['/none/a.wav', '/none/b.wav', '/none/c.wav'], remainderText: '' });
    assert.deepEqual(outcome, { ok: false, message: 'Audio worker input failed.' });
    assert.equal(attempts, 1);
    const timers = armed.mock.calls.filter(call => call.arguments[1] === PLAYBACK_MS).map(call => call.result);
    assert.deepEqual(timers.filter(timer => !cleared.mock.calls.some(call => call.arguments[0] === timer)), []);
  } finally { armed.mock.restore(); cleared.mock.restore(); qwen.dispose(); }
});
