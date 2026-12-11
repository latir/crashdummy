/**
 * `stale/missing-symbol` (spec §6, CD-31): an inline-code identifier that clearly names a code
 * symbol, is nowhere in the JS/TS code, and is tied to the repo's own code: a near miss of a
 * name the repo exports (`loadConfig` when `parseConfig` is exported: a renamed or removed API),
 * or named on the same line as a JS/TS file that does not declare it.
 *
 * Everything else is silent: a name that is merely absent is far more often a library API, a
 * name from another language or code the tool cannot see than a stale reference. Precision
 * first (spec §11): when unsure, no finding.
 *
 * "Nowhere in the code" is textual and errs towards silence: the name as a whole word on any
 * line of a source file that is not a comment line (strings count). Parsing is only needed to
 * confirm a near-miss export or a tied file, so a name in the comments of every file costs one
 * regex pass, not a parse per file.
 */
import { child, isNode, memberPath, parseFile, str, type AstNode } from '@crashdummy/shared';
import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, posix, relative } from 'node:path';
import { exportsOf } from '../exports.js';
import type { AgentFile, Finding } from '../report.js';
import { estimateTokens } from '../tokens.js';
import type { Check, CheckContext } from './context.js';
import { symbolCandidates, type SymbolCandidate } from './symbols.js';

export const MISSING_SYMBOL = 'stale/missing-symbol';

/** JS/TS source files, `.d.ts` included: indexed for exports and identifiers. */
const SOURCE = /\.(?:js|jsx|mjs|cjs|ts|tsx|mts|cts)$/;
/** Component files whose script the parser cannot read: searched as text only. */
const COMPONENT = /\.(?:vue|svelte|astro)$/;
/** Agent files whose text is markdown (the same set discovery reads references from). */
const MARKDOWN = /\.(?:md|mdc|markdown)$|(?:^|\/)\.(?:cursorrules|windsurfrules)$/i;
/** AST nodes that carry an identifier name. */
const NAME_NODES = new Set(['Identifier', 'JSXIdentifier', 'PrivateIdentifier']);
/** A line that is only comment: `// x`, `/* x`, ` * x` (JSDoc), `<!-- x`. */
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*|<!--)/;
/** A Unicode escape, which may spell an identifier (`load\u0043onfig`). */
const ESCAPE = /\\u\{([0-9A-Fa-f]+)\}|\\u([0-9A-Fa-f]{4})/g;
/**
 * Names after `export` at the start of a line, in a declaration (`export async function x`,
 * `export const x`) or a list (`export { a, b as c }`). A textual shortlist only: each near miss
 * is confirmed by parsing its file. Comment lines never match.
 */
