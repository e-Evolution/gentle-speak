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
import { filterSettledSpeech } from '../lib/speak-filter.ts';

const assistant = (text: string, stopReason = 'stop') => ({ role: 'assistant', stopReason, content: [{ type: 'text', text }] });
const user = (text: string) => ({ role: 'user', content: [{ type: 'text', text }] });

test('default reads final questions and usable results, not intermediate or user content', () => {
  assert.equal(filterSettledSpeech([user('Secret?'), assistant('Thinking aloud?', 'toolUse'), assistant('¿Quieres que continúe?')]), '¿Quieres que continúe?');
  assert.equal(filterSettledSpeech([assistant('Listo: el archivo quedó actualizado.')]), 'Listo: el archivo quedó actualizado.');
  assert.equal(filterSettledSpeech([assistant('Estoy pensando en el siguiente paso.')]), undefined);
  assert.equal(filterSettledSpeech([assistant('¿Una pregunta?', 'toolUse')]), undefined);
  assert.equal(filterSettledSpeech([assistant('¿Una pregunta?'), user('next')]), undefined);
});

test('all reads prose but never code, diffs, or tool output', () => {
  assert.equal(filterSettledSpeech([assistant('Hola `token`.\n```ts\nconst secret = 1\n```\nResultado disponible.\n```diff\n-old\n+new\n```\n+ leaked\n@@ -1 +1 @@')], 'all'), 'Hola. Resultado disponible.');
  assert.equal(filterSettledSpeech([assistant('```\nonly code\n```')], 'all'), undefined);
  assert.equal(filterSettledSpeech([assistant('- Una respuesta útil.\n+ leaked\n@@ -1 +1 @@')], 'all'), 'Una respuesta útil.');
  assert.equal(filterSettledSpeech([{ role: 'toolResult', content: [{ type: 'text', text: 'Tool secret' }] }], 'all'), undefined);
  assert.equal(filterSettledSpeech([{ role: 'assistant', stopReason: 'stop', content: [{ type: 'toolCall', text: 'secret' }] }], 'all'), undefined);
});

test('default speaks declarative answers without result keywords and keeps Markdown bullets', () => {
  assert.equal(filterSettledSpeech([assistant('La capital de Francia es París.')]), 'La capital de Francia es París.');
  assert.equal(filterSettledSpeech([assistant('- La capital de Francia es París.\n- Su moneda es el euro.')]), 'La capital de Francia es París. Su moneda es el euro.');
  assert.equal(filterSettledSpeech([assistant('Estoy revisando los archivos.')]), undefined);
  assert.equal(filterSettledSpeech([assistant('La capital de Francia es París.', 'toolUse')]), undefined);
  assert.equal(filterSettledSpeech([{ role: 'toolResult', content: [{ type: 'text', text: 'La capital de Francia es París.' }] }]), undefined);
});

test('summary does not invent a sentence; generation belongs to integration', () => {
  assert.equal(filterSettledSpeech([assistant('¿Continuamos?')], 'summary'), undefined);
});

test('rejects unfinished, errored, or non-text assistant output', () => {
  assert.equal(filterSettledSpeech([assistant('¿Continuamos?', 'error')], 'all'), undefined);
  assert.equal(filterSettledSpeech([{ role: 'assistant', stopReason: 'stop', content: [{ type: 'thinking', thinking: 'private' }] }], 'all'), undefined);
});

test('speaks only on the stop reason pi-ai emits for a finished answer', () => {
  // pi-ai StopReason is "stop" | "length" | "toolUse" | "error" | "aborted" | ...; it never emits "end_turn".
  assert.equal(filterSettledSpeech([assistant('Resultado listo.', 'stop')], 'all'), 'Resultado listo.');
  for (const reason of ['toolUse', 'length', 'error', 'aborted', 'end_turn']) {
    assert.equal(filterSettledSpeech([assistant('Resultado listo.', reason)], 'all'), undefined, reason);
  }
});

test('drops markdown emphasis markers and brackets left empty by removed inline code', () => {
  assert.equal(filterSettledSpeech([assistant('Corrí la suite: **151/151**, *todo* verde (`npm test`).')], 'all'), 'Corrí la suite: 151 de 151, todo verde.');
  assert.equal(filterSettledSpeech([assistant('Tu configuración actual** (`settings.json`): __on__ [`x`].')], 'all'), 'Tu configuración actual: on.');
});

const spoken = (text: string) => filterSettledSpeech([assistant(text)], 'all');

test('tables are read row by row without pipes or separators; decoration lines are dropped', () => {
  assert.equal(spoken('| Host | Foco |\n|------|------|\n| Rex | rex block get |'), 'Host, Foco. Rex, rex block get.');
  assert.equal(spoken('Antes.\n\n| A | B |\n|---|:---:|\n| 1 | 2 |\n| 3 | |\n\nDespués.\n---\n━━━━━━━━━━\n***\n___\nFin.'), 'Antes. A, B. 1, 2. 3. Después. Fin.');
  assert.equal(spoken('Datos:\nA | B\n--|--\n1 | ✅\nListo.'), 'Datos: A, B. 1, sí. Listo.');
});

test('links read as the site and paths as the file name', () => {
  assert.equal(spoken('ver lib/speak-host.ts:246 y https://github.com/e-Evolution/gentle-speak'), 'ver speak-host.ts y un enlace a github.com');
  assert.equal(spoken('Abre https://www.example.org:8080/a?b=1. Luego /usr/local/bin/tool:3:4 y ~/notas/a.md.'), 'Abre un enlace a example.org. Luego tool y a.md.');
  assert.equal(spoken('Quedan 3/4 y 835/835 casos.'), 'Quedan 3 de 4 y 835 de 835 casos.');
});

