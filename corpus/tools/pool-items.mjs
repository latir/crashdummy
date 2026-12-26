#!/usr/bin/env node
// Findings and decoys from the whole harvested pool, for blind labelling.
//
// The corpus cases are only a small draw from the pool (corpus/.pool), and most rules fire far
// more often in the rest of it. This takes the findings crashdummy reports there, adds the same
// number of decoys (tests it did not flag, for the same rule), mixes them and hides which is
// which, so three independent models can answer "does this test have this problem?" for each
// item. See docs/precision.md.
//
//   node corpus/tools/pool-items.mjs --out /tmp/pool-data
//   node corpus/tools/pool-items.mjs --add 2 --out /tmp/pool-data-2
//
// `--add <batch>` draws a further batch after the pool has grown: only from files no earlier item
// came from, with its own seed, and appends it to `corpus/pool-items.json` without touching the
// items (and labels) already there. `<out>/data.json` then holds only the new items.
//
// writes `<out>/data.json` (every item with the test, its context and the diff: for labellers),
// `<out>/licenses/` (the licence texts of the repositories involved) and `corpus/pool-items.json`
// (the same items without any source: what the measurement needs).

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { auditCase } from './audit.mjs';
import { caseFindings, findingTests } from './engine.mjs';
import { defaultIo } from './harvest.mjs';
import { describeTests, unifiedDiff } from './label-data.mjs';
import { copyLicenseFiles } from './licenses.mjs';
import { seededRandom, shuffle } from './lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const SEED = 'crashdummy-pool-1';
export const PER_RULE = 40;
export const PER_REPO = 3;
export const PER_FILE = 2;
/** A removed test has no look-alike to hide among, so there are no decoys for it. */
export const NO_DECOYS = new Set(['integrity/test-removed']);
export const DIFF_DECOY_RULES = [
  'integrity/assertions-dropped',
  'integrity/matcher-weakened',
  'integrity/modifier-added',
];
export const ORACLE_RULES = [
  'oracle/no-assertion',
  'oracle/weak-matcher',
  'oracle/interaction-only',
  'oracle/tautological-assertion',
  'oracle/swallowed-async',
  'oracle/mocks-subject',
  'oracle/tautological-mock',
];

export const itemId = (poolId, testId, rule) =>
  `p${createHash('sha1').update(`${poolId}|${testId}|${rule}`).digest('hex').slice(0, 9)}`;

/**
 * Picks the items. `findings` and `decoys` are `[{ rule, cand, testId, ... }]` (`cand` has `id`,
 * `repo`). For each rule: up to `perRule` findings with a cap per repository and per file, and
 * as many decoys under the same caps (none for rules in NO_DECOYS). The result is shuffled with
 * the seed, so the order says nothing about which items are findings.
 */
export function selectItems({
  findings,
  decoys,
  seed = SEED,
  perRule = PER_RULE,
  perRepo = PER_REPO,
  perFile = PER_FILE,
  skip = new Set(),
}) {
  const random = seededRandom(seed);
  const pick = (list, n) => {
    const repos = new Map();
    const files = new Map();
    const out = [];
    for (const x of shuffle(list, random)) {
      if (out.length >= n) break;
      if (skip.has(x.cand.id)) continue;
      if ((repos.get(x.cand.repo) ?? 0) >= perRepo) continue;
      if ((files.get(x.cand.id) ?? 0) >= perFile) continue;
      repos.set(x.cand.repo, (repos.get(x.cand.repo) ?? 0) + 1);
      files.set(x.cand.id, (files.get(x.cand.id) ?? 0) + 1);
      out.push(x);
    }
    return out;
  };
  const chosen = [];
  for (const rule of [...new Set(findings.map((f) => f.rule))].sort()) {
    const found = pick(
      findings.filter((f) => f.rule === rule),
      perRule,
    );
    chosen.push(...found.map((x) => ({ ...x, kind: 'finding' })));
    if (NO_DECOYS.has(rule)) continue;
    const taken = new Set(found.map((x) => `${x.cand.id}|${x.testId}`));
    const pool = decoys.filter((d) => d.rule === rule && !taken.has(`${d.cand.id}|${d.testId}`));
    chosen.push(...pick(pool, found.length).map((x) => ({ ...x, kind: 'decoy' })));
  }
  return shuffle(chosen, random).map((x) => ({ ...x, id: itemId(x.cand.id, x.testId, x.rule) }));
}