const EXPORT_TEXT =
  /^[ \t]*export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\s*\*?|class|const\s+enum|const|let|var|interface|type|enum|namespace)\s+([A-Za-z_$][\w$]*)|^[ \t]*export\s+(?:type\s+)?(\{)/gm;
/**
 * First words a renamed leading word must use on both sides (`loadConfig` / `parseConfig`):
 * plain action verbs. Fixed and small on purpose, so a noun prefix (`HttpClient` / `ApiClient`,
 * `profileSchema` / `userSchema`) never matches. Deliberately absent: `use` (React hooks),
 * `define` (`defineConfig()` of Vite, Vitest, ESLint, Nuxt …), `is`, `has`, `on`, `to`, `with`.
 */
export const RENAME_VERBS: ReadonlySet<string> = new Set(
  (
    'load parse read write save get set fetch create make build init register validate handle ' +
    'render update delete remove add find resolve compute format convert transform generate ' +
    'process send start stop sync merge normalize serialize encode decode compile apply reset'
  ).split(' '),
);
/**
 * Files parsed at most per missing name to confirm a near miss. A shortlisted export that is not
 * real (in a string, say) costs a parse; past this many, the name stays silent.
 */
const MAX_CONFIRM_PARSES = 8;

/** Dependencies the check needs beyond its context. */
export interface MissingSymbolOptions {
  /** Every file discovery walked under the root (`walk(root, options)`), root-relative. */
  paths: readonly string[];
}

/** `text` with identifier escapes decoded, so `load\u0043onfig` is seen as `loadConfig`. */
function decodeEscapes(text: string): string {
  if (!text.includes('\\u')) return text;
  return text.replace(ESCAPE, (raw, braced: string | undefined, four: string | undefined) => {
    const code = parseInt(braced ?? four!, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : raw;
  });
}

const escapeRegExp = (s: string) => s.replace(/[$]/g, '\\$&');

/**
 * The names among `names` that occur as a whole word on a non-comment line of some file in
 * `texts`. One regex pass per file; stops once every name is found. Linear: line starts are
 * tracked forward, never searched backwards.
 */
function foundInText(texts: Iterable<string>, names: ReadonlySet<string>): Set<string> {
  const found = new Set<string>();
  if (names.size === 0) return found;
  const pattern = [...names]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|');
  const word = new RegExp(`(?<![\\w$])(?:${pattern})(?![\\w$])`, 'g');
  for (const raw of texts) {
    const text = decodeEscapes(raw);
    let lineStart = 0;
    let lineEnd = -1;
    let comment = false;
    for (const m of text.matchAll(word)) {
      if (found.has(m[0])) continue;
      if (m.index > lineEnd) {
        lineStart = text.lastIndexOf('\n', m.index) + 1;
        lineEnd = text.indexOf('\n', m.index);
        if (lineEnd === -1) lineEnd = text.length;
        comment = COMMENT_LINE.test(text.slice(lineStart, Math.min(lineEnd, lineStart + 200)));
      }
      if (!comment && found.add(m[0]).size === names.size) return found;
    }
  }
  return found;
}

/** The words of a camelCase or PascalCase name: `getHTTPResponse` → get, HTTP, Response. */
function words(name: string): string[] {
  return name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+|[_$]+/g) ?? [];
}

/**
 * Whether `a[ai..ae)` and `b[bi..be)` are at most `k` edits apart (insert, delete, substitute,
 * swap neighbours). Common ends are stripped first, so the first remaining characters differ and
 * one edit must start there: at most 4^k branches, each linear.
 */
function withinEdits(
  a: string,
  ai: number,
  ae: number,
  b: string,
  bi: number,
  be: number,
  k: number,
): boolean {
  while (ai < ae && bi < be && a.charCodeAt(ai) === b.charCodeAt(bi)) {
    ai++;
    bi++;
  }
  while (ae > ai && be > bi && a.charCodeAt(ae - 1) === b.charCodeAt(be - 1)) {
    ae--;
    be--;
  }
  const la = ae - ai;
  const lb = be - bi;
  if (la === 0 || lb === 0) return Math.max(la, lb) <= k;
  if (k === 0 || Math.abs(la - lb) > k) return false;
  return (
    withinEdits(a, ai + 1, ae, b, bi + 1, be, k - 1) ||
    withinEdits(a, ai + 1, ae, b, bi, be, k - 1) ||
    withinEdits(a, ai, ae, b, bi + 1, be, k - 1) ||
    (la >= 2 &&
      lb >= 2 &&
      a[ai] === b[bi + 1] &&
      a[ai + 1] === b[bi] &&
      withinEdits(a, ai + 2, ae, b, bi + 2, be, k - 1))
  );
}

/**
 * The edit distance of `a` and `b` (1 or 2) when it is a typo inside the names, else undefined:
 * the shorter name has at least 7 characters and they are 1 edit apart, or at least 12 and 2
 * apart, and the edits are inside: after the longest common prefix, a common suffix of at least
 * one character is left (and the prefix is at least one character). So adding or removing a
 * trailing `s`, `es` or digit (`readFile` / `readFiles`, `useAuth0` / `useAuth`,
 * `getStaticPaths2`), a leading character (`IUserService`) or a case change of the first letter
 * never counts: those are far more often a library's name than a typo of the repo's.
 */
function insideEdit(a: string, b: string): number | undefined {
  const shorter = Math.min(a.length, b.length);
  if (shorter < 7) return undefined;
  const max = shorter >= 12 ? 2 : 1;
  if (Math.abs(a.length - b.length) > max) return undefined;
  let p = 0;
  while (p < shorter && a.charCodeAt(p) === b.charCodeAt(p)) p++;
  let q = 0;
  while (q < shorter - p && a.charCodeAt(a.length - 1 - q) === b.charCodeAt(b.length - 1 - q)) q++;
  if (p === 0 || q === 0) return undefined;
  for (let k = 1; k <= max; k++) {
    if (withinEdits(a, p, a.length - q, b, p, b.length - q, k)) return k;
  }
  return undefined;
}

/** What an exported name must look like to be a near miss of one missing name (a pre-check). */
interface NearMissKey {
  /** First and last character, for an inside edit; undefined when the name is under 7. */
  ends: string | undefined;
  length: number;
  /** The words after a leading verb, for a renamed verb; '' when the rule cannot apply. */
  tail: string;
}

function keyOf(name: string): NearMissKey {
  const own = words(name);
  const tail = own.length >= 2 && RENAME_VERBS.has(own[0]!) ? own.slice(1).join('') : '';
  return {
    ends: name.length >= 7 ? name[0]! + name[name.length - 1]! : undefined,
    length: name.length,
    tail: tail.length >= 6 ? tail : '',
  };
}

/**
 * A ranker for near misses of the missing name `name`: how close an exported name is (lower is
 * closer), or undefined when it is not a near miss (spec §6):
 *
 * - a typo inside the name (`insideEdit`): 1 or 2;
 * - a renamed leading verb: the same number of words (two or more), the same words after the
 *   first, at least 6 characters of them, and two different first words that are both in
 *   `RENAME_VERBS` (`loadConfig` / `parseConfig`): 3.
 */
function nearMissTo(name: string): (exported: string) => number | undefined {
  const own = words(name);
  const { tail } = keyOf(name);
  return (exported) => {
    if (exported === name) return undefined;
    const d = insideEdit(name, exported);
    if (d !== undefined) return d;
    if (tail === '' || !exported.endsWith(tail)) return undefined;
    const other = words(exported);
    if (other.length !== own.length || other.slice(1).join('') !== tail) return undefined;
    return other[0] !== own[0] && RENAME_VERBS.has(other[0]!) ? 3 : undefined;
  };
}

/** `nearMissTo(name)(exported)`. */
export function nearMiss(name: string, exported: string): number | undefined {
  return nearMissTo(name)(exported);
}

/** `path` from the agent file `from`, then from the root; root-relative or null if outside. */
function resolvePaths(from: string, path: string): string[] {
  return [posix.join(posix.dirname(from), path), posix.normalize(path)].filter(
    (p, i, all) =>
      p !== '..' && !p.startsWith('../') && !posix.isAbsolute(p) && all.indexOf(p) === i,
  );
}

/** Characters as code points, the unit of the token estimate (spec §5). */
function codePoints(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

/**
 * Dead tokens per line (spec §8): the line's share of the file's tokens, line break included,
 * when the whole file is always loaded; 0 otherwise or for an empty file. Line lengths are
 * counted once, so any number of findings costs one pass over the file.
 */
function lineDeadTokens(file: AgentFile, text: string): (line: number) => number {
  if (file.load !== 'always') return () => 0;
  const total = codePoints(text);
  if (total === 0) return () => 0;
  const tokens = estimateTokens(text);
  const lines = text.split('\n');
  const chars = lines.map((l, i) => codePoints(l) + (i < lines.length - 1 ? 1 : 0));
  return (line) => Math.round((tokens * (chars[line - 1] ?? 0)) / total);
}

interface Occurrence extends SymbolCandidate {
  file: AgentFile;
  /** The raw text of the candidate's line. */
  text: string;
  dead: (line: number) => number;
}

/** Whether `name` occurs as a whole word in `text`. */
function namedIn(text: string, name: string): boolean {
  return new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`).test(text);
}

/** The check, over discovery's walk of the root. */
export function createMissingSymbol(options: MissingSymbolOptions): Check {
  return (ctx) => {
    const occurrences: Occurrence[] = ctx.files
      .filter((f) => MARKDOWN.test(f.path))
      .flatMap((file) => {
        const text = ctx.read(file.path);
        if (text.includes('\0')) return [];
        const candidates = symbolCandidates(text);
        if (candidates.length === 0) return [];
        const lines = text.split(/\r?\n/);
        const dead = lineDeadTokens(file, text);
        return candidates.map((c) => ({ ...c, file, text: lines[c.line - 1] ?? '', dead }));
      });
    if (occurrences.length === 0) return [];
    const sources = options.paths.filter((p) => SOURCE.test(p));
    // No JS/TS code: nothing can be said (a Go or Python repo would flag every symbol).
    if (sources.length === 0) return [];

    const names = new Set(occurrences.map((o) => o.name));
    const searched = [...sources, ...options.paths.filter((p) => COMPONENT.test(p))];
    const found = foundInText(
      (function* () {
        for (const p of searched) yield ctx.read(p);
      })(),
      names,
    );
    const missing = new Set([...names].filter((n) => !found.has(n)));
    if (missing.size === 0) return [];

    const near = nearMisses(ctx, sources, missing);
    const tiedFile = tiedFiles(ctx);
    const findings: Finding[] = [];
    // Whether a line names an export, once per file, line and export: a long line can hold
    // thousands of occurrences, and scanning it for each would be quadratic.
    const contrast = new Map<string, boolean>();
    for (const o of occurrences) {
      if (!missing.has(o.name)) continue;
      // Each path as written: the first resolution that is a file inside the root decides.
      const tied: { path: string; names: Set<string> | typeof UNKNOWN }[] = [];
      for (const p of o.paths) {
        for (const r of resolvePaths(o.file.path, p)) {
          const names = tiedFile(r);
          if (names === undefined) continue;
          tied.push({ path: r, names });
          break;
        }
      }
      // A named file that holds the name, or whose names are unknown, settles it: silent, even
      // when a near miss exists elsewhere (Copilot round 2).
      if (tied.some((t) => t.names === UNKNOWN || t.names.has(o.name))) continue;
      const hit = near.get(o.name);
      let message: string | undefined;
      if (hit) {
        // "Use `ApiClient`, not `HttpClient`": the line names the export, so it is a contrast.
        const key = `${o.file.path}\0${o.line}\0${hit.name}`;
        let named = contrast.get(key);
        if (named === undefined) contrast.set(key, (named = namedIn(o.text, hit.name)));
        if (named) continue;
        message = `\`${o.name}\` is not in the JS/TS code; did you mean \`${hit.name}\` (exported by \`${hit.path}\`)?`;
      } else if (tied.length > 0) {
        message = `\`${o.name}\` is not declared in \`${tied[0]!.path}\`, nor anywhere else in the JS/TS code.`;
      }
      if (message === undefined) continue;
      findings.push({
        rule: MISSING_SYMBOL,
        severity: 'warn',
        file: o.file.path,
        line: o.line,
        message,
        ref: o.name,
        deadTokens: o.dead(o.line),
      });
    }
    return findings;
  };
}

