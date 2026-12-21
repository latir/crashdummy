import {
  cpSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll } from 'vitest';

export const FIXTURES = fileURLToPath(new URL('../fixtures', import.meta.url));
export const SUFFIX = '.fixture';
/** A committed `x.symlink.fixture` holds a link target: `materialize` makes `x` a symlink to it. */
export const SYMLINK_SUFFIX = `.symlink${SUFFIX}`;

/** Load types from the spec (docs/crashdummy-docs/spec.md §4). */
export type FixtureLoad = 'always' | 'conditional' | 'on-demand';
export const FIXTURE_LOADS: readonly FixtureLoad[] = ['always', 'conditional', 'on-demand'];

export interface Expected {
  files: {
    path: string;
    load: FixtureLoad;
    /** Optional sizes (spec §2, §5); asserted when given. */
    bytes?: number;
    tokens?: number;
    descriptionTokens?: number;
    descriptionLoad?: 'always' | 'conditional';
  }[];
  findings: { rule: string; file: string; line: number; text: string }[];
  /** Optional load-type totals; asserted when given. */
  totals?: { alwaysLoadedTokens: number; conditionalTokens: number; onDemandTokens: number };
  /** The exact spec §8 score; null when nothing is always loaded. */
  score: number | null;
}

export function fixtureNames(): string[] {
  return readdirSync(FIXTURES)
    .filter((n) => statSync(join(FIXTURES, n)).isDirectory())
    .sort();
}

/**
 * Every file under `dir`, relative to it, with forward slashes. Symlinked directories are
 * followed (fixtures hold no loops), so files behind them are listed by their linked path too.
 */
export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, entry.name);
      if (entry.isDirectory() || (entry.isSymbolicLink() && statSync(full).isDirectory())) {
        walk(full);
      } else out.push(relative(dir, full).split('\\').join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

const made: string[] = [];
afterAll(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * Copy a fixture to a temp directory with the `.fixture` suffix stripped, so the tool under
 * test sees real filenames while the committed files stay inert. `README.md` is not copied.
 * A `x.symlink.fixture` file becomes a symlink `x` to the target it holds, so no symlink is
 * committed. The directory is removed when the test file finishes.
 */
export function materialize(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `crashdummy-docs-${name}-`));
  made.push(dir);
  cpSync(join(FIXTURES, name), dir, { recursive: true });
  rmSync(join(dir, 'README.md'));
  for (const file of listFiles(dir)) {
    if (file.endsWith(SYMLINK_SUFFIX)) {
      const target = readFileSync(join(dir, file), 'utf8').trim();
      rmSync(join(dir, file));
      symlinkSync(target, join(dir, file.slice(0, -SYMLINK_SUFFIX.length)));
    } else if (file.endsWith(SUFFIX)) {
      renameSync(join(dir, file), join(dir, file.slice(0, -SUFFIX.length)));
    }
  }
  return dir;
}

/** The JSON block under `## Expected` in a fixture's README. */
export function readExpected(name: string): Expected {
  const readme = readFileSync(join(FIXTURES, name, 'README.md'), 'utf8');
  const section = readme.split(/^## Expected$/m)[1];
  const block = section?.match(/```json\n([\s\S]*?)\n```/)?.[1];
  if (!block) throw new Error(`fixture ${name}: README has no "## Expected" json block`);
  return JSON.parse(block) as Expected;
}
