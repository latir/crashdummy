#!/usr/bin/env node
// Builds corpus/review-queue.json: the short list of things a person should look at, instead of
// labelling every test. See the hosted labelling page, "Review queue".
//
//   node corpus/tools/review-queue.mjs
//
// By default only what the three AI labellers did not settle, plus a small spot check:
//   file-level   a finding that names no test (one item per case and rule)
//   disagreement the models did not all give the same answer
//   flipped      the model majority changed between the two labelling rounds
//   calibration  the models all say no problem and crashdummy reports one (a few, to check the models)
// With --full, the longer list: what goes in, in this order (the first six are "required", the
// last two are audits):
//   integrity   every integrity finding: they are gates, so a false positive costs the most
//   file-level  every finding that names no test (one item per case and rule, `test` is null)
//   contested   an oracle finding the models did not all agree on
//   disputed    an oracle finding all three models say is not a problem (a few per rule)
//   missed      the engine reported nothing, but a model said there is a problem
//   flipped     the model majority changed between the two labelling rounds
//   audit-hit   a sample of oracle findings the models all agreed on (are they all right together?)
//   audit-clear a sample of "no problem" the models all agreed on, where the engine is also silent

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { corpusFindings, findingTests } from './engine.mjs';
import { loadData } from './labels.mjs';
import { seededRandom, shuffle } from './lib.mjs';
import { MODELS, loadLabels } from './measure.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const SEED = 'crashdummy-review-1';
export const AUDIT_HITS = 20;
export const AUDIT_CLEARS = 20;
export const DISPUTED_PER_RULE = 8;
export const ORDER = [
  'integrity',
  'file-level',
  'contested',
  'disputed',
  'missed',
  'flipped',
  'audit-hit',
  'audit-clear',
];
export const REQUIRED = ['integrity', 'file-level', 'contested', 'disputed', 'missed', 'flipped'];

/**
 * The short queue: only what the AI labellers did not settle among themselves, plus a small
 * spot check. Everything the three models agree on is taken as labelled.
 */
export const SHORT_ORDER = ['file-level', 'disagreement', 'flipped', 'calibration'];
export const CALIBRATION_INTEGRITY = 8;
export const CALIBRATION_ORACLE = 4;

const isIntegrity = (rule) => rule.startsWith('integrity/');
const keyOf = (c, t, r) => `${c}|${t}|${r}`;
/** Key of a file-level finding: the case and rule, no test. */
export const fileKey = (c, r) => `${c}|${r}|file-level`;
export const itemId = (key) => createHash('sha1').update(key).digest('hex').slice(0, 10);

/** The yes/no/unsure each model gave, in model order. */
const votes = (labels, c, t, r) => MODELS.map((m) => labels[m]?.get(c)?.get(t)?.get(r));
const yesCount = (v) => v.filter((x) => x === 'yes').length;
/** What the majority of the three said: 'yes' with 2 or more, otherwise 'no'. */
const majority = (v) => (yesCount(v) >= 2 ? 'yes' : 'no');

/**
 * The queue. `fired` maps `case|test|rule` to the engine's message; `labels` has `round1` and
 * `round2`, each { opus, sonnet, haiku } of case -> test -> rule -> label; `reasons` has the same
 * for the one-line reasons models gave (round 2). `fileLevel` is `[{ case, rule, message }]`: the
 * findings that name no test, queued once per case and rule with `test: null` and no model votes.
 */
