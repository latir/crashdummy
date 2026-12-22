/**
 * `stale/missing-script` (spec §6): `npm run x`, `npm test`, `npm start`, `pnpm x`, `pnpm run x`,
 * `yarn x`, `yarn run x` and `bun run x` where `x` is not a script in the nearest `package.json`
 * above the agent file, nor in the root one. Looked for in inline code spans and in fenced
 * shell blocks. Precision first: anything that could still run (a built-in command, a binary,
 * a script of another workspace package, a command after `cd` or behind a flag) is skipped.
 */
import { existsSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { AgentFile, CheckFinding as Finding } from '../report.js';
import type { Check, CheckContext } from './context.js';
import { lineDeadTokens } from './dead.js';
import { codeSpans, fencedLines } from './markdown.js';
import { repoOf } from './repo.js';
import { isReadableMarkdown } from './scan.js';

export const MISSING_SCRIPT = 'stale/missing-script';

/** pnpm commands that are not scripts (pnpm 8 to 10, aliases included). */
const PNPM_BUILTINS = new Set(
  (
    'add i install it install-test update up upgrade remove rm uninstall un link ln unlink ' +
    'import rebuild rb prune fetch patch patch-commit patch-remove audit list ls ll la outdated ' +
    'why licenses exec dlx create init publish pack store root bin env setup server config c ' +
    'get set deploy doctor help self-update cache cat-file cat-index find-hash catalog ' +
    'approve-builds ignored-builds recursive multi m dedupe docs home login logout whoami ' +
    'owner team view info search sbom version stop restart node x ci clean completion pkg ' +
    'dist-tag access adduser bugs deprecate edit ping prefix profile repo s set-script show ' +
    'star stars token unpublish unstar v xmas stats with runtime'
  ).split(' '),
);

/** yarn (classic and berry) commands that are not scripts. */
const YARN_BUILTINS = new Set(
  (
    'add install remove upgrade up upgrade-interactive workspace workspaces dlx init info why ' +
    'exec set config cache global link unlink pack publish version create bin audit ' +
    'constraints explain node npm patch patch-commit plugin rebuild search stage unplug ' +
    'outdated login logout list licenses owner tag team import generate-lock-entry check ' +
    'autoclean policies help stop restart dedupe access versions'
  ).split(' '),
);

/**
 * Binaries that `pnpm x`, `yarn x` and `bun run x` run when no script `x` exists. Binaries of
 * the repo's own dependencies and workspace packages are found too; this list covers the
 * common ones when `node_modules` is not installed.
 */
const KNOWN_BINARIES = new Set(
  (
    'node tsc tsx ts-node vitest jest mocha ava c8 nyc eslint prettier oxlint biome dprint ' +
    'tsdown tsup vite next nuxt astro remix svelte-kit playwright cypress changeset turbo nx ' +
    'lerna rollup webpack esbuild swc babel nodemon concurrently rimraf husky lint-staged ' +
    'commitlint knip depcheck typedoc storybook prisma drizzle-kit wrangler vercel netlify ' +
    'electron expo ng syncpack publint attw size-limit semantic-release release-it np serve ' +
    'http-server markdownlint cspell stylelint madge jiti unbuild vue-tsc docusaurus'
  ).split(' '),
);

const SHELL_INFO = new Set([
  '',
  'sh',
  'bash',
  'shell',
  'zsh',
  'fish',
  'console',
  'terminal',
  'sh-session',
  'shellsession',
]);

const SCRIPT_NAME = /^[\w:-]+$/;

export interface ScriptRef {
  /** The command as written up to the script name, for example `pnpm lint`. */
  ref: string;
  /** The script it needs. */
  name: string;
  /** Whether a binary of that name would run instead (`pnpm x`, `yarn x`, `bun run x`). */
  binaryFallback: boolean;
}

/**
 * Script references in one line of shell. `cd` earlier on the line (or, through `state`, in the
 * same fence) changes the directory, so later commands are skipped.
 */
export function scriptRefs(line: string, state: { cd: boolean } = { cd: false }): ScriptRef[] {
  const out: ScriptRef[] = [];
  for (const segment of shellCommands(line)) {
    const s = segment
      .trim()
      .replace(/^[$>]\s+/, '')
      .replace(/^(?:\w+=\S*\s+)+/, '');
    if (/^(cd|pushd)(\s|$)/.test(s)) state.cd = true;
    if (state.cd) continue;
    const ref = parseCommand(s.split(/\s+/));
    if (ref) out.push(ref);
  }
  return out;
}

/**
 * The commands of one shell line: split at `&&`, `||`, `;` and `|` outside quotes and escapes,
 * up to an unquoted `#` comment (at the start or after whitespace). A line with an unclosed quote
 * is ambiguous: none of it is read.
 */
function shellCommands(line: string): string[] {
  const out: string[] = [];
  let start = 0;
  let quote: string | null = null;
  let i = 0;
  for (; i < line.length; i++) {
    const c = line[i]!;
    if (quote !== null) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"') i++;
      continue;
    }
    if (c === '\\') i++;
    else if (c === '"' || c === "'") quote = c;
    else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]!))) break;
    else if (c === ';' || c === '|' || (c === '&' && line[i + 1] === '&')) {
      out.push(line.slice(start, i));
      if ((c === '|' || c === '&') && line[i + 1] === c) i++;
      start = i + 1;
    }
  }
  if (quote !== null) return [];
  out.push(line.slice(start, i));
  return out;
}

