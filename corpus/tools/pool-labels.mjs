#!/usr/bin/env node
// For the blind labelling of pool items (see pool-items.mjs): print an item, and check a label
// file. Labellers write one compact file:
//
//   { "labeller": "claude-opus", "schema": 1,
//     "items": { "<item id>": { "label": "yes" | "no" | "unsure", "reason": "one line" } } }
//
// A reason is required for yes and unsure.
//
//   node corpus/tools/pool-labels.mjs show 12 [--file]    # item 12 (1-based) of corpus/pool/data.json
//   node corpus/tools/pool-labels.mjs check corpus/labels/pool/labels.claude-opus.json

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const LABELS = new Set(['yes', 'no', 'unsure']);

const numbered = (text, start) =>
  text
    .split('\n')
    .map((l, i) => `${String(start + i).padStart(5)}  ${l}`)
    .join('\n');

/** An item as a labeller reads it: the rule, the test, what it calls, and the diff. */
export function formatItem(item, n, { file = false } = {}) {
  const out = [
    `ITEM ${n}  id ${item.id}`,
    `RULE ${item.rule}`,
    `${item.repo}  ${item.path}  (${item.framework})`,
    item.side === 'before'
      ? 'This test was in the previous version and is not in the new one.'
      : '',
    '',
    `TEST "${item.test.title}" (lines ${item.test.line}-${item.test.endLine})`,
    numbered(item.test.source, item.test.line),
  ];
  const cx = item.test.context ?? { helpers: [], imports: [] };
  for (const h of cx.helpers) out.push('', `HELPER in this file: ${h.name}`, numbered(h.source, 1));
  const imported = cx.imports.filter(
    (i) => !/^(vitest|jest|@jest\/globals|@playwright\/test|node:|assert|bun:test)/.test(i.from),
  );
  if (imported.length) {
    out.push(
      '',
      `IMPORTED (source not shown): ${imported.map((i) => `${i.name} from ${i.from}`).join(', ')}`,
    );
  }
  if (item.hunks !== undefined) {
    out.push(
      '',
      'CHANGE around this test (unified diff):',
      item.hunks || '(no diff lines overlap this test)',
    );
  }
  if (file && item.file !== undefined) out.push('', 'WHOLE FILE:', numbered(item.file, 1));
  return out.filter((l, i) => l !== '' || out[i - 1] !== '').join('\n');
}

/** Problems with a label file, and what is still to do. */
export function validatePoolLabels(items, labels) {
  const errors = [];
  if (typeof labels?.labeller !== 'string') errors.push('missing "labeller"');
  const given = labels?.items ?? {};
  const known = new Set(items.map((i) => i.id));
  for (const [id, v] of Object.entries(given)) {
    if (!known.has(id)) {
      errors.push(`unknown item ${id}`);
      continue;
    }
    if (!LABELS.has(v?.label)) errors.push(`${id}: label must be yes, no or unsure`);
    else if (v.label !== 'no' && !v.reason) errors.push(`${id}: ${v.label} needs a reason`);
  }
  const missing = items.filter((i) => !(i.id in given)).map((i) => i.id);
  return { errors, missing, labelled: items.length - missing.length, total: items.length };
}

function main(argv) {
  const [cmd, arg] = argv;
  const dataFile = process.env.POOL_DATA ?? join(root, 'corpus/pool/data.json');
  if (cmd === 'show') {
    const { items } = JSON.parse(readFileSync(dataFile, 'utf8'));
    const n = Number(arg);
    if (!Number.isInteger(n) || n < 1 || n > items.length) {
      console.error(`item number from 1 to ${items.length}`);
      return 2;
    }
    console.log(formatItem(items[n - 1], n, { file: argv.includes('--file') }));
    return 0;
  }
  if (cmd === 'check' && arg) {
    const { items } = JSON.parse(readFileSync(dataFile, 'utf8'));
    const r = validatePoolLabels(items, JSON.parse(readFileSync(arg, 'utf8')));
    for (const e of r.errors.slice(0, 50)) console.error('error:', e);
    console.log(`${r.labelled} of ${r.total} items labelled, ${r.missing.length} still to do`);
    return r.errors.length > 0 ? 1 : 0;
  }
  console.error('usage: pool-labels.mjs show <n> [--file] | check <labels.json>');
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
