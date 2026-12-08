/**
 * `stale/missing-path` (spec §6): a path in an inline code span or a markdown link that exists
 * neither relative to the agent file nor relative to the report root. Precision first: a
 * reference that could be valid (unanchored, an abbreviation of an existing path, a build
 * output, gitignored) is skipped, not flagged.
 */
import { posix } from 'node:path';
import type { Finding } from '../report.js';
import type { Check, CheckContext } from './context.js';
import { lineDeadTokens } from './dead.js';
import { codeSpans, linkDestinations } from './markdown.js';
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

interface Candidate {
  /** As written, for `ref`. */
  ref: string;
  /** Normalized: no `./`, no anchor, no `:line`. */
  path: string;
  /** Code spans need an existing first segment and no existing path ending with them. */
  span: boolean;
}

/** A code span that looks like a repo path, or null. */
export function spanCandidate(text: string): Candidate | null {
  if (text === '' || NOT_A_PATH.test(text)) return null;
  if (/^[-@~/#]/.test(text) || /^[a-z][a-z0-9+.-]*:/i.test(text)) return null;
  const path = text.replace(/#.*$/, '').replace(/:\d+(:\d+)?$/, '');
  if (!path.includes('/') || path.includes(':')) return null;
  return pathCandidate(text, path, true);
}

/** A link destination that is a relative path, or null (URLs, absolute, anchors only). */
export function linkCandidate(dest: string): Candidate | null {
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
  return { ref, path, span };
}

/** `path` against `base` (a root-relative directory), or null when it leaves the root. */
function resolveIn(base: string, path: string): string | null {
  const out = posix.normalize(posix.join(base, path));
  return out === '..' || out.startsWith('../') ? null : out === '.' ? '' : out;
}

/**
 * Why `c`, referenced from `file`, is stale, or null when it exists or could be valid.
 * Bases: the file's directory, then the report root.
 */
function staleness(repo: Repo, file: string, c: Candidate): string[] | null {
  const bases = [...new Set([posix.dirname(file) === '.' ? '' : posix.dirname(file), ''])];
  const resolved = bases
    .map((b) => resolveIn(b, c.path))
    .filter((p): p is string => p !== null && p !== '');
  if (resolved.length === 0) return null; // only outside the root
  if (resolved.some((p) => repo.exists(p))) return null;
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
    if (!c.path.startsWith('../') && repo.hasSuffix(c.path)) return null;
  }
  return resolved;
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
      const key = `${line}\0${c.path}`;
      if (seen.has(key)) return;
      seen.add(key);
      const resolved = staleness(repo, file.path, c);
      if (!resolved) return;
      pending.push({
        resolved,
        finding: {
          rule: MISSING_PATH,
          severity: 'warn',
          file: file.path,
          line,
          message: `${c.ref} does not exist relative to ${file.path} or to the report root.`,
          ref: c.ref,
          deadTokens: lineDeadTokens(ctx, file, line),
        },
      });
    };
    for (const s of codeSpans(text)) consider(s.line, spanCandidate(s.text));
    for (const l of linkDestinations(text)) consider(l.line, linkCandidate(l.text));
  }
  // One git call for everything that would be flagged: a gitignored path is local, not stale.
  const ignored = repo.ignored([...new Set(pending.flatMap((p) => p.resolved))].sort());
  return pending.filter((p) => !p.resolved.some((r) => ignored.has(r))).map((p) => p.finding);
};
