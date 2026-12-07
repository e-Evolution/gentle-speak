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
import { EMOJI_INTERJECTIONS } from '../lib/speak-emoji.ts';
import { normalizeSpeech } from '../lib/speak-normalize.ts';

test('the approved preview emoji are said with their exact words', () => {
  const preview: Record<string, string> = {
    '🤔': 'mmm', '😂': 'jaja', '💡': '¡idea!', '🙏': 'gracias', '👀': '¡mirá!', '😢': 'uh', '🤯': '¡increíble!', '✅': 'sí',
    '🎉': '¡genial!', '🚀': '¡vamos!', '👍': '¡bien!', '⚠️': '¡ojo!', '🔥': '¡buenísimo!', '😅': 'uf', '❌': 'no',
  };
  for (const [emoji, word] of Object.entries(preview)) assert.equal(normalizeSpeech(`Listo ${emoji}`), `Listo, ${word}`.replace(/^Listo, (sí|no)$/, 'Listo $1'), emoji);
});

test('the table holds 60-80 emoji with short speakable interjections', () => {
  const entries = Object.entries(EMOJI_INTERJECTIONS);
  assert.ok(entries.length >= 60 && entries.length <= 80, `size ${entries.length}`);
  for (const [emoji, word] of entries) {
    assert.ok(word.length > 0, emoji);
    assert.ok(word.split(' ').length <= 3, `${emoji} too long`);
    assert.match(word, /^[\p{L}\p{M}\s¡!¿?]+$/u, emoji);
    assert.equal(normalizeSpeech(`Ok ${emoji}`), `Ok, ${word}`, emoji);
  }
});

test('variants map like their base emoji', () => {
  assert.equal(normalizeSpeech('Ok 👍🏽'), 'Ok, ¡bien!');
  assert.equal(normalizeSpeech('Ok 👍🏿👍'), 'Ok, ¡bien!');
  assert.equal(normalizeSpeech('Ok ❤️'), normalizeSpeech('Ok ❤'));
  assert.equal(normalizeSpeech('Ok ⚠'), 'Ok, ¡ojo!');
  assert.equal(normalizeSpeech('Ok 🤔💡'), 'Ok, mmm ¡idea!');
});

test('gendered ZWJ variants map like their base emoji', () => {
  assert.equal(normalizeSpeech('Ok 🤷‍♂️'), 'Ok, ni idea');
  assert.equal(normalizeSpeech('Ok 🤦‍♀️'), 'Ok, ¡ay no!');
  assert.equal(normalizeSpeech('Ok 🤷🏽‍♀️'), 'Ok, ni idea');
  assert.equal(normalizeSpeech('Ok 🤷‍♂'), 'Ok, ni idea');
  assert.equal(normalizeSpeech('Ok 👨‍♂️ ya'), 'Ok ya');
  assert.equal(normalizeSpeech('Ok 👨‍💻 ya'), 'Ok ya');
});

test('a ZWJ sequence outside the table is removed whole', () => {
  assert.equal(normalizeSpeech('Hecho 👨‍💻 ya'), 'Hecho ya');
  assert.equal(normalizeSpeech('Hecho 👩🏽‍🔬 ya'), 'Hecho ya');
});

test('an emoji outside the table is removed', () => {
  assert.equal(normalizeSpeech('Hola 🦖 mundo'), 'Hola mundo');
  assert.equal(normalizeSpeech('🦖'), undefined);
});