test('useful symbols are converted and every other symbol or emoji is removed', () => {
  assert.equal(spoken('Terminal ✅, Rex ❌, 835/835 ✔️ 🚀'), 'Terminal sí, Rex no, 835 de 835, ¡vamos!');
  assert.equal(spoken('Cobertura 100% → listo, edad ≥ 18 (⚠️) · «ok» | ━ ★'), 'Cobertura 100 por ciento a listo, edad mayor o igual que 18 (¡ojo!), «ok»');
  assert.equal(spoken('Canción: ñandú, 東京 y café (¡sí!)'), 'Canción: ñandú, 東京 y café (¡sí!)');
});

test('a reply with a table, emoji, path and URL becomes clean prose', () => {
  const reply = 'Listo, esto es lo que encontré:\n\n| Host | Cómo se detecta | Foco |\n|------|-----------------|------|\n| Terminal | sesión TUI ✅ | reportes → Herdr |\n| Rex | ≥ 1 | ❌ desconocido |\n\nResultado: 835/835 ✔️ (100%) · ver lib/speak-host.ts:246 y https://github.com/e-Evolution/gentle-speak 🚀\n━━━━━━━━━━\n¿Seguimos?';
  const out = spoken(reply);
  assert.equal(out, 'Listo, esto es lo que encontré: Host, Cómo se detecta, Foco. Terminal, sesión TUI sí, reportes a Herdr. Rex, mayor o igual que 1, no desconocido. Resultado: 835 de 835 (100 por ciento), ver speak-host.ts y un enlace a github.com, ¡vamos! ¿Seguimos?');
  assert.doesNotMatch(out!, /[|─━]|\p{Extended_Pictographic}|https?:/u);
});

test('common emoji are spoken as short interjections and the rest are removed', () => {
  assert.equal(spoken('Listo, pasó todo 🎉'), 'Listo, pasó todo, ¡genial!');
  assert.equal(spoken('Hecho 🎉🎉🎉. Sigue 👍️ y 🔥 🚀🎉🚀 bien 😅 ⚠ 🦄'), 'Hecho, ¡genial! Sigue, ¡bien! y, ¡buenísimo! ¡vamos! ¡genial! bien, uf ¡ojo!');
  assert.equal(spoken('🎉 Hola'), '¡genial! Hola');
  assert.equal(spoken('Hola 🦄 mundo ✔️'), 'Hola mundo');
});

test('a table row that arrives on its own reads like a row of a whole table; a lone separator is dropped', () => {
  assert.equal(spoken('| Rex | rex block get |'), 'Rex, rex block get.');
  assert.equal(spoken('|------|------|'), undefined);
  assert.equal(spoken('Antes.\n| Rex | uno |\n|---|---|'), 'Antes. Rex, uno.');
});

test('separators between phrases are said as a comma; hyphenated words and ranges keep their behavior', () => {
  assert.equal(spoken('(100%) · ver speak-host.ts'), '(100 por ciento), ver speak-host.ts');
  assert.equal(spoken('Uno — dos – tres · cuatro. — cinco, — seis'), 'Uno, dos, tres, cuatro. cinco, seis');
  assert.equal(spoken('Rango 1–3 y bien-hecho'), 'Rango 1–3 y bien-hecho');
});

test('language names with symbols are spoken whole', () => {
  assert.equal(spoken('Probé C++ y C#'), 'Probé C más más y C sharp');
  assert.equal(spoken('Usa F# o c# y C++.'), 'Usa F sharp o c y C más más.');
  assert.equal(spoken('El ABC# y C#sharp quedan'), 'El ABC y C sharp quedan');
});

test('symbols that change the meaning are spoken, not silently removed', () => {
  assert.equal(spoken('Las peras (7) ≠ las manzanas (9).'), 'Las peras (7) distinto de las manzanas (9).');
  assert.equal(spoken('Frutas = peras y manzanas.'), 'Frutas igual a peras y manzanas.');
  assert.equal(spoken('Peso (3.5 − 2.5 = 1.0) y 9 - 8 y 3 × 4.'), 'Peso (3.5 menos 2.5 igual a 1.0) y 9 menos 8 y 3 por 4.');
  assert.equal(spoken('Si a ≤ b, c < d, e > f, g ± 2, h ≥ 1 → listo.'), 'Si a menor o igual que b, c menor que d, e mayor que f, g más o menos 2, h mayor o igual que 1 a listo.');
  assert.equal(spoken('Vale ok-ok y pre-fijo.'), 'Vale ok-ok y pre-fijo.');
});

test('inline code with a line reference says the file name; orphan line references are dropped', () => {
  assert.equal(spoken('La causa está en `src/Demo.java:12-14` y en `Otro.java:12`.'), 'La causa está en Demo.java y en Otro.java.');
  assert.equal(spoken('1. `compute()`:12-14 falla.'), '1. falla.');
  assert.equal(spoken('Paso 1.:12-14 y luego :45 listo.'), 'Paso 1. y luego listo.');
  assert.equal(spoken('A las 10:30 y 12:45:10 sigue.'), 'A las 10:30 y 12:45:10 sigue.');
});

test('< and > are spoken only between spaced operands, <= and >= always; generic types and tags stay code', () => {
  assert.equal(spoken('Si a < b y 8 > 9, c <= d y e >= f.'), 'Si a menor que b y 8 mayor que 9, c menor o igual que d y e mayor o igual que f.');
  assert.equal(spoken('Requiere Python >=3.10 y x<=5.'), 'Requiere Python mayor o igual que 3.10 y x menor o igual que 5.');
  assert.equal(spoken('Si a == b y c === d.'), 'Si a igual a b y c igual a d.');
  assert.equal(spoken('Usa Map<String, Int> y <div>hola</div>.'), 'Usa Map String, Int y div hola div.');
});