function parseCommand(tokens: string[]): ScriptRef | null {
  const [pm, t1, t2] = tokens;
  if (t1 === undefined || t1.startsWith('-')) return null;
  let name: string | undefined;
  let length = 2;
  let binaryFallback = pm !== 'npm';
  if (pm === 'npm') {
    if (t1 === 'run' || t1 === 'run-script') [name, length] = [t2, 3];
    else if (t1 === 'test' || t1 === 't' || t1 === 'tst') name = 'test';
    else if (t1 === 'start') name = 'start';
  } else if (pm === 'pnpm' || pm === 'yarn') {
    // `pnpm run x` needs a script (no binary fallback); `yarn run x` also runs a binary `x`.
    if (t1 === 'run') [name, length, binaryFallback] = [t2, 3, pm === 'yarn'];
    // `t` and `tst` are aliases of `test` in pnpm only; to yarn they are names like any other.
    else if (t1 === 'test' || (pm === 'pnpm' && (t1 === 't' || t1 === 'tst'))) {
      [name, binaryFallback] = ['test', false];
    } else if (t1 === 'start') [name, binaryFallback] = ['start', false];
    else if (!(pm === 'pnpm' ? PNPM_BUILTINS : YARN_BUILTINS).has(t1)) name = t1;
  } else if (pm === 'bun') {
    if (t1 === 'run') [name, length] = [t2, 3];
  }
  if (name === undefined || name.startsWith('-') || !SCRIPT_NAME.test(name)) return null;
  return { ref: tokens.slice(0, length).join(' '), name, binaryFallback };
}

interface PackageJson {
  scripts: Record<string, unknown>;
  names: string[];
  /** It declares at least one dependency (whose binaries are unknown until installed). */
  hasDeps: boolean;
}

