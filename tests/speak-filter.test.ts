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
import { normalizeSpeech } from '../lib/speak-normalize.ts';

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

/** Each case is spoken exactly like this, and cleaning the result again changes nothing. */
function speaks(cases: Record<string, string>): void {
  for (const [input, expected] of Object.entries(cases)) {
    assert.equal(normalizeSpeech(input), expected, input);
    assert.equal(normalizeSpeech(expected), expected, `again: ${input}`);
  }
}

test('a plus sign is said as "más"; a leading plus bullet is dropped', () => {
  speaks({
    '2 + 2 = 4': '2 más 2 igual a 4', '+5': 'más 5', 'a+b': 'a más b', 'Pulsa Ctrl+C (+5).': 'Pulsa Ctrl más C (más 5).',
    '+ Una pera': 'Una pera', '- Una pera': 'Una pera', 'Probé C++ y C++20.': 'Probé C más más y C más más 20.', '10 +/- 2': '10 más o menos 2',
    'Antes.\n+----+----+\nDespués.': 'Antes. Después.',
  });
});

test('euros are said after the amount and a dollar sign stays where it is', () => {
  speaks({
    '10 €': '10 euros', '€10': '10 euros', '10€ o € 10': '10 euros o 10 euros', 'Son €1.250,50.': 'Son 1.250,50 euros.', 'Son €1 250.': 'Son 1 250 euros.',
    '€3 millones y 3 millones €': '3 millones de euros y 3 millones de euros', 'Precio en €.': 'Precio en euros.', 'Entre €10-€20': 'Entre 10 euros-20 euros',
    'Vale $100.': 'Vale $100.', 'US$100': 'US$100', '100 $': '100 $', '100$ y $ 100': '100$ y $ 100', '($1.250,50)': '($1.250,50)',
    'Usa $HOME y $x$.': 'Usa HOME y x.',
  });
});

test('ampersands, degrees and at signs are words', () => {
  speaks({
    'Juan & Ana': 'Juan y Ana', 'Juan &amp; Ana': 'Juan y Ana', 'R&D': 'R y D',
    '20 °C': '20 grados centígrados', '20° C.': '20 grados centígrados.', '20ºC': '20 grados centígrados', '68°F': '68 grados Fahrenheit', 'Gira 90° ya': 'Gira 90 grados ya',
    'ana@correo.com': 'ana arroba correo.com', '@ana': 'arroba ana', 'Gracias, @ana.': 'Gracias, arroba ana.',
  });
});

test('< and > glued to a number are comparisons; quotes, arrows and tags keep working', () => {
  speaks({
    'latencia <100 ms': 'latencia menor que 100 ms', 'cobertura >90%': 'cobertura mayor que 90 por ciento', 'x<5 y x>$5': 'x menor que 5 y x mayor que $5',
    '> Una cita': 'Una cita', '>5 peras': '5 peras', 'a ->5': 'a a 5', 'x>=5': 'x mayor o igual que 5', '<b>90</b> peras': 'b 90 b peras',
    '- >90% listo': 'mayor que 90 por ciento listo',
  });
});

test('a sign or comparison that starts a table cell is not taken for a bullet or a quote', () => {
  speaks({ '| Pera | -5 | >90% | >=3 | < 7 |': 'Pera, -5, mayor que 90 por ciento, mayor o igual que 3, menor que 7.' });
});

test('a numeric date keeps its slashes', () => {
  speaks({ 'El 30/12/2026.': 'El 30/12/2026.', '2026/12/30': '2026/12/30', '1/2/26 - 3/2/26': '1/2/26 - 3/2/26', '30/12/2026-31/12/2026': '30/12/2026-31/12/2026', '3/4': '3 de 4', 'Quedan 3 - 2': 'Quedan 3 menos 2' });
});

test('long runs of spaces are cleaned quickly and the text is still spoken', () => {
  const gap = ' '.repeat(20_000);
  const cases: [string, string][] = [
    [`${gap}Hola.`, 'Hola.'], [`Hola${gap}mundo.`, 'Hola mundo.'], [`${gap}| Pera | uno${gap}dos |`, 'Pera, uno dos.'], [`Hola.\n--${gap}|x`, 'Hola. x'],
  ];
  for (const [input, expected] of cases) {
    const start = performance.now();
    const out = normalizeSpeech(input);
    const ms = performance.now() - start;
    assert.equal(out, expected);
    assert.ok(ms < 1000, `${expected}: ${Math.round(ms)} ms`);
  }
  const start = performance.now();
  assert.equal(spoken(`${gap}Hola.`), 'Hola.');
  assert.ok(performance.now() - start < 1000, 'the filter is quick too');
});

test('the other operators between numbers are never dropped silently, and cleaning them twice changes nothing', () => {
  for (const [text, said] of Object.entries({
    '2 * 3 = 6': '2 por 3 igual a 6', '2*3': '2 por 3', 'Es *muy* claro': 'Es muy claro', '* Un punto': 'Un punto',
    '10 ÷ 2': '10 entre 2', '10 / 2 = 5': '10 / 2 igual a 5', 'π ≈ 3': 'π aproximadamente 3', 'Tarda ~5 minutos': 'Tarda aproximadamente 5 minutos',
    'Cuesta £10 o ¥500': 'Cuesta £10 o ¥500',
  })) { assert.equal(normalizeSpeech(text), said, text); assert.equal(normalizeSpeech(said), said, said); }
});

test('a slash between words is kept for the voice: only a real path is reduced to its last part', () => {
  for (const [text, said] of Object.entries({
    'año/mes/día': 'año/mes/día', 'Probado en macOS/Linux/Windows.': 'Probado en macOS/Linux/Windows.', 'él/ella y/o TCP/IP': 'él/ella y/o TCP/IP',
    'Va a 100 km/h': 'Va a 100 km/h', 'Soporte 24/7': 'Soporte 24/7', 'Van 3/4': 'Van 3 de 4',
    '/usr/local/bin': 'bin', '~/proyecto/notas': 'notas', './guiones/arranque': 'arranque', 'src/lib/módulo.ts': 'módulo.ts', 'docs/a.md:12': 'a.md',
  })) { assert.equal(normalizeSpeech(text), said, text); assert.equal(normalizeSpeech(said), said, said); }
});

test('powers are said, and an underline of equals signs is decoration', () => {
  assert.equal(normalizeSpeech('2^10 = 1024 y 10^-6'), '2 elevado a 10 igual a 1024 y 10 elevado a -6');
  assert.equal(normalizeSpeech(`Título\n${'='.repeat(30)}\nTexto\n~~~~~~`), 'Título Texto');
});
