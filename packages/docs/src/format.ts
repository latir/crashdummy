import { capLines, painter, stableJson, type Painter, type ReportFormat } from '@crashdummy/shared';
import {
  tokenParts,
  type DocsReport,
  type Finding,
  type LoadType,
  type UsageSummary,
} from './report.js';

export { REPORT_FORMATS, type ReportFormat } from '@crashdummy/shared';

export interface FormatOptions {
  /** ANSI colour in pretty output. The CLI sets it on a TTY without `NO_COLOR` (spec §9). */
  color?: boolean;
}

/**
 * The versioned `DocsReport` (spec §2, §9): key order follows the type, arrays are sorted by
 * `buildReport`, so the same input gives byte-identical output. Token fields are estimates, as
 * documented on the type and in the package README.
 */
function formatJson(report: DocsReport): string {
  return stableJson(report);
}

/** A token number, labelled as an estimate (spec §5). */
const est = (tokens: number) => `~${tokens}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const scoreText = (score: number | null) => (score === null ? 'n/a' : `${score}/100`);
const location = (f: Finding) => (f.line === undefined ? f.file : `${f.file}:${f.line}`);
const deadNote = (f: Finding) => (f.deadTokens ? `${est(f.deadTokens)} dead tokens` : '');
/** A finding's lines: `[line, endLine]`, one line when it has no `endLine`; none without a line. */
const span = (f: Finding): readonly [number, number] | undefined =>
  f.line === undefined ? undefined : [f.line, f.endLine ?? f.line];
const sharedNote = (shared: number) =>
  shared === 0 ? '' : `shared with ${plural(shared, 'other finding')}`;

/** Counts comparisons, so tests can assert the work grows n log n, not n² (never time). */
export interface Work {
  steps: number;
}

/** The number of entries of a sorted array that are at most `x` (an upper bound). */
function countAtMost(sorted: readonly number[], x: number, work?: Work): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    if (work) work.steps++;
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * A finding's dead text as line ranges: its `deadLines` when the report gives them (a whole
 * copied file, whose span also holds live sections), else its span.
 */
const deadRanges = (f: Finding): readonly (readonly [number, number])[] => {
  if (f.deadLines && f.deadLines.length > 0) return f.deadLines;
  const s = span(f);
  return s ? [s] : [];
};

/**
 * Per finding with dead tokens, how many others with dead tokens in its file share a dead line
 * with it (spec §9). Their per-finding numbers overlap: the dead total counts those lines once.
 * A finding's dead lines are its `deadLines`, else its span (Copilot round 2 on PR #52: a whole
 * copied file's span holds live text). When each finding in a file has one range, O(n log n):
 * the findings that overlap `[s, e]` are those starting at or before `e`, less those ending
 * before `s` (which all start before `s` too), less itself. Otherwise a sweep over every range,
 * whose work grows with the ranges and the overlapping pairs.
 */
export function sharedCounts(findings: readonly Finding[], work?: Work): Map<Finding, number> {
  const byFile = new Map<string, { f: Finding; r: readonly (readonly [number, number])[] }[]>();
  for (const f of findings) {
    const r = deadRanges(f);
    if (!f.deadTokens || r.length === 0) continue;
    let list = byFile.get(f.file);
    if (!list) byFile.set(f.file, (list = []));
    list.push({ f, r });
  }
  const out = new Map<Finding, number>();
  for (const list of byFile.values()) {
    if (list.length < 2) continue;
    if (list.every(({ r }) => r.length === 1)) {
      const starts = list.map(({ r }) => r[0]![0]).sort((a, b) => a - b);
      const ends = list.map(({ r }) => r[0]![1]).sort((a, b) => a - b);
      for (const { f, r } of list) {
        const [s, e] = r[0]!;
        const n = countAtMost(starts, e, work) - countAtMost(ends, s - 1, work) - 1;
        if (n > 0) out.set(f, n);
      }
      continue;
    }
    // Several ranges per finding: sweep the ranges by start, pairing each with the active ones.
    const ranges = list.flatMap(({ r }, i) => r.map(([s, e]) => ({ i, s, e })));
    ranges.sort((a, b) => a.s - b.s || a.e - b.e);
    const others = list.map(() => new Set<number>());
    let active: { i: number; s: number; e: number }[] = [];
    for (const x of ranges) {
      active = active.filter((y) => y.e >= x.s);
      for (const y of active) {
        if (work) work.steps++;
        if (y.i === x.i) continue;
        others[x.i]!.add(y.i);
        others[y.i]!.add(x.i);
      }
      active.push(x);
    }
    list.forEach(({ f }, i) => {
      if (others[i]!.size > 0) out.set(f, others[i]!.size);
    });
  }
  return out;
}

const GROUPS: readonly { load: LoadType; title: string }[] = [
  { load: 'always', title: 'Always loaded' },
  { load: 'conditional', title: 'Conditional' },
  { load: 'on-demand', title: 'On demand' },
];

/**
 * The inventory: files grouped by load type; a skill shows in each group it counts in (§4).
 * Bytes are the file's size on disk, so a split skill shows them once, labelled as the file's,
 * on its body row: never in the bytes column, where they would read as the part's size.
 */
function inventory(report: DocsReport, p: Painter): string[] {
  const rows = report.files.flatMap((file) =>
    tokenParts(file).map((part) => ({
      load: part.load,
      tokens: `${est(part.tokens)} tokens`,
      bytes: part.part === 'file' ? `${file.bytes} B` : '',
      path:
        file.path +
        (part.part === 'description' ? ' (description)' : '') +
        (part.part === 'body' ? ` (body; file ${file.bytes} B)` : '') +
        (file.provisional ? ' (provisional)' : ''),
    })),
  );
  const tw = Math.max(0, ...rows.map((r) => r.tokens.length));
  const bw = Math.max(0, ...rows.map((r) => r.bytes.length));
  const out: string[] = [];
  for (const { load, title } of GROUPS) {
    const group = rows.filter((r) => r.load === load);
    if (group.length === 0) continue;
    out.push('', p.bold(title));
    for (const r of group) out.push(`  ${r.tokens.padEnd(tw)}  ${r.bytes.padStart(bw)}  ${r.path}`);
  }
  return out;
}

/** Findings grouped by file, in report order (file, line, rule). */
function findingsByFile(
  report: DocsReport,
  p: Painter,
  shared: ReadonlyMap<Finding, number>,
): string[] {
  if (report.findings.length === 0) return ['', 'No findings.'];
  const lw = Math.max(...report.findings.map((f) => String(f.line ?? '').length));
  const rw = Math.max(...report.findings.map((f) => f.rule.length));
  const out = ['', p.bold('Findings')];
  let current: string | undefined;
  for (const f of report.findings) {
    if (f.file !== current) {
      out.push('', p.bold(f.file));
      current = f.file;
    }
    const both = sharedNote(shared.get(f) ?? 0);
    const dead = deadNote(f) + (both ? ` (${both})` : '');
    const row = `  ${String(f.line ?? '').padStart(lw)}  ${p.yellow(f.rule.padEnd(rw))}  ${f.message}`;
    out.push(dead ? `${row}  ${p.red(dead)}` : row);
  }
  return out;
}

const usageScore = (u: UsageSummary) =>
  u.score === null
    ? `n/a (needs ${u.minDays} days of history, has ${u.days})`
    : `${u.score}/100 (${est(u.unusedTokens!)} tokens of unused descriptions)`;

function usageSection(u: UsageSummary | undefined, p: Painter): string[] {
  if (!u) return [];
  const history =
    u.since === null
      ? 'nothing recorded yet: see `crashdummy-docs hooks`'
      : `${plural(u.days, 'day')} of history, since ${u.since}`;
  return [
    '',
    p.bold(`Usage: Claude Code on this machine, last ${u.windowDays} days`),
    `  ${history}`,
    `  with usage     ${usageScore(u)}`,
    ...(u.since === null
      ? []
      : [
          ...u.opened.map((o) => `  opened ${o.last}  ${o.file}`),
          ...u.unopened.map((file) => `  not recorded       ${file}`),
          p.dim('  Not recorded here does not mean unused: do not delete on this alone.'),
        ]),
  ];
}

/** Most names one agent line lists. */
const NAMED = 8;

function usageLines(u: UsageSummary | undefined): string[] {
  if (!u) return [];
  const head = `Usage (Claude Code, this machine, ${plural(u.days, 'day')} of history): with-usage score ${usageScore(u)}.`;
  if (u.since === null || u.unopened.length === 0) return [head];
  const more = u.unopened.length - NAMED;
  const names = u.unopened.slice(0, NAMED).join(', ') + (more > 0 ? `, and ${more} more` : '');
  return [
    head,
    `Not recorded as opened in ${u.windowDays} days (not a reason to delete on its own): ${names}.`,
  ];
}

function formatPretty(report: DocsReport, p: Painter): string {
  const { files, findings, totals } = report;
  const shared = sharedCounts(findings);
  // The always-loaded total and the score are the headline (spec §5, §9): they lead.
  const head =
    files.length === 0
      ? `crashdummy-docs: ${est(0)} always-loaded tokens, score n/a (no agent-facing files found in ${report.root})`
      : `crashdummy-docs: ${est(totals.alwaysLoadedTokens)} always-loaded tokens, score ${scoreText(report.score)} (${plural(files.length, 'agent-facing file')} in ${report.root})`;
  return [
    p.bold(head),
    '',
    `  always loaded  ${est(totals.alwaysLoadedTokens)} tokens`,
    `  conditional    ${est(totals.conditionalTokens)} tokens`,
    `  on demand      ${est(totals.onDemandTokens)} tokens`,
    `  dead           ${est(totals.deadTokens)} tokens`,
    `  findings       ${findings.length}`,
    `  score          ${scoreText(report.score)}`,
    ...inventory(report, p),
    ...(files.length === 0 ? [] : findingsByFile(report, p, shared)),
    ...usageSection(report.usage, p),
    '',
    ...(shared.size === 0
      ? []
      : [
          p.dim(
            'Findings that share lines show the same dead tokens; the dead total counts them once.',
          ),
        ]),
    p.dim('Token counts are estimates (~): characters / 4.'),
  ].join('\n');
}

const DUPLICATE = 'duplicate/section';

/** The message of a whole copied file's finding (`wholeFileMessage` in the duplicate check). */
const WHOLE_FILE = /^This file repeats .*, section for section \((\d+) sections\)\.$/;

/**
 * A dead duplicate copy: its agent line says to remove its whole section (spec §9). A whole
 * copied file only when it is `removable`: a file with a live section is never removed, so
 * findings in it are not folded into a removal (Copilot round 2 on PR #52).
 */
const removesSection = (f: Finding) =>
  f.rule === DUPLICATE &&
  !!f.related &&
  !!f.deadTokens &&
  (f.removable === true || !WHOLE_FILE.test(f.message));

/**
 * One finding as a fix for a coding agent (spec §9). `shared`: other shown findings that share
 * its dead lines; `clears`: findings inside a removed section, left out because removing the
 * section fixes them too.
 */
function asFix(f: Finding, shared: number, clears: number): string {
  const notes = [deadNote(f), sharedNote(shared)].filter(Boolean).join(', ');
  const dead = notes ? ` (${notes})` : '';
  if (f.rule === DUPLICATE && f.related) {
    const whole = WHOLE_FILE.exec(f.message);
    if (whole) {
      // A whole copied file (spec §7): the fix is about the file, not one section. Deleting it
      // is advised only when every compared section is dead for every tool that loads it
      // (`removable`); with any live section, the copy is kept and linked instead.
      const of = `${f.related.file} section for section`;
      if (f.deadTokens && f.removable) {
        const also = clears === 0 ? '' : ` That also fixes ${plural(clears, 'finding')} inside it.`;
        return `Remove the duplicate file ${f.file}${dead}; it repeats ${of}.${also}`;
      }
      const some =
        f.deadTokens && f.deadLines
          ? `${deadNote(f)} in ${f.deadLines.length} of ${whole[1]} sections`
          : deadNote(f);
      const partNotes = [some, sharedNote(shared)].filter(Boolean).join(', ');
      const partDead = partNotes ? ` (${partNotes})` : '';
      return `${f.file} repeats ${of}${partDead}; keep one copy and symlink or reference it from the other path.`;
    }
    const heading = /^The "(.*)" section /.exec(f.message)?.[1];
    const name = heading === undefined ? 'section' : `"${heading}" section`;
    const other = `${f.related.file}:${f.related.line}`;
    if (f.deadTokens) {
      const s = span(f);
      const where = s && s[1] > s[0] ? `${f.file}:${s[0]}-${s[1]}` : location(f);
      const also = clears === 0 ? '' : ` That also fixes ${plural(clears, 'finding')} inside it.`;
      return `Remove the duplicate ${name} from ${where}${dead}; it repeats ${other}.${also}`;
    }
    // Not dead says only that no tool pays for this copy twice: different tools may read each,
    // or one copy may be conditional (a nested CLAUDE.md). So the advice names neither.
    const the = heading === undefined ? 'A section' : `The ${name}`;
    return `${the} in ${location(f)} repeats ${other}; keep one copy and reference it from the other file.`;
  }
  if (f.rule.startsWith('stale/') && f.ref !== undefined) {
    return `Fix or remove \`${f.ref}\` at ${location(f)}${dead}: ${f.message}`;
  }
  return `${location(f)}${dead}: ${f.message}`;
}

