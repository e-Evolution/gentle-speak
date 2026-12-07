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
 * Fixed table of common emoji and the short Spanish interjection each is spoken as. Keys are the bare emoji (no U+FE0F,
 * no skin tone); the normalizer maps variants to their base. Any emoji not listed here is removed.
 */
export const EMOJI_INTERJECTIONS: Readonly<Record<string, string>> = {
  // Celebration and approval
  '🎉': '¡genial!', '🥳': '¡fiesta!', '👍': '¡bien!', '👏': '¡bravo!', '🙌': '¡bravo!', '💪': '¡fuerza!',
  '🏆': '¡campeón!', '⭐': '¡excelente!', '👌': '¡perfecto!', '💯': '¡perfecto!', '🚀': '¡vamos!',
  '🔥': '¡buenísimo!', '✨': '¡brillante!',
  // Laughter and joy
  '😂': 'jaja', '🤣': 'jajaja', '😆': 'jaja', '😄': 'jeje', '😁': 'jeje', '😊': '¡qué bien!',
  '😎': '¡genial!', '😉': '¡ojito!', '😅': 'uf', '😜': 'jeje',
  // Love and thanks
  '🙏': 'gracias', '❤': '¡qué lindo!', '💙': '¡qué lindo!', '💖': '¡qué lindo!', '😍': '¡me encanta!', '🥰': '¡qué ternura!',
  '😘': 'un beso', '🤗': 'un abrazo',
  // Thinking and doubt
  '🤔': 'mmm', '🧐': 'mmm', '🤨': '¿en serio?', '🤷': 'ni idea', '🙄': 'ufa', '😬': 'uy', '🤞': 'ojalá', '🤫': 'silencio',
  // Surprise
  '😮': '¡oh!', '😲': '¡oh!', '😱': '¡ay!', '🤯': '¡increíble!', '😳': 'uy', '👀': '¡mirá!', '🤩': '¡wow!',
  // Sadness and frustration
  '😢': 'uh', '😭': 'buaa', '😞': 'uh', '😔': 'uh', '😤': '¡grr!', '😡': '¡grr!', '🤦': '¡ay no!', '😩': 'ay',
  // Warning and error
  '⚠': '¡ojo!', '🚨': '¡alerta!', '🛑': '¡alto!', '⛔': '¡alto!', '🐛': '¡bug!', '💥': '¡pum!', '☠': '¡peligro!',
  '🚫': '¡prohibido!', '❗': '¡atención!', '❓': '¿eh?',
  // Ideas, work and tech
  '💡': '¡idea!', '🔧': '¡a trabajar!', '🛠': '¡a trabajar!', '💻': 'a programar', '🧪': '¡prueba!', '📝': 'nota',
  '📌': '¡anotado!', '🔍': '¡a ver!', '🎯': '¡justo!', '📈': '¡sube!', '📉': '¡baja!', '⏳': 'paciencia', '☕': 'un café',
  '🤖': 'bip bip',
};

/** Symbols spoken as a plain word in place, with no comma or exclamation. */
export const EMOJI_WORDS: Readonly<Record<string, string>> = { '✅': 'sí', '❌': 'no' };