export const missingScript: Check = (ctx: CheckContext) => {
  const repo = repoOf(ctx);
  const packages = new Map<string, PackageJson | null>();
  /** A parsed `package.json`, or null when it cannot be read as JSON. */
  const pkg = (path: string): PackageJson | null => {
    if (packages.has(path)) return packages.get(path)!;
    let parsed: PackageJson | null = null;
    try {
      const json = JSON.parse(ctx.read(path)) as Record<string, unknown>;
      const record = (v: unknown) =>
        v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
      const names: string[] = [];
      let hasDeps = false;
      const add = (n: string) => names.push(n, n.split('/').pop()!);
      if (typeof json.name === 'string') add(json.name);
      if (typeof json.bin === 'object') names.push(...Object.keys(record(json.bin)));
      for (const key of ['dependencies', 'devDependencies', 'optionalDependencies']) {
        for (const dep of Object.keys(record(json[key]))) {
          add(dep);
          hasDeps = true;
        }
      }
      parsed = { scripts: record(json.scripts), names, hasDeps };
    } catch {
      parsed = null;
    }
    packages.set(path, parsed);
    return parsed;
  };
  const hasScript = (p: PackageJson, name: string) => Object.hasOwn(p.scripts, name);

  /**
   * The nearest `package.json` above `file`, above its real path (a file reached through a
   * symlinked folder, spec §3), and the root one, deduplicated.
   */
  const checkedFor = (file: string): string[] => {
    const out: string[] = [];
    for (const from of new Set([file, repo.real(file)])) {
      for (let dir = posix.dirname(from); ; dir = posix.dirname(dir)) {
        const path = dir === '.' ? 'package.json' : `${dir}/package.json`;
        if (existsSync(join(ctx.root, path))) {
          if (!out.includes(path)) out.push(path);
          break;
        }
        if (dir === '.') break;
      }
    }
    if (!out.includes('package.json') && existsSync(join(ctx.root, 'package.json'))) {
      out.push('package.json');
    }
    return out;
  };

  /** Why `ref` from `file` is stale, or null when it may run. */
  const why = (file: string, ref: ScriptRef): string | null => {
    const checked = checkedFor(file);
    const parsed = checked.map(pkg);
    if (checked.length === 0 || parsed.some((p) => p === null)) return null; // unknown
    if (parsed.some((p) => hasScript(p!, ref.name))) return null;
    const dirs = checked.map((p) => posix.dirname(p));
    const at = (dir: string, name: string) =>
      existsSync(join(ctx.root, dir === '.' ? name : `${dir}/${name}`));
    // npm's implicit `node server.js` (pnpm and yarn do the same).
    if (ref.name === 'start' && dirs.some((d) => at(d, 'server.js'))) return null;
    // A script of another workspace package: which one was meant is ambiguous.
    const others = repo.packageJsons().filter((p) => !checked.includes(p));
    if (
      others.some((p) => {
        const o = pkg(p);
        return o !== null && hasScript(o, ref.name);
      })
    ) {
      return null;
    }
    if (ref.binaryFallback) {
      if (KNOWN_BINARIES.has(ref.name)) return null;
      if (dirs.some((d) => at(d, `node_modules/.bin/${ref.name}`))) return null;
      const all = [...checked, ...others].map(pkg);
      if (all.some((p) => p !== null && p.names.includes(ref.name))) return null;
      // Not installed: a dependency's binary can be named unlike its package
      // (`@graphql-codegen/cli` installs `graphql-codegen`), so any name could be one.
      if (!dirs.some((d) => at(d, 'node_modules')) && all.some((p) => p?.hasDeps)) return null;
    }
    const where = checked.join(' or ');
    return `${ref.ref}: "${ref.name}" is not a script in ${where}.`;
  };

  const findings: Finding[] = [];
  for (const file of ctx.files) {
    if (!isReadableMarkdown(ctx, file.path)) continue;
    const text = ctx.read(file.path);
    const refs: { line: number; ref: ScriptRef }[] = [];
    for (const span of codeSpans(text)) {
      for (const ref of scriptRefs(span.text)) refs.push({ line: span.line, ref });
    }
    let fence = -1;
    let state = { cd: false };
    for (const l of fencedLines(text)) {
      if (l.fence !== fence) [fence, state] = [l.fence, { cd: false }];
      if (!SHELL_INFO.has(l.info)) continue;
      for (const ref of scriptRefs(l.text, state)) refs.push({ line: l.line, ref });
    }
    const seen = new Set<string>();
    for (const { line, ref } of refs) {
      const key = `${line}\0${ref.ref}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const message = why(file.path, ref);
      if (message !== null) findings.push(finding(ctx, file, line, ref.ref, message));
    }
  }
  return findings;
};

function finding(
  ctx: CheckContext,
  file: AgentFile,
  line: number,
  ref: string,
  message: string,
): Finding {
  return {
    rule: MISSING_SCRIPT,
    severity: 'warn',
    file: file.path,
    line,
    message,
    ref,
    deadTokens: lineDeadTokens(ctx, file, line),
    deadLines: [[line, line]],
  };
}
