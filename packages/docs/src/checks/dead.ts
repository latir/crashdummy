import { readFrontmatter } from '../frontmatter.js';
import type { AgentFile } from '../report.js';
import type { CheckContext } from './context.js';

function codePoints(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

/**
 * The 0-based source lines `[start, end)` that hold a skill's description: the `description:`
 * key and its indented continuation lines in the frontmatter (the last such key wins, as in the
 * reader), or else the body's first paragraph (Claude Code's fallback). Null when there is none.
 */
export function descriptionLines(text: string): [number, number] | null {
  const lines = text.split(/\r?\n/);
  let bodyStart = 0;
  if (lines[0]?.replace(/^﻿/, '').trimEnd() === '---') {
    const close = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
    if (close !== -1) {
      const own = readFrontmatter(text).description;
      if (typeof own === 'string' && own !== '') {
        let key = -1;
        for (let i = 1; i < close; i++) if (/^description\s*:/.test(lines[i]!)) key = i;
        if (key !== -1) {
          let end = key + 1;
          while (end < close && (lines[end]!.trim() === '' || /^\s/.test(lines[end]!))) end++;
          while (end > key + 1 && lines[end - 1]!.trim() === '') end--;
          return [key, end];
        }
      }
      bodyStart = close + 1;
    }
  }
  let start = -1;
  for (let i = bodyStart; i < lines.length; i++) {
    const line = lines[i]!;
    const blank = line.trim() === '' || /^ {0,3}#{1,6}(\s|$)/.test(line);
    if (!blank && start === -1) start = i;
    else if (blank && start !== -1) return [start, i];
  }
  return start === -1 ? null : [start, lines.length];
}

/**
 * Dead tokens of one line of an agent file (spec §8): the line's share of the file's
 * always-loaded text, `round(alwaysTokens × lineChars / alwaysChars)`. The always-loaded text is
 * the whole file when its `load` is `always`, and the description's source lines when it is a
 * skill whose description alone is always loaded (`descriptionLoad: always`); a line outside it
 * counts 0. Never NaN, never more than the always-loaded tokens.
 */
export function lineDeadTokens(ctx: CheckContext, file: AgentFile, line: number): number {
  const m = measures(ctx, file.path);
  const own = m.lineChars[line - 1] ?? 0;
  if (file.load === 'always') {
    if (m.chars === 0) return 0;
    return Math.round((file.tokens * own) / m.chars);
  }
  if (file.descriptionLoad !== 'always' || file.descriptionTokens === undefined) return 0;
  const range = m.description;
  if (!range || line - 1 < range[0] || line - 1 >= range[1]) return 0;
  if (m.descriptionChars === 0) return 0;
  const tokens = Math.min(file.descriptionTokens, file.tokens);
  return Math.min(tokens, Math.round((tokens * own) / m.descriptionChars));
}

interface Measures {
  /** Code points of each line, without its line break. */
  lineChars: number[];
  /** Code points of the whole file. */
  chars: number;
  description: [number, number] | null;
  /** Code points of the description's lines joined with `\n`. */
  descriptionChars: number;
}

/** Per context and file, so a file with many findings is measured once (linear, spec §3). */
const cache = new WeakMap<CheckContext, Map<string, Measures>>();

function measures(ctx: CheckContext, path: string): Measures {
  let files = cache.get(ctx);
  if (!files) cache.set(ctx, (files = new Map()));
  const hit = files.get(path);
  if (hit) return hit;
  const text = ctx.read(path);
  const lineChars = text.split(/\r?\n/).map(codePoints);
  const description = descriptionLines(text);
  let descriptionChars = 0;
  if (description) {
    const [start, end] = description;
    for (let i = start; i < end; i++) descriptionChars += lineChars[i]!;
    descriptionChars += end - start - 1;
  }
  const m = { lineChars, chars: codePoints(text), description, descriptionChars };
  files.set(path, m);
  return m;
}