/**
 * For each missing name, its closest near miss among the names the repo exports, with the file
 * that exports it. Exports are shortlisted from the text and confirmed by parsing; a file with a
 * syntax error confirms nothing. A cheap pre-check (first and last character and length for an
 * inside edit, the tail for a renamed verb) rejects almost every exported name before ranking;
 * when no missing name can have a near miss at all, no source is scanned for exports.
 */
function nearMisses(
  ctx: CheckContext,
  sources: readonly string[],
  missing: ReadonlySet<string>,
): Map<string, { name: string; path: string }> {
  interface Probe {
    name: string;
    length: number;
    rank: (e: string) => number | undefined;
  }
  const byEnds = new Map<string, Probe[]>();
  const byTail: (Probe & { tail: string })[] = [];
  for (const name of missing) {
    const key = keyOf(name);
    const probe: Probe = { name, length: key.length, rank: nearMissTo(name) };
    if (key.ends !== undefined) {
      const list = byEnds.get(key.ends);
      if (list) list.push(probe);
      else byEnds.set(key.ends, [probe]);
    }
    if (key.tail !== '') byTail.push({ ...probe, tail: key.tail });
  }
  const result = new Map<string, { name: string; path: string }>();
  if (byEnds.size === 0 && byTail.length === 0) return result;

  // name → exported name → rank and the files that seem to export it
  const shortlist = new Map<string, Map<string, { rank: number; paths: string[] }>>();
  const consider = (probe: Probe, e: string, path: string) => {
    const rank = probe.rank(e);
    if (rank === undefined) return;
    let byName = shortlist.get(probe.name);
    if (!byName) shortlist.set(probe.name, (byName = new Map()));
    const entry = byName.get(e);
    if (!entry) byName.set(e, { rank, paths: [path] });
    else if (!entry.paths.includes(path)) entry.paths.push(path);
  };
  for (const path of sources) {
    const text = ctx.read(path);
    if (!text.includes('export')) continue;
    for (const e of exportedNames(text)) {
      const sameEnds = byEnds.get(e[0]! + e[e.length - 1]!);
      if (sameEnds) {
        for (const probe of sameEnds) {
          if (Math.abs(probe.length - e.length) <= 2) consider(probe, e, path);
        }
      }
      for (const probe of byTail) if (e.endsWith(probe.tail)) consider(probe, e, path);
    }
  }
  const parsed = new Map<string, Set<string> | null>();
  const exportsIn = (path: string): Set<string> | null => {
    let out = parsed.get(path);
    if (out === undefined) {
      const file = parseFile(path, ctx.read(path));
      out =
        file.errors.length > 0 || !isNode(file.program) ? null : new Set(exportsOf(file.program));
      parsed.set(path, out);
    }
    return out;
  };
  for (const [name, byName] of shortlist) {
    const ranked = [...byName].sort(
      ([a, x], [b, y]) => x.rank - y.rank || (a < b ? -1 : a > b ? 1 : 0),
    );
    let tries = 0;
    outer: for (const [e, { paths }] of ranked) {
      for (const path of paths) {
        if (++tries > MAX_CONFIRM_PARSES) break outer;
        if (exportsIn(path)?.has(e)) {
          result.set(name, { name: e, path });
          break outer;
        }
      }
    }
  }
  return result;
}

