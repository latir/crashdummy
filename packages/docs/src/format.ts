import { tokenParts, type DocsReport, type LoadType } from './report.js';

// TODO(CD-26): these minimal local formatters go away when the reporters are extracted into a
// shared core package. Until then this package must not depend on the tests package.

export type ReportFormat = 'pretty' | 'agent' | 'json';
export const REPORT_FORMATS: readonly ReportFormat[] = ['pretty', 'agent', 'json'];

/**
 * Stable, versioned JSON: key order follows the `DocsReport` type, so it diffs cleanly. Token
 * fields are estimates, as documented on the type (spec §5).
 */
function formatJson(report: DocsReport): string {
  return JSON.stringify(report, null, 2);
}

/** A token number, labelled as an estimate (spec §5). */
const est = (tokens: number) => `~${tokens}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const GROUPS: readonly { load: LoadType; title: string }[] = [
  { load: 'always', title: 'Always loaded' },
  { load: 'conditional', title: 'Conditional' },
  { load: 'on-demand', title: 'On demand' },
];

/** The inventory: files grouped by load type; a skill shows in each group it counts in (§4). */
function inventory(report: DocsReport): string[] {
  const rows = report.files.flatMap((file) =>
    tokenParts(file).map((p) => ({
      load: p.load,
      tokens: `${est(p.tokens)} tokens`,
      // Bytes belong to the file on disk, so the description row has none.
      bytes: p.part === 'description' ? '' : `${file.bytes} B`,
      path:
        file.path +
        (p.part === 'file' ? '' : ` (${p.part})`) +
        (file.provisional ? ' (provisional)' : ''),
    })),
  );
  const tw = Math.max(0, ...rows.map((r) => r.tokens.length));
  const bw = Math.max(0, ...rows.map((r) => r.bytes.length));
  const out: string[] = [];
  for (const { load, title } of GROUPS) {
    const group = rows.filter((r) => r.load === load);
    if (group.length === 0) continue;
    out.push('', title);
    for (const r of group) out.push(`  ${r.tokens.padEnd(tw)}  ${r.bytes.padStart(bw)}  ${r.path}`);
  }
  return out;
}

function formatPretty(report: DocsReport): string {
  const { files, findings, totals } = report;
  // The always-loaded total is the headline (spec §5, §9): it leads the output.
  const head =
    files.length === 0
      ? `crashdummy-docs: ${est(0)} always-loaded tokens, no agent-facing files found in ${report.root}`
      : `crashdummy-docs: ${est(totals.alwaysLoadedTokens)} always-loaded tokens across ${plural(files.length, 'agent-facing file')} in ${report.root}`;
  // TODO(CD-33): findings and score presentation land with that ticket.
  return [
    head,
    '',
    `  always loaded  ${est(totals.alwaysLoadedTokens)} tokens`,
    `  conditional    ${est(totals.conditionalTokens)} tokens`,
    `  on demand      ${est(totals.onDemandTokens)} tokens`,
    `  dead           ${est(totals.deadTokens)} tokens`,
    `  findings       ${findings.length}`,
    `  score          ${report.score === null ? 'n/a' : `${report.score}/100`}`,
    ...inventory(report),
    '',
    'Token counts are estimates (~): characters / 4.',
  ].join('\n');
}

/** Plain one-line-per-fact text for a coding agent: no colours, no box drawing. */
function formatAgent(report: DocsReport): string {
  const { files, findings, totals } = report;
  if (files.length === 0) {
    return `crashdummy-docs: ${est(0)} always-loaded tokens; no agent-facing files found.`;
  }
  const score = report.score === null ? 'n/a' : `${report.score}/100`;
  return `crashdummy-docs: ${est(totals.alwaysLoadedTokens)} always-loaded tokens, ${est(totals.conditionalTokens)} conditional, ${est(totals.onDemandTokens)} on demand (estimates), ${est(totals.deadTokens)} dead, ${plural(files.length, 'file')}, ${plural(findings.length, 'finding')}, score ${score}.`;
}

export function formatReport(report: DocsReport, format: ReportFormat): string {
  if (format === 'json') return formatJson(report);
  if (format === 'agent') return formatAgent(report);
  return formatPretty(report);
}
