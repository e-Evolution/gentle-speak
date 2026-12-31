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
 * Turns markdown-ish prose into text every voice can read: tables and decoration are skipped, links and paths are
 * summarized, useful symbols become words and everything else that is not a letter, digit or sentence punctuation is removed.
 * Pure and idempotent; operates on the raw multi-line text so tables are found before lines are joined.
 */

import { EMOJI_INTERJECTIONS, EMOJI_WORDS } from './speak-emoji.ts';

// Lines are trimmed and their whitespace is collapsed before any of these run, so no pattern backtracks over long runs of spaces.
const TABLE_SEPARATOR = /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const DECORATION = /^(?:-{3,}|\*{3,}|_{3,}|={3,}|~{3,}|\+[-+=|]{2,}|[\s─-╿]+)$/;
const URL = /(?:https?:\/\/|www\.)[^\s<>"'()[\]]+/giu;
const PATH = /(?<![\p{L}\p{N}_@.+\/-])((?:~|\.{1,2})?\/?(?:[\p{L}\p{N}_@.+-]+\/)+)([\p{L}\p{N}_@+-](?:[\p{L}\p{N}_@.+-]*[\p{L}\p{N}_@+-])?)((?::\d+){1,2})?/gu;
/** Everything that is not speakable, except a slash between words or numbers (dates, divisions, km/h, y/o) and a currency sign touching an amount (`$` is pesos or dollars: not translated). */
const CURRENCY = String.raw`[$£¥](?= ?-?[.,]?\d)|(?<=\d)[$£¥]|(?<=\d )[$£¥](?!\p{L})`;
const SLASH = String.raw`(?<=[\p{L}\p{N}])/(?=[\p{L}\p{N}])|(?<=\d )/(?= \d)`;
const DISALLOWED = new RegExp(String.raw`(${SLASH}|${CURRENCY})|[^\p{L}\p{M}\p{N}\s.,;:!?¿¡'’"“”«»()\-–—…\uE000-\uE0FF]`, 'gu');
/** Quote markers at the start of a line; `>=` is a comparison. */
const QUOTE = /^\s*(?:>(?!=)\s*)*/;
/** Bullets, headings and nested quotes; a sign or a comparison before an amount belongs to it. */
const BULLET = /^(?:[\s*#]|-(?![$€]?[.,]?\d)|\+(?=\s|$)|>(?!=| ?[$€]?-?[.,]?\d))+/;
/** An HTML-like tag (left alone here), or `<` / `>` glued to an amount or standing alone before it. */
const COMPARISON = /<\/?[A-Za-z][\w:-]*(?:\s[^<>=]*=[^<>]*)?\s?\/?>|(?:(?<![-=<>])[<>]|(?<=^|[\s(])[<>] )(?=\$?-?[.,]?\d)/g;
/** `€10`, with its sign, spaced thousands and scale word, so that "euros" can follow the whole amount. */
const EURO_PREFIX = /€ ?([-−]?(?:\d{1,3}(?: \d{3}(?!\d))+|\d+)(?:[.,]\d+)*(?:[kKM](?!\p{L})| (?:mil|(?:mi|bi)ll[oó]n(?:es)?)(?!\p{L}))?)/gu;
/** A spaced hyphen between numbers is a subtraction; between dates it is a range. */
const MINUS = /−|(?<=\d)(?<!\/\d{1,4}) - (?=\d)(?!\d{1,4}\/)/g;
/** Each table emoji stands for one private-use placeholder until the surrounding text is cleaned. */
const EMOJI_CODES = Object.keys(EMOJI_INTERJECTIONS);
const MARK = '[\\uFE0F\\u{1F3FB}-\\u{1F3FF}]';
const ATOM = `\\p{Extended_Pictographic}${MARK}*`;
/** A ZWJ sequence is one picture: removed whole so no piece of it is spoken. */
const ZWJ_SEQUENCE = new RegExp(`${ATOM}(?:\\u200D${ATOM})+`, 'gu');
const EMOJI_RUN = new RegExp(`(?:(?:${EMOJI_CODES.join('|')})${MARK}?)+`, 'gu');
/** A table emoji followed only by gender signs, skin tones and U+FE0F is that emoji; the signs are dropped. */
function genderVariant(sequence: string): string | undefined {
  const base = sequence.replace(/\u200D[\u2640\u2642][\uFE0F\u{1F3FB}-\u{1F3FF}]*/gu, '');
  if (base.includes('\u200D')) return undefined;
  return EMOJI_CODES.includes(base.replace(/[\uFE0F\u{1F3FB}-\u{1F3FF}]/gu, '')) ? base : undefined;
}
const PLACEHOLDERS = /\s*([\uE000-\uE0FF]+)/g;
const LANGUAGE = /(?<![\p{L}\p{N}_])(?:C(?:\+\+|#)|F#)(?![\p{L}\p{N}_+#])/gu;
/** A dot, em dash or en dash standing alone between phrases is a pause. */
const PAUSE = /(?<=\S)[ \t]+[·—–][ \t]+(?=\S)/g;
/** Inline code, with a line suffix glued to it (`x`:12-14) that would otherwise be left behind as a number. */
const INLINE_CODE = /`+([^`\n]*)`+(?::\d+(?:-\d+)?)?/g;
/** Inline code naming a file with a line suffix is spoken as the file name only. */
const FILE_REFERENCE = /^(?:[\w@.+~-]*\/)*([\w@+-][\w@.+-]*\.[A-Za-z]\w*):\d+(?:[-:]\d+)?$/;
/** A line reference with no word before it is what is left of removed code, never a number or a time. */
const ORPHAN_LINE = /(?<![\p{L}\p{N}]):\d+(?:-\d+)?(?![\d:])/gu;
const LONE_ROW = /^\|.*\|$/;

/** A table row is spoken as one sentence: pipes dropped, empty cells skipped, cells joined with commas. */
function tableRow(line: string): string | undefined {
  const cells = line.split('|').map(cell => speakLine(cell)).filter(Boolean);
  if (!cells.length) return undefined;
  const row = cells.join(', ');
  return /[.!?]$/.test(row) ? row : `${row}.`;
}

function siteOf(url: string): { host: string; tail: string } {
  const tail = /[.,;:!?]+$/.exec(url)?.[0] ?? '';
  const body = url.slice(0, url.length - tail.length).replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  const host = body.split(/[/?#]/)[0].replace(/^.*@/, '').replace(/:\d+$/, '');
  return { host, tail };
}

/** Cleans one line of prose or one table cell. */
function speakLine(text: string): string {
  return text.replace(INLINE_CODE, (_all, code: string) => FILE_REFERENCE.exec(code)?.[1] ?? '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(BULLET, '')
    // Emphasis markers are formatting, not speech.
    .replace(/\*\*|__/g, '').replace(/(^|[\s(])\*(?=\S)([^*\n]*?\S)\*(?=$|[\s),.!?;:])/g, '$1$2')
    .replace(LANGUAGE, name => name === 'C++' ? 'C más más' : `${name[0]} sharp`)
    .replace(PAUSE, (_all, offset: number, whole: string) => /[.,;:!?]$/.test(whole.slice(0, offset)) ? ' ' : ', ')
    .replace(/\+\/-/g, '±')
    .replace(URL, url => { const { host, tail } = siteOf(url); return host ? `un enlace a ${host}${tail}` : tail; })
    .replace(PATH, (whole, dirs: string, base: string) => {
      if (/^[\d/-]+$/.test(whole)) return whole; // dates, ranges of dates and fractions are not paths
      return /^[~./]/.test(dirs) || /\.[A-Za-z]\w*$/.test(base) ? base : whole; // words joined by slashes are not a path
    })
    .replace(/(?<![\d/])(?!24\/7(?!\d))(\d+)\/(\d+)(?![\d/])/g, '$1 de $2')
    .replace(ZWJ_SEQUENCE, sequence => genderVariant(sequence) ?? ' ')
    .replace(EMOJI_RUN, run => ` ${[...new Set([...run.replace(/[\uFE0F\u{1F3FB}-\u{1F3FF}]/gu, '')].map(e => EMOJI_CODES.indexOf(e)))].map(i => String.fromCharCode(0xE000 + i)).join('')} `)
    .replace(EURO_PREFIX, '$1 €').replace(/(?<=(?:mi|bi)ll(?:ón|on|ones) ?)€(?![\p{L}\p{N}])/gu, ' de euros').replace(/€(?![\p{L}\p{N}])/gu, ' euros').replace(/€/g, ' euros ')
    .replace(/°\s?C(?![\p{L}\p{N}])|(?<=\d)ºC(?![\p{L}\p{N}])/gu, ' grados centígrados ').replace(/°\s?F(?![\p{L}\p{N}])/gu, ' grados Fahrenheit ').replace(/(?<=\d ?)°/g, ' grados ')
    .replace(/&(?!(?:nbsp|lt|gt|quot|apos|#\d+);)(?:amp;|&)*/g, ' y ').replace(/@+/g, ' arroba ')
    .replace(COMPARISON, match => match.startsWith('<') ? match.length > 2 ? match : ' menor que ' : ' mayor que ')
    .replace(/%(?![\p{L}\p{N}])/gu, ' por ciento').replace(/%/g, ' por ciento ').replace(/[✅❌]/gu, e => ` ${EMOJI_WORDS[e]} `).replace(ORPHAN_LINE, ' ').replace(/->|=>|→/g, ' a ').replace(/≥|>=/g, ' mayor o igual que ').replace(/≤|<=/g, ' menor o igual que ')
    .replace(/!==?|≠/g, ' distinto de ').replace(/={1,3}/g, ' igual a ').replace(MINUS, ' menos ').replace(/×|(?<=\d ?)\*(?= ?\d)/g, ' por ').replace(/÷/g, ' entre ').replace(/(?<=[\p{L}\p{N})])\^(?=[-(]?[\p{L}\p{N}])/gu, ' elevado a ').replace(/≈|(?<![\w~/.])~ ?(?=\d)/g, ' aproximadamente ')
    .replace(/(?<=\S)\s+<\s+(?=\S)/g, ' menor que ').replace(/(?<=\S)\s+>\s+(?=\S)/g, ' mayor que ').replace(/±/g, ' más o menos ').replace(/\+/g, ' más ')
    .replace(/[\uFE0F\u200D\u20E3]/g, '').replace(DISALLOWED, (_all, kept?: string) => kept ?? ' ')
    .replace(/\(\s*\)|\[\s*\]/g, '').replace(/\s+/g, ' ')
    // An interjection follows prose after a comma and replaces the emoji in place after punctuation or at the start.
    .replace(PLACEHOLDERS, (_all, marks: string, offset: number, whole: string) => `${/[\p{L}\p{N})"'’”»…]$/u.test(whole.slice(0, offset)) ? ', ' : offset ? ' ' : ''}${[...marks].map(c => EMOJI_INTERJECTIONS[EMOJI_CODES[c.charCodeAt(0) - 0xE000]]).join(' ')}`)
    .replace(/!\s*\./g, '!')
    .replace(/\s+([,.!?;:)])/g, '$1').replace(/([(¿¡])\s+/g, '$1').replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/^[\s,;:]+/, '').trim();
}

/** Returns one line of speakable text, or undefined when nothing speakable remains. */
export function normalizeSpeech(raw: string): string | undefined {
  const lines = raw.split(/\r?\n/).map(line => line.replace(/\s+/g, ' ').trim());
  const spoken: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes('|') && i + 1 < lines.length && lines[i + 1].includes('|') && TABLE_SEPARATOR.test(lines[i + 1])) {
      // Header row, then data rows; the separator row is dropped entirely.
      const header = tableRow(line);
      if (header) spoken.push(header);
      i += 1;
      while (i + 1 < lines.length && lines[i + 1].includes('|')) {
        const row = tableRow(lines[++i]);
        if (row) spoken.push(row);
      }
      continue;
    }
    if (DECORATION.test(line)) continue;
    if (line.includes('|') && TABLE_SEPARATOR.test(line)) continue; // a separator row that arrives on its own
    if (LONE_ROW.test(line)) { const row = tableRow(line); if (row) spoken.push(row); continue; } // a row that arrives on its own
    const prose = speakLine(line.replace(QUOTE, ''));
    if (prose) spoken.push(prose);
  }
  return spoken.join(' ').replace(/\s+([,.!?;:)])/g, '$1').replace(/([(¿¡])\s+/g, '$1').trim() || undefined;
}