/**
 * The names `export` at a line start seems to export, from the text. An `export { … }` list may
 * span lines; its closing brace is found with a forward-only cursor, so many unterminated lists
 * cost one scan, not one per list (Copilot round 2).
 */
export function exportedNames(text: string): string[] {
  const out: string[] = [];
  let close = -1; // the first `}` at or after the last list start; text.length when none is left
  for (const m of text.matchAll(EXPORT_TEXT)) {
    if (m[1] !== undefined) {
      out.push(m[1]);
      continue;
    }
    const open = m.index + m[0].length;
    if (close < open) {
      close = text.indexOf('}', open);
      if (close === -1) close = text.length;
    }
    if (close === text.length) continue; // unterminated: no list
    out.push(...listNames(text.slice(open, close)));
  }
  return out;
}

/** The exported names of an `export { a, b as c, type D }` list. */
function listNames(list: string): string[] {
  return list
    .split(',')
    .map((s) =>
      s
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)
        .pop()!
        .trim(),
    )
    .filter((s) => /^[A-Za-z_$][\w$]*$/.test(s));
}

/** A named file whose names cannot be known: it does not parse, or it exports opaquely. */
const UNKNOWN = Symbol('unknown');

/** Helpers that compiled code uses for `export * from` (TypeScript, esbuild). */
const REEXPORT_HELPERS: ReadonlySet<string> = new Set(['__exportStar', '__reExport']);

