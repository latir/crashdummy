/** Shared data model. See docs/technical-plan.md, "Data model". */

export interface LineRange {
  /** 1-based, inclusive. */
  start: number;
  end: number;
}

/** What changed: produced by any ChangeSource. The engine only ever sees this. */
export interface ChangedFile {
  /** Repo-relative, posix separators. */
  path: string;
  kind: 'added' | 'modified' | 'deleted' | 'renamed';
  /** For renames. */
  previousPath?: string;
  /** New source text. Absent when deleted. */
  after?: string;
  /** Old text, or a stored summary in snapshot mode. */
  before?: string | TestSummary;
  /** Lines in `after` that were added or changed, when the source knows them. */
  changedLines?: LineRange[];
}

export interface CollectOptions {
  cwd: string;
  /** git: base ref. Default is the merge-base with `origin/HEAD`. */
  base?: string;
  /** files: explicit file list, relative to `cwd` or absolute. */
  files?: readonly string[];
  /** Replaces the default test file globs. */
  testGlobs?: readonly string[];
  /** `tests` (default) returns only test files. `all` also returns source files. */
  scope?: 'tests' | 'all';
}

export interface ChangeSource {
  name: 'git' | 'snapshot' | 'hook' | 'files' | 'dirs';
  /** Whether this source applies. Some sources look at the options (`--files`), others at `cwd`. */
  detect(cwd: string, opts?: Partial<CollectOptions>): Promise<boolean>;
  collect(opts: CollectOptions): Promise<ChangedFile[]>;
}

/** Compact, storable shape of one test file (the integrity layer diffs these). */
export interface TestSummary {
  hash: string;
  framework: 'vitest' | 'jest' | 'playwright' | 'node-test' | 'unknown';
  imports: string[];
  tests: TestCase[];
}

export interface TestCase {
  id: string;
  /** The test's own name, without the `describe` names around it. */
  title?: string;
  loc: { line: number; col: number };
  /** The modifier that applies to this test: its own, else the nearest one on a `describe`. */
  modifier?: 'skip' | 'only' | 'todo' | 'fixme' | 'fails';
  /**
   * Every modifier that applies, outermost first: those on the surrounding `describe`s and the
   * test's own. `modifier` keeps only the one that wins, so a `describe.only` over a test that is
   * already skipped would otherwise leave no trace. `loc` is where each was written.
   */
  modifiers?: {
    modifier: 'skip' | 'only' | 'todo' | 'fixme' | 'fails';
    loc: { line: number; col: number };
    /** For a modifier on a `describe`: that suite's name path. Missing for the test's own. */
    suite?: string;
  }[];
  timeoutMs?: number;
  matchers: MatcherUse[];
  /**
   * The names of the functions the test body calls (`render`, `click`, `emit`), without the test
   * framework's own. Lets a test that was renamed and rewritten be recognised by what it does.
   * Absent when the body is not written inline.
   */
  calls?: string[];
  bodyHash: string;
  /**
   * Fingerprints of the names and literal values the body is written with. Lets a test that was
   * renamed and extended be recognised by what is left of it. Absent when the body is not written
   * inline.
   */
  words?: string[];
  /**
   * Fingerprints of the body's statements with the values they expect left out. Lets a rewritten
   * test be told from one that is given a different input. Absent when the body is not written
   * inline.
   */
  steps?: string[];
}

export interface MatcherUse {
  name: string;
  strength: 1 | 2 | 3 | 4;
  negated: boolean;
  subjectIsMock: boolean;
  /**
   * What is being checked (`result.status`, `list.length`), as a fingerprint of the whole
   * expression that ignores formatting. Two assertions are only compared, and a dropped one only
   * counts as moved, when this matches. Missing for a matcher with no subject (supertest's
   * `.expect(200)`, `expect.poll`), and in summaries from before it was stored.
   */
  subjectKey?: string;
  /**
   * The matcher's arguments, as a fingerprint: `toHaveProperty('id')` and `toHaveProperty('name')`
   * are different checks.
   */
  argsKey?: string;
  /**
   * Where the matcher sits in the lattice once its argument is known (`toHaveText('x')` and
   * `toHaveText(/x/)` differ), so changes can be compared without resolving it again. Missing for
   * matchers the lattice does not know.
   */
  chain?: string;
  rank?: number;
  /**
   * Found in a helper the test calls, not in the test itself. Its subject is written in terms of
   * the helper's parameters, so two calls with different arguments look like the same check.
   */
  viaHelper?: true;
  /**
   * Which step of the test the check is in: a call or an assignment outside a check starts the
   * next one. Two identical checks in different steps check different moments. Missing for step 0.
   */
  step?: number;
}

/** Output of every rule. */
export interface Finding {
  /** For example `integrity/test-removed`. */
  ruleId: string;
  layer: 'integrity' | 'oracle' | 'flaky' | 'structure' | 'info' | 'coverage' | 'mutation';
  /** True fails the check regardless of score. */
  gate: boolean;
  evidence: 'strong' | 'moderate' | 'weak';
  severity: 'info' | 'warn' | 'error';
  /** Repo-relative path. */
  file: string;
  /**
   * 1-based. For findings about code that was removed (`integrity/test-removed`) this is the
   * position in the OLD version of the file, which is `previousPath` when the file was renamed.
   */
  loc?: { line: number; col: number };
  /** The test it is about, as `TestCase.id`, when it is about one test. Scores are per test. */
  test?: string;
  /**
   * The tests it is about, when one finding covers several (`modifier-added` groups the tests that
   * were turned off together). `test` is set instead when there is just one.
   */
  tests?: string[];
  /** One line, agent-readable. */
  message: string;
  /** How to fix it. */
  hint?: string;
  /** Points removed from the file score. Gates are outside the score, so 0. */
  penalty: number;
}

export type Verdict = 'pass' | 'warn' | 'fail';

/** What a file got from the checks that ran. */
export interface FileScore {
  file: string;
  /**
   * `scored`: the file was analysed. `unparseable`: it has a syntax error, so nothing could be
   * checked and it has no score (never 0, never 100). `deleted`: the file is gone; only findings
   * about its removal are shown.
   */
  status: 'scored' | 'unparseable' | 'deleted';
  /** Integer 0-100. Missing unless `status` is `scored`. */
  score?: number;
  /** From the baseline, when there is one. */
  previous?: number;
  /** For an unparseable file: where the first syntax error is. */
  error?: { line: number; col: number; message: string };
  findings: Finding[];
  subscores: {
    static: number | 'unknown';
    coverage: number | 'unknown';
    mutation: number | 'unknown';
  };
  confidence: 'verified' | 'unverified' | 'static-estimate';
  /** The findings that fail the check, also listed in `findings`. */
  gates: Finding[];
}

export interface UnknownMatcher {
  name: string;
  count: number;
  files: string[];
}

export interface Report {
  version: 1;
  tiersRun: (0 | 1 | 2)[];
  durationMs: number;
  files: FileScore[];
  suite?: { score: number; previous?: number };
  verdict: Verdict;
  /** Matchers the strength lattice does not know. They are scored as neutral. */
  unknownMatchers?: UnknownMatcher[];
}
