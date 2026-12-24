import { readFrontmatter, usableDescription } from '../frontmatter.js';
import type { AgentFile } from '../report.js';
import type { CheckContext } from './context.js';

/**
 * The 0-based source lines `[start, end)` that hold a skill's description: the `description:`
 * key and its indented continuation lines in the frontmatter (the last such key wins, as in the
 * reader) when the description is usable (`usableDescription`, as in discovery), or else the
 * body's first paragraph (Claude Code's fallback). Null when there is none.
 */
export function descriptionLines(text: string): [number, number] | null {
  const lines = text.split(/\r?\n/);
  let bodyStart = 0;
  if (lines[0]?.replace(/^﻿/, '').trimEnd() === '---') {
    const close = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
    if (close !== -1) {
      if (usableDescription(readFrontmatter(text)) !== null) {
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

/** What the dead-token formula needs of one file (spec §8), measured once per file. */
export interface Measures {
  /** Code points before each line (1-based lines, line terminators included), then the total. */
  lineStarts: Int32Array;
  /** The always-loaded text as a code-point range `[start, end)`, or null when there is none. */
  always: [number, number] | null;
  /** Estimated tokens of the always-loaded text. */
  alwaysTokens: number;
}

/** Code points before each line, line terminators included, with the total as the last entry. */
export function lineStarts(text: string): Int32Array {
  const starts = [0];
  let chars = 0;
  for (const ch of text) {
    chars++;
    if (ch === '\n') starts.push(chars);
  }
  if (starts.at(-1) !== chars) starts.push(chars);
  return Int32Array.from(starts);
}

/**
 * Measure a file for the dead-token formula (spec §8). Its always-loaded text is the whole file
 * when its `load` is `always`; the description's source lines when it is a skill whose
 * description alone is always loaded (`descriptionLoad: always`, counted apart as in §4); and
 * nothing otherwise.
 */
export function measure(file: AgentFile, text: string): Measures {
  const starts = lineStarts(text);
  const total = starts.at(-1)!;
  if (file.load === 'always') {
    return { lineStarts: starts, always: [0, total], alwaysTokens: file.tokens };
  }
  if (file.descriptionLoad !== 'always' || file.descriptionTokens === undefined) {
    return { lineStarts: starts, always: null, alwaysTokens: 0 };
  }
  const lines = descriptionLines(text);
  const tokens = Math.min(file.descriptionTokens, file.tokens);
  if (!lines) return { lineStarts: starts, always: null, alwaysTokens: 0 };
  const at = (line0: number) => starts[Math.min(line0, starts.length - 1)]!;
  return { lineStarts: starts, always: [at(lines[0]), at(lines[1])], alwaysTokens: tokens };
}

/**
 * Dead tokens of a file's lines (spec §8): each range `[from, to]` (1-based, inclusive) is
 * those lines with their line terminators, intersected with the always-loaded text and merged,
 * so overlapping text counts once. `round(alwaysTokens × deadChars / alwaysChars)`: 0 when
 * there is no always-loaded text (or it is empty), never NaN, never above `alwaysTokens`.
 * Linear in the number of ranges after sorting.
 */
export function deadTokensOf(m: Measures, ranges: readonly (readonly [number, number])[]): number {
  if (!m.always) return 0;
  const [lo, hi] = m.always;
  if (hi <= lo) return 0;
  const last = m.lineStarts.length - 1;
  const at = (line0: number) => m.lineStarts[Math.max(0, Math.min(line0, last))]!;
  const spans = ranges
    .map(([from, to]) => [Math.max(lo, at(from - 1)), Math.min(hi, at(to))] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let dead = 0;
  let end = lo;
  for (const [a, b] of spans) {
    if (b <= end) continue;
    dead += b - Math.max(a, end);
    end = b;
  }
  return Math.min(m.alwaysTokens, Math.round((m.alwaysTokens * dead) / (hi - lo)));
}

/** Per context and file, so a file with many findings is measured once (linear, spec §3). */
const cache = new WeakMap<CheckContext, Map<string, Measures>>();

/** `measure`, cached per check context, file path and load. */
export function measuresOf(ctx: CheckContext, file: AgentFile): Measures {
  let files = cache.get(ctx);
  if (!files) cache.set(ctx, (files = new Map()));
  const key = `${file.path}\0${file.load}\0${file.descriptionLoad ?? ''}`;
  const hit = files.get(key);
  if (hit) return hit;
  const m = measure(file, ctx.read(file.path));
  files.set(key, m);
  return m;
}

/** Dead tokens of one line of an agent file alone (spec §6, §8). */
export function lineDeadTokens(ctx: CheckContext, file: AgentFile, line: number): number {
  return deadTokensOf(measuresOf(ctx, file), [[line, line]]);
}