export function buildQueue({
  data,
  fired,
  fileLevel = [],
  round1,
  round2,
  reasons = {},
  seed = SEED,
  mode = 'full',
}) {
  const short = mode === 'disagreements';
  const order = short ? SHORT_ORDER : ORDER;
  const required = short ? SHORT_ORDER : REQUIRED;
  const picked = new Map(); // key -> { why: Set, ... }
  const all = [];
  for (const c of data.cases) {
    for (const t of [...c.tests, ...c.removed]) {
      for (const r of t.rules) {
        const key = keyOf(c.id, t.id, r);
        const v2 = votes(round2, c.id, t.id, r);
        const v1 = votes(round1, c.id, t.id, r);
        all.push({ c, t, r, key, v1, v2, engine: fired.get(key) });
      }
    }
  }
  const add = (item, why) => {
    const entry = picked.get(item.key) ?? { item, why: [] };
    if (!entry.why.includes(why)) entry.why.push(why);
    picked.set(item.key, entry);
  };

  const disputed = new Map();
  if (short) {
    for (const item of all) {
      const { v1, v2 } = item;
      // a model saw a problem and another did not; "no" against "unsure" alone is not a dispute
      if (new Set(v2).size > 1 && v2.includes('yes')) add(item, 'disagreement');
      if (majority(v1) !== majority(v2)) add(item, 'flipped');
    }
    // spot check: the models agree there is no problem, and crashdummy says there is one
    const random = seededRandom(seed);
    const agreed = all.filter(
      (i) => i.engine !== undefined && i.v2.every((x) => x === 'no') && !picked.has(i.key),
    );
    const take = (list, n) => {
      for (const item of shuffle(list, random).slice(0, n)) add(item, 'calibration');
    };
    take(
      agreed.filter((i) => isIntegrity(i.r)),
      CALIBRATION_INTEGRITY,
    );
    take(
      agreed.filter((i) => !isIntegrity(i.r)),
      CALIBRATION_ORACLE,
    );
  }
  for (const item of short ? [] : all) {
    const { r, engine, v1, v2 } = item;
    const split = yesCount(v2) > 0 && yesCount(v2) < 3;
    const anyUnsure = v2.includes('unsure');
    if (engine !== undefined && isIntegrity(r)) add(item, 'integrity');
    else if (engine !== undefined && (split || anyUnsure)) add(item, 'contested');
    else if (engine !== undefined && yesCount(v2) === 0) {
      disputed.set(r, [...(disputed.get(r) ?? []), item]);
    }
    if (engine === undefined && yesCount(v2) > 0) add(item, 'missed');
    if (majority(v1) !== majority(v2)) add(item, 'flipped');
  }

  const random = seededRandom(seed);
  if (!short)
    for (const rule of [...disputed.keys()].sort()) {
      for (const item of shuffle(disputed.get(rule), random).slice(0, DISPUTED_PER_RULE)) {
        add(item, 'disputed');
      }
    }
  const taken = (item) => picked.has(item.key);
  const hits = (short ? [] : all).filter(
    (i) => i.engine !== undefined && !isIntegrity(i.r) && yesCount(i.v2) === 3 && !taken(i),
  );
  for (const item of shuffle(hits, random).slice(0, AUDIT_HITS)) add(item, 'audit-hit');
  const clears = (short ? [] : all).filter(
    (i) =>
      i.engine === undefined &&
      i.v2.every((x) => x === 'no') &&
      i.v1.every((x) => x === 'no') &&
      !taken(i),
  );
  for (const item of shuffle(clears, random).slice(0, AUDIT_CLEARS)) add(item, 'audit-clear');

  const rank = (why) => Math.min(...why.map((w) => order.indexOf(w)));
  const items = [...picked.values()]
    .sort(
      (a, b) =>
        rank(a.why) - rank(b.why) ||
        a.item.r.localeCompare(b.item.r) ||
        a.item.key.localeCompare(b.item.key),
    )
    .map(({ item, why }) => ({
      id: itemId(item.key),
      case: item.c.id,
      test: item.t.id,
      title: item.t.title,
      rule: item.r,
      why,
      required: why.some((w) => required.includes(w)),
      engine: item.engine ?? null,
      votes: Object.fromEntries(
        MODELS.map((m, i) => [m, { r2: item.v2[i] ?? null, r1: item.v1[i] ?? null }]),
      ),
      reasons: Object.fromEntries(
        MODELS.flatMap((m) => {
          const text = reasons[m]?.get(`${item.c.id}|${item.t.id}|${item.r}`);
          return text ? [[m, text]] : [];
        }),
      ),
    }));
  const fileItems = fileLevel.map((f) => ({
    id: itemId(fileKey(f.case, f.rule)),
    case: f.case,
    test: null,
    title: null,
    rule: f.rule,
    why: ['file-level'],
    required: true,
    engine: f.message,
    votes: {},
    reasons: {},
  }));
  // file-level items rank after the integrity ones and before everything else
  const at = items.findIndex((i) => order.indexOf(i.why[0]) > order.indexOf('file-level'));
  const sorted = fileItems.sort(
    (a, b) => a.rule.localeCompare(b.rule) || a.case.localeCompare(b.case),
  );
  items.splice(at === -1 ? items.length : at, 0, ...sorted);
  return items;
}

/** One-line reasons models wrote, keyed `case|test|rule`, from a compact label file. */
export function loadReasons(file) {
  const out = new Map();
  if (!existsSync(file)) return out;
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  for (const [caseId, entry] of Object.entries(raw.cases ?? {})) {
    for (const [testId, t] of Object.entries(entry.tests ?? {})) {
      for (const [rule, text] of Object.entries(t.reason ?? {})) {
        out.set(`${caseId}|${testId}|${rule}`, text);
      }
    }
  }
  return out;
}

/** What the engine reported: `fired` (case|test|rule -> message) and the file-level findings. */
function engineFindings(core, data, casesDir) {
  const fired = new Map();
  const fileLevel = new Map(); // case|rule -> { case, rule, message }
  for (const { case: id, finding: f } of corpusFindings(core, data, casesDir)) {
    const tests = findingTests(f);
    for (const t of tests) fired.set(keyOf(id, t, f.ruleId), f.message);
    if (tests.length === 0) {
      const k = `${id}|${f.ruleId}`;
      const had = fileLevel.get(k);
      fileLevel.set(k, {
        case: id,
        rule: f.ruleId,
        message:
          had && !had.message.split('\n').includes(f.message)
            ? `${had.message}\n${f.message}`
            : (had?.message ?? f.message),
      });
    }
  }
  return { fired, fileLevel: [...fileLevel.values()] };
}

async function main(argv = []) {
  const full = argv.includes('--full');
  const data = loadData();
  const core = await import(pathToFileURL(join(root, 'packages/core/dist/index.js')).href);
  const labelsDir = join(root, 'corpus/labels');
  const load = (dir) =>
    Object.fromEntries(
      MODELS.map((m) => [m, loadLabels(data, join(dir, `labels.claude-${m}.json`))]),
    );
  const reasons = Object.fromEntries(
    MODELS.map((m) => [m, loadReasons(join(labelsDir, `labels.claude-${m}.json`))]),
  );
  const { fired, fileLevel } = engineFindings(core, data, join(root, 'corpus/cases'));
  const items = buildQueue({
    data,
    fired,
    fileLevel,
    round1: load(join(labelsDir, 'round1')),
    round2: load(labelsDir),
    reasons,
    mode: full ? 'full' : 'disagreements',
  });
  writeFileSync(
    join(root, 'corpus/review-queue.json'),
    `${JSON.stringify({ seed: SEED, items })}\n`,
  );
  const count = (why) => items.filter((i) => i.why.includes(why)).length;
  console.log(
    `${items.length} items, ${items.filter((i) => i.required).length} required:`,
    Object.fromEntries((full ? ORDER : SHORT_ORDER).map((w) => [w, count(w)])),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
