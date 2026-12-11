import { capLines, painter, stableJson, type Painter, type ReportFormat } from '@crashdummy/shared';
import { tokenParts, type DocsReport, type Finding, type LoadType } from './report.js';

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
function findingsByFile(report: DocsReport, p: Painter): string[] {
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
    const dead = deadNote(f);
    const row = `  ${String(f.line ?? '').padStart(lw)}  ${p.yellow(f.rule.padEnd(rw))}  ${f.message}`;
    out.push(dead ? `${row}  ${p.red(dead)}` : row);
  }
  return out;
}

function formatPretty(report: DocsReport, p: Painter): string {
  const { files, findings, totals } = report;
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
    ...(files.length === 0 ? [] : findingsByFile(report, p)),
    '',
    p.dim('Token counts are estimates (~): characters / 4.'),
  ].join('\n');
}

const DUPLICATE = 'duplicate/section';

/** One finding as a fix for a coding agent (spec §9). */
function asFix(f: Finding): string {
  const dead = f.deadTokens ? ` (${deadNote(f)})` : '';
  if (f.rule === DUPLICATE && f.related) {
    const heading = /^The "(.*)" section /.exec(f.message)?.[1];
    const name = heading === undefined ? 'section' : `"${heading}" section`;
    const other = `${f.related.file}:${f.related.line}`;
    if (f.deadTokens) {
      return `Remove the duplicate ${name} from ${location(f)}${dead}; it repeats ${other}.`;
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
 * line (the copy that sorts first, which is the dead one when one is).
 */
function agentFindings(report: DocsReport): string[] {
  const ordered = report.findings
    .map((f, i) => ({ f, i }))
    .sort((a, b) => (b.f.deadTokens ?? 0) - (a.f.deadTokens ?? 0) || a.i - b.i)
    .map(({ f }) => f);
  const said = new Set<string>();
  const out: string[] = [];
  for (const f of ordered) {
    if (f.rule === DUPLICATE && f.related) {
      const self = `${f.file}:${f.line ?? 0}`;
      const other = `${f.related.file}:${f.related.line}`;
      if (said.has(`${other}\0${self}`)) continue;
      said.add(`${self}\0${other}`);
    }
    out.push(asFix(f));
  }
  return out;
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
    [head, ...agentFindings(report)],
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
