/**
 * `stale/missing-symbol` (spec §6, CD-31): an inline-code identifier that clearly names a code
 * symbol, when no JS/TS file under the root exports it or uses it as an identifier.
 *
 * "Or uses it" is the precision choice (plan CD-31): docs rightly name methods, imported
 * functions and local helpers that nothing exports. A name only in comments or strings does
 * not count. A file that contains the name but does not parse makes the name unknown, and an
 * unknown name is never flagged.
 *
 * The index is lazy: no candidate, no walk; a source file is parsed only when its text holds an
 * unresolved candidate as a whole word.
 */
import { isNode, parseFile } from '@crashdummy/shared';
import { walk } from '../discover.js';
import { exportsOf } from '../exports.js';
import type { AgentFile, Finding } from '../report.js';
import { estimateTokens } from '../tokens.js';
import type { Check, CheckContext } from './context.js';
import { symbolCandidates } from './symbols.js';

export const MISSING_SYMBOL = 'stale/missing-symbol';

/** JS/TS source files, `.d.ts` included. */
const SOURCE = /\.(?:js|jsx|mjs|cjs|ts|tsx|mts|cts)$/;
/** Agent files whose text is markdown (the same set discovery reads references from). */
const MARKDOWN = /\.(?:md|mdc|markdown)$|(?:^|\/)\.(?:cursorrules|windsurfrules)$/i;
/** AST nodes that carry an identifier name. */
const NAME_NODES = new Set(['Identifier', 'JSXIdentifier', 'PrivateIdentifier']);

/** The names in `names` that occur in `text` as whole identifier-like words. One pass. */
function wordsIn(text: string, names: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/[A-Za-z_$][\w$]*/g)) if (names.has(m[0])) out.add(m[0]);
  return out;
}

/** The names in `wanted` that `program` exports or holds as an identifier anywhere. */
function namesIn(program: unknown, wanted: ReadonlySet<string>): Set<string> {
  const hit = new Set<string>();
  const stack: unknown[] = [program];
  while (stack.length > 0) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      for (const v of value) if (typeof v === 'object' && v !== null) stack.push(v);
      continue;
    }
    if (!isNode(value)) continue;
    if (NAME_NODES.has(value.type) && typeof value['name'] === 'string') {
      if (wanted.has(value['name'])) hit.add(value['name']);
    }
    for (const key in value) {
      const v = value[key];
      if (typeof v === 'object' && v !== null) stack.push(v);
    }
  }
  if (isNode(program)) for (const name of exportsOf(program)) if (wanted.has(name)) hit.add(name);
  return hit;
}

/**
 * The names among `names` that no JS/TS source under the root exports or uses, or null when
 * the root has no JS/TS source at all (then nothing can be said).
 */
function missingNames(ctx: CheckContext, names: ReadonlySet<string>): Set<string> | null {
  const sources = walk(ctx.root).filter((p) => SOURCE.test(p));
  if (sources.length === 0) return null;
  const missing = new Set(names); // still missing so far
  // Smallest files first: most names resolve in a few small modules. The result does not depend
  // on the order, only the time does.
  const texts = sources
    .map((path) => ({ path, text: ctx.read(path) }))
    .sort((a, b) => a.text.length - b.text.length || (a.path < b.path ? -1 : 1));
  for (const { path, text } of texts) {
    if (missing.size === 0) break;
    const wanted = wordsIn(text, missing);
    if (wanted.size === 0) continue;
    const file = parseFile(path, text);
    // A syntax error: the file may use any of these names, so they are unknown, never missing.
    const found = file.errors.length > 0 ? wanted : namesIn(file.program, wanted);
    for (const name of found) missing.delete(name);
  }
  return missing;
}

/** Characters as code points, the unit of the token estimate (spec §5). */
function codePoints(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

/**
 * Dead tokens of one line (spec §8): the line's share of the file's tokens, line break
 * included, when the whole file is always loaded; 0 otherwise or for an empty file.
 */
function lineDeadTokens(file: AgentFile, text: string): (line: number) => number {
  if (file.load !== 'always') return () => 0;
  const total = codePoints(text);
  const tokens = estimateTokens(text);
  const lines = text.split('\n');
  return (line) => {
    if (total === 0) return 0;
    const chars = codePoints(lines[line - 1] ?? '') + (line < lines.length ? 1 : 0);
    return Math.round((tokens * chars) / total);
  };
}

export const missingSymbol: Check = (ctx) => {
  const occurrences = ctx.files
    .filter((f) => MARKDOWN.test(f.path))
    .flatMap((file) => {
      const text = ctx.read(file.path);
      if (text.includes('\0')) return [];
      const candidates = symbolCandidates(text);
      if (candidates.length === 0) return [];
      const dead = lineDeadTokens(file, text);
      return candidates.map((c) => ({ file, dead, ...c }));
    });
  if (occurrences.length === 0) return [];
  const missing = missingNames(ctx, new Set(occurrences.map((o) => o.name)));
  if (missing === null) return [];
  return occurrences
    .filter((o) => missing.has(o.name))
    .map((o): Finding => ({
      rule: MISSING_SYMBOL,
      severity: 'warn',
      file: o.file.path,
      line: o.line,
      message: `\`${o.name}\` looks like a code symbol, but no JS/TS file under the root exports or uses it.`,
      ref: o.name,
      deadTokens: o.dead(o.line),
    }));
};
