/**
 * `stale/missing-path` (spec §6): a path in an inline code span or a markdown link that exists
 * neither relative to the agent file nor relative to the report root. Precision first: a
 * reference that could be valid (unanchored, an abbreviation of an existing path, a build
 * output, gitignored) is skipped, not flagged.
 */
import { posix } from 'node:path';
import { readsMdcLinks } from '../registry.js';
import type { CheckFinding as Finding } from '../report.js';
import type { Check, CheckContext } from './context.js';
import { lineDeadTokens } from './dead.js';
import { type CodeSpan, codeSpans, linkDestinations } from './markdown.js';
import { repoOf, type Repo } from './repo.js';
import { isReadableMarkdown } from './scan.js';

export const MISSING_PATH = 'stale/missing-path';

/** Directories that exist only after an install or a build: a path into them is never stale. */
const GENERATED = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  'out',
  'tmp',
  'temp',
  '.cache',
  '.next',
  '.nuxt',
  '.turbo',
  '.vercel',
  '.output',
  'target',
]);

/** Characters that make a span a glob, a placeholder or code rather than a path. */
const NOT_A_PATH = /[\s*?[\]{}<>()$|;,'"`=!\\^%&]|\.\.\.|…/;
const SEGMENT = /^[\w.@+-]+$/;
/** Placeholder names (`CD-xx.md`, `my-rule.ts`, `foo/bar.ts`) are examples, not references. */
const PLACEHOLDER = /(^|[^a-z])((xx+|foo|bar|baz|example)(?![a-z])|(your|my)[-_])/i;

/**
 * Conventional branch and commit prefixes: `docs/fix-typo`, `feat/login` with no extension are
 * branch names more often than paths.
 */
const BRANCH_TYPES = new Set(
  (
    'feat feature features fix fixes bugfix hotfix docs doc chore chores refactor release ' +
    'releases test tests ci build perf style revert wip dependabot renovate'
  ).split(' '),
);

/** A verb before the span in its sentence: the path is one to create, not one that exists. */
const TO_CREATE =
  /\b(create[sd]?|creating|add(s|ed|ing)?|new|(re-?)?generate[sd]?|(re-?)?generating|write|writes|writing|written|make[s]?|making|touch|scaffold(s|ed|ing)?|rename[sd]?|renaming|move[sd]?|moving|emit(s|ted|ting)?|output(s|ting)?)\b/i;

const TO_CREATE_ALL = new RegExp(TO_CREATE.source, 'gi');

/** Module extensions an import may leave out (`./fmt` for `fmt.ts`). */
const MODULE_EXTENSIONS = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.d.ts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
];
/** TypeScript sources imported with their output extension (`./report.js` for `report.ts`). */
const OUTPUT_TO_SOURCE: Record<string, string[]> = {
  '.js': ['.ts', '.tsx'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts'],
  '.cjs': ['.cts'],
};

interface Candidate {
  /** As written, for `ref`. */
  ref: string;
  /** Normalized: no `./`, no anchor, no `:line`, no trailing `/`. */
  path: string;
  /** Code spans need an existing first segment and no existing path ending with them. */
  span: boolean;
  /** Written with a trailing `/`: a directory. */
  dir: boolean;
  /** A Cursor `mdc:` link: read from the report root only (spec §3). */
  rootOnly?: true;
}

/** A code span that looks like a repo path, or null. */
export function spanCandidate(text: string): Candidate | null {
  if (text === '' || NOT_A_PATH.test(text)) return null;
  if (/^[-@~/#]/.test(text) || /^[a-z][a-z0-9+.-]*:/i.test(text)) return null;
  const path = text.replace(/#.*$/, '').replace(/:\d+(:\d+)?$/, '');
  if (!path.includes('/') || path.includes(':')) return null;
  return pathCandidate(text, path, true);
}

/**
 * A link destination that is a relative path, or null (URLs, absolute, anchors only). With `mdc`
 * (a Cursor rule, spec §3), an `mdc:` destination is a repo path from the report root.
 */
export function linkCandidate(dest: string, mdc = false): Candidate | null {
  if (mdc && /^mdc:/i.test(dest)) {
    const c = linkCandidate(dest.slice(4));
    return c && { ...c, ref: dest, rootOnly: true };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(dest) || dest.startsWith('/') || dest.startsWith('#')) {
    return null;
  }
  let path = dest.split('#')[0]!.split('?')[0]!;
  try {
    path = decodeURIComponent(path);
  } catch {
    // keep it as written
  }
  if (path === '' || /[*?[\]{}<>$|\\]|\.\.\.|…/.test(path)) return null;
  return pathCandidate(dest, path, false);
}

function pathCandidate(ref: string, raw: string, span: boolean): Candidate | null {
  const path = posix.normalize(raw).replace(/\/$/, '');
  if (path === '.' || path === '' || posix.isAbsolute(path)) return null;
  const segments = path.split('/');
  if (segments.some((s) => s !== '..' && !SEGMENT.test(s))) return null;
  if (segments.some((s) => GENERATED.has(s)) || PLACEHOLDER.test(path)) return null;
  return { ref, path, span, dir: raw.endsWith('/') };
}

/** A last segment with no extension (a leading dot, as in `.env`, is not one). */
function extensionless(name: string): boolean {
  return !name.slice(1).includes('.');
}

/**
 * Whether `name`, the last segment of a missing path, names an entry of `names` as a module
 * specifier would: `fmt` for `fmt.ts` (or `users` for `users.go`: any extension), `vite.config`
 * for `vite.config.ts`, `report.js` for `report.ts`.
 */
function moduleMatch(name: string, names: readonly string[]): boolean {
  if (extensionless(name) && names.some((n) => n.startsWith(`${name}.`))) return true;
  if (MODULE_EXTENSIONS.some((ext) => names.includes(`${name}${ext}`))) return true;
  const ext = posix.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  return (OUTPUT_TO_SOURCE[ext] ?? []).some((e) => names.includes(`${stem}${e}`));
}

/** `path` exists, or is a module specifier for a file that does (`moduleMatch`). */
function found(repo: Repo, path: string): boolean {
  if (repo.exists(path)) return true;
  const dir = posix.dirname(path) === '.' ? '' : posix.dirname(path);
  return (dir === '' || repo.exists(dir)) && moduleMatch(posix.basename(path), repo.list(dir));
}

/** Some repo path is `path` or ends with `/path`, also as a module specifier. */
function foundAsSuffix(repo: Repo, path: string): boolean {
  if (repo.hasSuffix(path)) return true;
  const name = posix.basename(path);
  const dir = posix.dirname(path) === '.' ? '' : posix.dirname(path);
  const byDir = new Map<string, string[]>();
  for (const p of repo.paths()) {
    const at = p.lastIndexOf('/');
    const parent = at === -1 ? '' : p.slice(0, at);
    if (dir !== '' && parent !== dir && !parent.endsWith(`/${dir}`)) continue;
    const names = byDir.get(parent) ?? [];
    names.push(p.slice(at + 1));
    byDir.set(parent, names);
  }
  return [...byDir.values()].some((names) => moduleMatch(name, names));
}

/** The root-relative directory of a root-relative path ('' for the root). */
function dirOf(path: string): string {
  const dir = posix.dirname(path);
  return dir === '.' ? '' : dir;
}

/** `path` against `base` (a root-relative directory), or null when it leaves the root. */
function resolveIn(base: string, path: string): string | null {
  const out = posix.normalize(posix.join(base, path));
  return out === '..' || out.startsWith('../') ? null : out === '.' ? '' : out;
}

/**
 * Why `c`, referenced from `file`, is stale, or null when it exists or could be valid.
 * Bases: the file's real directory (its own directory unless it is reached through a symlinked
 * folder, spec §3), then the report root.
 */
function staleness(repo: Repo, file: string, c: Candidate): string[] | null {
  // A file behind a symlinked folder resolves from its real directory only, as the file system
  // does (spec §6): its linked directory could reach an unrelated file.
  const bases = c.rootOnly ? [''] : [...new Set([dirOf(repo.real(file)), ''])];
  const resolved = bases
    .map((b) => resolveIn(b, c.path))
    .filter((p): p is string => p !== null && p !== '');
  if (resolved.length === 0) return null; // only outside the root
  if (resolved.some((p) => found(repo, p))) return null;
  if (c.span) {
    // Anchored: the first real segment exists from one of the bases. `owner/repo` is not.
    const first = c.path.split('/').findIndex((s) => s !== '..');
    const anchor = c.path
      .split('/')
      .slice(0, first + 1)
      .join('/');
    const anchored = bases.some((b) => {
      const a = resolveIn(b, anchor);
      return a !== null && a !== '' && repo.exists(a);
    });
    if (!anchored) return null;
    // An abbreviation of an existing path (`rules/lattice.json`) is not stale.
    if (!c.path.startsWith('../') && foundAsSuffix(repo, c.path)) return null;
    // `docs/fix-typo`, `feat/login`: a branch name, unless written as a directory.
    const segments = c.path.split('/');
    const name = segments[segments.length - 1]!;
    if (!c.dir && extensionless(name) && BRANCH_TYPES.has(segments[0]!)) return null;
  }
  return resolved;
}

const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s/;

/**
 * `line` after its last `.`, `!`, `?` or `;` followed by whitespace, as `creationReader` counts
 * a break, so `Node.js` or `a.ts` is not one. One backward scan, linear in its length.
 */
function lastSentence(line: string): string {
  let at = line.length;
  while (at > 0 && !('.!?;'.includes(line[at - 1]!) && /\s/.test(line[at] ?? ''))) at--;
  return line.slice(at);
}

/**
 * Per line: whether it is a list item under a lead-in that creates its items, a line ending
 * with `:` whose last sentence has a creation verb ("Configs are written per agent:"). Blank
 * and indented lines keep the list going; any other line starts over. One pass: linear.
 */
function createdLists(lines: readonly string[]): boolean[] {
  const out: boolean[] = [];
  let creates = false;
  for (const line of lines) {
    if (LIST_ITEM.test(line)) out.push(creates);
    else {
      out.push(false);
      if (line.trim() !== '' && !/^\s/.test(line)) {
        const end = line.trimEnd();
        creates = end.endsWith(':') && TO_CREATE.test(lastSentence(end));
      }
    }
  }
  return out;
}

/**
 * Whether a code span is a path to create: "Create `scripts/deploy.sh`". Only its sentence before
 * it on the same line counts, from the last `.`, `!`, `?` or `;` followed by whitespace (or right
 * before the span); with no sentence break before it on a list item, the list's lead-in counts
 * too (`createdLists`). Spans must come in order; each line is scanned once, however many spans
 * it holds (spec §3: readers are linear).
 */
function creationReader(text: string): (span: CodeSpan) => boolean {
  const lines = text.split(/\r?\n/);
  let lists: boolean[] | undefined;
  let current = -1;
  let line = '';
  let boundaries: number[] = [];
  let verbs: { start: number; end: number }[] = [];
  let b = 0;
  let v = 0;
  let boundary = -1;
  let verb = -1;
  return (span) => {
    if (span.line !== current) {
      current = span.line;
      line = lines[span.line - 1] ?? '';
      // A list marker (`1.`) is not a sentence break.
      const marker = LIST_ITEM.exec(line)?.[0].length ?? 0;
      boundaries = [...line.matchAll(/[.!?;](?=\s)/g)]
        .map((m) => m.index)
        .filter((i) => i >= marker);
      verbs = [...line.matchAll(TO_CREATE_ALL)].map((m) => ({
        start: m.index,
        end: m.index + m[0].length,
      }));
      [b, v, boundary, verb] = [0, 0, -1, -1];
    }
    const at = span.column;
    while (b < boundaries.length && boundaries[b]! + 1 < at) boundary = boundaries[b++]!;
    while (v < verbs.length && verbs[v]!.end <= at) verb = verbs[v++]!.start;
    if (/[.!?;]/.test(line[at - 1] ?? '')) return false; // the sentence before it is empty
    if (verb > boundary) return true;
    return boundary === -1 && (lists ??= createdLists(lines))[span.line - 1] === true;
  };
}

export const missingPath: Check = (ctx: CheckContext) => {
  const repo = repoOf(ctx);
  const pending: { finding: Finding; resolved: string[] }[] = [];
  for (const file of ctx.files) {
    if (!isReadableMarkdown(ctx, file.path)) continue;
    const text = ctx.read(file.path);
    const seen = new Set<string>();
    const consider = (line: number, c: Candidate | null) => {
      if (!c) return;
      // Deduplicated among findings only: a span skipped as unanchored does not hide a link.
      // Root-only (`mdc:`) and ordinary candidates resolve differently, so they never share a key.
      const key = `${line}\0${c.rootOnly ? 'root' : 'rel'}\0${c.path}`;
      if (seen.has(key)) return;
      const resolved = staleness(repo, file.path, c);
      if (!resolved) return;
      seen.add(key);
      pending.push({
        resolved,
        finding: {
          rule: MISSING_PATH,
          severity: 'warn',
          file: file.path,
          line,
          message: c.rootOnly
            ? `${c.ref} does not exist relative to the report root.`
            : `${c.ref} does not exist relative to ${file.path} or to the report root.`,
          ref: c.ref,
          deadTokens: lineDeadTokens(ctx, file, line),
          deadLines: [line, line],
        },
      });
    };
    const toCreate = creationReader(text);
    for (const s of codeSpans(text)) {
      if (!toCreate(s)) consider(s.line, spanCandidate(s.text));
    }
    const mdc = readsMdcLinks(file.path);
    for (const l of linkDestinations(text)) consider(l.line, linkCandidate(l.text, mdc));
  }
  // One git call for everything that would be flagged: a gitignored path is local, not stale.
  const ignored = repo.ignored([...new Set(pending.flatMap((p) => p.resolved))].sort());
  return pending.filter((p) => !p.resolved.some((r) => ignored.has(r))).map((p) => p.finding);
};