/**
 * Whether `node` makes a module's names unknowable from its own text: `export * from …` (any
 * target), `export =`, an anonymous or expression default export (importable under any name),
 * `module.exports = <anything but an object literal>`, or a compiled `export *` helper.
 * `export * as ns from …` and `module.exports.helper = …` stay known.
 */
function opaqueExport(node: AstNode): boolean {
  switch (node.type) {
    case 'ExportAllDeclaration':
      return child(node, 'exported') === undefined;
    case 'TSExportAssignment':
      return true;
    case 'ExportDefaultDeclaration': {
      const decl = child(node, 'declaration');
      if (!decl) return true;
      if (decl.type === 'FunctionDeclaration' || decl.type === 'ClassDeclaration') {
        return child(decl, 'id') === undefined;
      }
      return decl.type !== 'Identifier' && !decl.type.startsWith('TS');
    }
    case 'AssignmentExpression': {
      const left = child(node, 'left');
      return (
        left !== undefined &&
        memberPath(left)?.join('.') === 'module.exports' &&
        child(node, 'right')?.type !== 'ObjectExpression'
      );
    }
    case 'CallExpression': {
      const callee = child(node, 'callee');
      const named = callee?.type === 'MemberExpression' ? child(callee, 'property') : callee;
      const name = named && str(named, 'name');
      return name !== undefined && REEXPORT_HELPERS.has(name);
    }
    default:
      return false;
  }
}

