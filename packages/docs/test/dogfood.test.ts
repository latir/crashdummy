/**
 * Precision on real repos (spec §11 row 2). `test/dogfood/verdicts.json` holds a dogfood verdict
 * for every finding the tool reported on each repo at a pinned commit. This test re-runs the
 * report there and fails when a finding labelled false positive is still reported, or when a
 * finding has no verdict yet (label it before merging: precision is only known for labelled
 * findings).
 *
 * The checkouts come from `node packages/docs/test/dogfood/fetch.mjs`. Without them the test is
 * skipped locally; in CI (`CI` set) a missing checkout fails, so the set is never silently
 * unchecked.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { run } from '../src/main.js';
import type { DocsReport, Finding } from '../src/report.js';
import { dogfoodDir, slugOf } from './dogfood/paths.mjs';

interface Verdict {
  file: string;
  line?: number;
  rule: string;
  ref?: string;
  verdict: 'true-positive' | 'false-positive';
  reason: string;
}
interface Verdicts {
  version: 1;
  repos: { repo: string; commit: string; findings: Verdict[] }[];
}

const verdicts = JSON.parse(
  readFileSync(new URL('./dogfood/verdicts.json', import.meta.url), 'utf8'),
) as Verdicts;

/** One finding's identity across runs: where it is, which rule, what it names. */
const keyOf = (f: Pick<Finding, 'file' | 'line' | 'rule' | 'ref'>) =>
  [f.file, f.line ?? 0, f.rule, f.ref ?? ''].join('\0');

function headOf(dir: string): string | null {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

describe('labelled dogfood set', () => {
  test('every verdict names its repo, commit and finding, once', () => {
    expect(verdicts.version).toBe(1);
    for (const { repo, commit, findings } of verdicts.repos) {
      expect(repo).toMatch(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/);
      expect(commit).toMatch(/^[0-9a-f]{40}$/);
      const keys = findings.map(keyOf);
      expect(new Set(keys).size, `${repo}: duplicate verdicts`).toBe(keys.length);
      for (const v of findings) {
        expect(['true-positive', 'false-positive']).toContain(v.verdict);
        expect(v.reason.length, `${repo} ${v.file}:${v.line}`).toBeGreaterThan(0);
      }
    }
  });

  for (const { repo, commit, findings } of verdicts.repos) {
    const dir = `${dogfoodDir()}/${slugOf(repo)}`;
    const ready = existsSync(dir) && headOf(dir) === commit;
    test.skipIf(!ready && !process.env['CI'])(
      `${repo} at ${commit.slice(0, 12)}: no false positive, every finding labelled`,
      async () => {
        expect(ready, `no checkout at ${dir}: run packages/docs/test/dogfood/fetch.mjs`).toBe(true);
        let out = '';
        const code = await run([dir, '--format', 'json'], {
          cwd: dir,
          stdout: (t) => (out += t),
          stderr: () => {},
        });
        expect(code).toBe(0);
        const report = JSON.parse(out) as DocsReport;
        const labels = new Map(findings.map((v) => [keyOf(v), v]));
        const problems = report.findings.flatMap((f) => {
          const v = labels.get(keyOf(f));
          const where = `${f.rule} ${f.file}:${f.line ?? ''} ${f.ref ?? ''}`.trim();
          if (!v) return [`no verdict: ${where}`];
          return v.verdict === 'false-positive' ? [`false positive still reported: ${where}`] : [];
        });
        expect(problems).toEqual([]);
      },
      120_000,
    );
  }
});