/**
 * Findings for an agent: most dead tokens first, then report order; a duplicate pair is one
 * line (the copy that sorts first, which is the dead one when one is). A finding inside a dead
 * copy's section is left out: the line that removes the section counts it instead.
 */
function agentFindings(report: DocsReport): string[] {
  const ordered = report.findings
    .map((f, i) => ({ f, i }))
    .sort((a, b) => (b.f.deadTokens ?? 0) - (a.f.deadTokens ?? 0) || a.i - b.i)
    .map(({ f }) => f);
  // Per file, the findings with a line, in line order, so a removed section finds the ones
  // inside it by binary search instead of scanning the report.
  const lined = new Map<string, Finding[]>();
  for (const g of report.findings) {
    if (g.line === undefined) continue;
    let list = lined.get(g.file);
    if (!list) lined.set(g.file, (list = []));
    list.push(g);
  }
  for (const list of lined.values()) list.sort((a, b) => a.line! - b.line!);
  const said = new Set<string>();
  const shown: Finding[] = [];
  const done = new Set<Finding>();
  const clears = new Map<Finding, number>();
  for (const f of ordered) {
    if (done.has(f)) continue;
    if (f.rule === DUPLICATE && f.related) {
      const self = `${f.file}:${f.line ?? 0}`;
      const other = `${f.related.file}:${f.related.line}`;
      if (said.has(`${other}\0${self}`)) continue;
      said.add(`${self}\0${other}`);
    }
    shown.push(f);
    done.add(f);
    const s = span(f);
    if (!removesSection(f) || !s) continue;
    // Only the findings inside the section: binary search to its first line, then walk.
    const list = lined.get(f.file) ?? [];
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid]!.line! < s[0]) lo = mid + 1;
      else hi = mid;
    }
    let inside = 0;
    for (let i = lo; i < list.length && list[i]!.line! <= s[1]; i++) {
      const g = list[i]!;
      if (done.has(g)) continue;
      done.add(g);
      inside++;
    }
    if (inside > 0) clears.set(f, inside);
  }
  const shared = sharedCounts(shown);
  return shown.map((f) => asFix(f, shared.get(f) ?? 0, clears.get(f) ?? 0));
}

/** Plain text for a coding agent: no colour, at most 25 lines, the headline first (spec §9). */
function formatAgent(report: DocsReport): string {
  const { files, findings, totals } = report;
  const label = 'crashdummy-docs (token counts are estimates)';
  if (files.length === 0) {
    return `${label}: ${est(0)} always-loaded tokens, score n/a; no agent-facing files found.`;
  }
  const head = `${label}: ${est(totals.alwaysLoadedTokens)} always-loaded tokens, score ${scoreText(report.score)}; ${est(totals.conditionalTokens)} conditional, ${est(totals.onDemandTokens)} on demand, ${est(totals.deadTokens)} dead; ${plural(files.length, 'file')}, ${plural(findings.length, 'finding')}.`;
  return capLines(
    [head, ...usageLines(report.usage), ...agentFindings(report)],
    (hidden) => `…and ${hidden} more: run with --format json for every finding.`,
  ).join('\n');
}

export function formatReport(
  report: DocsReport,
  format: ReportFormat,
  options: FormatOptions = {},
): string {
  if (format === 'json') return formatJson(report);
  if (format === 'agent') return formatAgent(report);
  return formatPretty(report, painter(options.color === true));
}
