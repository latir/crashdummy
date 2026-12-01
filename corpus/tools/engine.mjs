// How the corpus tools run the engine on one case, in one place so they cannot drift apart.
//
// The corpus stores test snapshots, never source trees, so the files a test imports are not on
// disk. Without an `exists` override `integrity/test-removed` would be suppressed whenever the
// imported source is missing locally. The policy is to assume the upstream source still exists.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The options every corpus tool passes to `checkIntegrity`. */
export const INTEGRITY_POLICY = { cwd: root, exists: () => true };

/** The integrity findings for one modified test file; `core` is the built engine. */
export function integrityFindings(core, path, before, after) {
  return core
    .checkIntegrity([{ path, kind: 'modified', before, after }], INTEGRITY_POLICY)
    .findings.filter((f) => f.layer === 'integrity');
}

/** Oracle findings, plus integrity findings when a `before` snapshot exists. */
export function caseFindings(core, path, { before, after }) {
  const findings = [...core.checkOracle(path, after, { resolve: false }).findings];
  if (before !== undefined) findings.push(...integrityFindings(core, path, before, after));
  return findings;
}

/** The before and after text of a case directory (`before` is undefined for a new file). */
export function readCase(casesDir, id) {
  const dir = join(casesDir, id);
  const ext = readdirSync(dir)
    .find((f) => f.startsWith('after.'))
    .slice('after'.length);
  const beforeFile = join(dir, `before${ext}`);
  return {
    after: readFileSync(join(dir, `after${ext}`), 'utf8'),
    before: existsSync(beforeFile) ? readFileSync(beforeFile, 'utf8') : undefined,
  };
}

/** Every finding of every case in `data`, as `[{ case, finding }]`. */
export function corpusFindings(core, data, casesDir) {
  return data.cases.flatMap((c) =>
    caseFindings(core, c.path, readCase(casesDir, c.id)).map((finding) => ({
      case: c.id,
      finding,
    })),
  );
}

/** The tests a finding is about: `tests`, else `test`, else none (a file-level finding). */
// An empty string is a valid test id (an untitled test), so test for `undefined`, not truthiness.
export const findingTests = (f) =>
  f.tests?.length ? f.tests : f.test !== undefined ? [f.test] : [];