/** The names `program` exports or holds as an identifier anywhere, or UNKNOWN when opaque. */
function namesIn(program: unknown): Set<string> | typeof UNKNOWN {
  const hit = new Set<string>();
  const stack: unknown[] = [program];
  while (stack.length > 0) {
    const value = stack.pop();
    if (Array.isArray(value)) {
      for (const v of value) if (typeof v === 'object' && v !== null) stack.push(v);
      continue;
    }
    if (!isNode(value)) continue;
    if (opaqueExport(value)) return UNKNOWN;
    if (NAME_NODES.has(value.type) && typeof value['name'] === 'string') hit.add(value['name']);
    for (const key in value) {
      const v = value[key];
      if (typeof v === 'object' && v !== null) stack.push(v);
    }
  }
  if (isNode(program)) for (const name of exportsOf(program)) hit.add(name);
  return hit;
}

/**
 * For a root-relative path: undefined when it is not a regular file inside the root (missing, a
 * directory, or outside once symlinks are resolved, parent directories included: Copilot round
 * 2); else the names it declares, exports or uses, or UNKNOWN when it does not parse or exports
 * opaquely. Read even when the walk skips it (a `build/` folder): it was named.
 */
function tiedFiles(ctx: CheckContext): (path: string) => Set<string> | typeof UNKNOWN | undefined {
  const cache = new Map<string, Set<string> | typeof UNKNOWN | undefined>();
  let realRoot: string | undefined;
  return (path) => {
    if (cache.has(path)) return cache.get(path);
    let names: Set<string> | typeof UNKNOWN | undefined;
    try {
      realRoot ??= realpathSync(ctx.root);
      const abs = join(ctx.root, path);
      const rel = relative(realRoot, realpathSync(abs));
      if (rel !== '' && !rel.startsWith('..') && !isAbsolute(rel) && statSync(abs).isFile()) {
        const file = parseFile(path, ctx.read(path));
        names = file.errors.length === 0 ? namesIn(file.program) : UNKNOWN;
      }
    } catch {
      // missing or unreadable
    }
    cache.set(path, names);
    return names;
  };
}