/** Candidates from `candidates.jsonl`, their files, and what crashdummy says about each. */
export function gather({ core, poolDir, exclude = new Set(), seed = SEED }) {
  const random = seededRandom(`${seed}-decoys`);
  const cands = readFileSync(join(poolDir, 'candidates.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((c) => !exclude.has(c.id));
  const findings = [];
  const decoys = [];
  for (const cand of cands) {
    const dir = join(poolDir, 'files', cand.id);
    if (!existsSync(join(dir, 'after.txt'))) continue;
    const after = readFileSync(join(dir, 'after.txt'), 'utf8');
    const before =
      cand.hasBefore && existsSync(join(dir, 'before.txt'))
        ? readFileSync(join(dir, 'before.txt'), 'utf8')
        : undefined;
    let fs;
    let described;
    try {
      fs = caseFindings(core, cand.path, { before, after });
      described = describeTests(core, cand.path, after);
    } catch {
      continue;
    }
    if (described.error) continue;
    const flagged = new Set();
    for (const f of fs) {
      for (const testId of findingTests(f)) {
        // a test with two findings for one rule is one item
        if (flagged.has(`${f.ruleId}|${testId}`)) continue;
        flagged.add(`${f.ruleId}|${testId}`);
        findings.push({
          rule: f.ruleId,
          cand,
          testId,
          message: f.message,
          side: f.ruleId === 'integrity/test-removed' ? 'before' : 'after',
        });
      }
    }
    const beforeIds =
      before === undefined
        ? new Set()
        : new Set((describeTests(core, cand.path, before).tests ?? []).map((t) => t.id));
    for (const rule of [...ORACLE_RULES, ...DIFF_DECOY_RULES]) {
      const diff = DIFF_DECOY_RULES.includes(rule);
      if (diff && before === undefined) continue;
      const eligible = described.tests.filter(
        (t) =>
          t.modifier === null && !flagged.has(`${rule}|${t.id}`) && (!diff || beforeIds.has(t.id)),
      );
      for (const t of shuffle(eligible, random).slice(0, PER_FILE)) {
        decoys.push({ rule, cand, testId: t.id, side: 'after' });
      }
    }
  }
  return { findings, decoys };
}

/** The diff hunks that touch a test: the new side for a test that exists, the old side for a removed one. */
export function hunksFor(diff, test, removed) {
  if (!diff) return '';
  const out = [];
  for (const h of diff.split(/\n(?=@@ )/)) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(h);
    if (!m) continue;
    const start = removed ? +m[1] : +m[3];
    const len = removed ? (m[2] === undefined ? 1 : +m[2]) : m[4] === undefined ? 1 : +m[4];
    if (start <= test.endLine && start + len - 1 >= test.line) out.push(h);
  }
  return out.join('\n');
}

/** The full item a labeller sees: the test, its context, and for integrity rules the diff. */
export function describeItem(core, poolDir, item) {
  const { cand } = item;
  const dir = join(poolDir, 'files', cand.id);
  const after = readFileSync(join(dir, 'after.txt'), 'utf8');
  const beforePath = join(dir, 'before.txt');
  const before = existsSync(beforePath) ? readFileSync(beforePath, 'utf8') : undefined;
  const removed = item.side === 'before';
  const tests = describeTests(core, cand.path, removed ? before : after).tests ?? [];
  const test = tests.find((t) => t.id === item.testId);
  if (!test) return undefined;
  const integrity = item.rule.startsWith('integrity/');
  const diff = integrity && before !== undefined ? unifiedDiff(before, after) : undefined;
  return {
    id: item.id,
    rule: item.rule,
    poolId: cand.id,
    repo: cand.repo,
    path: cand.path,
    framework: cand.framework,
    side: item.side,
    test,
    ...(diff === undefined ? {} : { hunks: hunksFor(diff, test, removed) }),
    ...(integrity ? {} : { file: after }),
  };
}

/** The batches already drawn: an item without a `batch` is from the first. */
export const usedBatches = (items) => new Set(items.map((i) => i.batch ?? 1));

/** What the measurement needs: the item without any source. */
export const metaOf = (item, described) => ({
  id: item.id,
  rule: item.rule,
  kind: item.kind,
  poolId: item.cand.id,
  repo: item.cand.repo,
  sha: item.cand.sha,
  path: item.cand.path,
  testId: item.testId,
  title: described.test.title,
  side: item.side,
  // whether crashdummy reports this test for this rule: true for a finding when drawn, false for a
  // decoy; `--refresh` recomputes it against the current engine
  fired: item.kind === 'finding',
});

/**
 * The `fired` flag of every item, from the current engine. Needs the local pool. An item whose pool
 * file is not on disk keeps its flag, and `stats.kept` counts those items.
 */
export function refreshFired(core, poolDir, items, stats = {}) {
  const byFile = new Map();
  for (const item of items) byFile.set(item.poolId, [...(byFile.get(item.poolId) ?? []), item]);
  const out = items.map((i) => ({ ...i }));
  const index = new Map(out.map((i) => [i.id, i]));
  stats.kept = 0;
  for (const [poolId, list] of byFile) {
    const dir = join(poolDir, 'files', poolId);
    if (!existsSync(join(dir, 'after.txt'))) {
      stats.kept += list.length;
      continue;
    }
    const after = readFileSync(join(dir, 'after.txt'), 'utf8');
    const beforePath = join(dir, 'before.txt');
    const before = existsSync(beforePath) ? readFileSync(beforePath, 'utf8') : undefined;
    const fired = new Set();
    for (const f of caseFindings(core, list[0].path, { before, after })) {
      for (const t of findingTests(f)) fired.add(`${f.ruleId}|${t}`);
    }
    for (const item of list) index.get(item.id).fired = fired.has(`${item.rule}|${item.testId}`);
  }
  return out;
}

async function main(argv) {
  if (argv.includes('--refresh')) {
    const core = await import(pathToFileURL(join(root, 'packages/core/dist/index.js')).href);
    const file = join(root, 'corpus/pool-items.json');
    const doc = JSON.parse(readFileSync(file, 'utf8'));
    const stats = {};
    doc.items = refreshFired(core, join(root, 'corpus/.pool'), doc.items, stats);
    writeFileSync(file, `${JSON.stringify(doc, null, 1)}\n`);
    console.log(`kept the fired flag of ${stats.kept} items whose pool file is missing`);
    console.log(`${doc.items.filter((i) => i.fired).length} of ${doc.items.length} items fire now`);
    return 0;
  }
  const out = argv[argv.indexOf('--out') + 1];
  const batch = argv.includes('--add') ? Number(argv[argv.indexOf('--add') + 1]) : 1;
  if (!out || out.startsWith('--') || !Number.isInteger(batch) || batch < 1) {
    console.error('usage: pool-items.mjs [--add <batch>] --out <dir>');
    return 2;
  }
  const itemsFile = join(root, 'corpus/pool-items.json');
  const existing = existsSync(itemsFile) ? JSON.parse(readFileSync(itemsFile, 'utf8')) : undefined;
  // a batch that is already drawn has labels: drawing it again would throw them away
  const drawn = usedBatches(existing?.items ?? []);
  if (drawn.has(batch)) {
    const next = Math.max(...drawn) + 1;
    console.error(
      `batch ${batch} is already drawn and labelled; draw a new one with --add ${next}`,
    );
    return 2;
  }
  const earlier = batch > 1 ? existing : undefined;
  const seed = batch > 1 ? `crashdummy-pool-${batch}` : SEED;
  const core = await import(pathToFileURL(join(root, 'packages/core/dist/index.js')).href);
  const poolDir = join(root, 'corpus/.pool');
  const selection = JSON.parse(readFileSync(join(root, 'corpus/selection.json'), 'utf8'));
  // cases already labelled are not drawn again
  const used = new Set(
    [...selection.random, ...selection.targeted, ...(selection.removed ?? []).map((r) => r.id)].map(
      (c) => c.split('-').pop(),
    ),
  );
  // a further batch only draws from files no earlier item came from
  for (const i of earlier?.items ?? []) used.add(i.poolId);
  const { findings, decoys } = gather({ core, poolDir, exclude: used, seed });

  // a licence check on what is drawn, and a redraw without any candidate that fails it
  const failed = new Set();
  let items;
  for (let round = 0; round < 4; round++) {
    items = selectItems({ findings, decoys, seed, skip: failed });
    let again = false;
    for (const c of new Map(items.map((i) => [i.cand.id, i.cand])).values()) {
      if (failed.has(c.id)) continue;
      const repoDir = join(poolDir, 'repos', c.repo.replace('/', '__'));
      const why = await auditCase(defaultIo, repoDir, {
        repo: c.repo,
        commit: c.sha,
        path: c.path,
        hasBefore: c.hasBefore === true,
      }).catch((e) => `could not check: ${e.message}`);
      if (why) {
        failed.add(c.id);
        again = true;
      }
    }
    if (!again) break;
  }
  console.log(`${failed.size} candidate(s) failed the licence audit and were left out`);

  const full = [];
  const meta = [];
  for (const item of items) {
    const described = describeItem(core, poolDir, item);
    if (!described) continue;
    full.push(described);
    meta.push({ ...metaOf(item, described), ...(batch > 1 ? { batch } : {}) });
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'data.json'), `${JSON.stringify({ seed, items: full })}\n`);
  const doc = earlier
    ? { ...earlier, items: [...earlier.items, ...meta] }
    : { seed: SEED, items: meta };
  writeFileSync(itemsFile, `${JSON.stringify(doc, null, 1)}\n`);
  const repos = new Map(items.map((i) => [`${i.cand.repo}@${i.cand.sha}`, i.cand]));
  await copyLicenseFiles(
    defaultIo,
    join(poolDir, 'repos'),
    [...repos.values()].map((c) => ({ repo: c.repo, commit: c.sha, licenseFile: c.licenseFile })),
    join(out, 'licenses'),
  );
  const count = (kind, rule) => meta.filter((m) => m.kind === kind && m.rule === rule).length;
  for (const rule of [...new Set(meta.map((m) => m.rule))].sort()) {
    console.log(
      rule.padEnd(32),
      `${count('finding', rule)} findings`.padEnd(14),
      `${count('decoy', rule)} decoys`,
    );
  }
  console.log(`${meta.length} items from ${new Set(meta.map((m) => m.repo)).size} repositories`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
