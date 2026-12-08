import type { DocsReport } from './report.js';

// TODO(CD-26): these minimal local formatters go away when the reporters are extracted into a
// shared core package. Until then this package must not depend on the tests package.

export type ReportFormat = 'pretty' | 'agent' | 'json';
export const REPORT_FORMATS: readonly ReportFormat[] = ['pretty', 'agent', 'json'];

/** Stable, versioned JSON: key order follows the `DocsReport` type, so it diffs cleanly. */
function formatJson(report: DocsReport): string {
  return JSON.stringify(report, null, 2);
}

function formatPretty(report: DocsReport): string {
  const { files, findings, totals } = report;
  const head =
    files.length === 0
      ? `crashdummy-docs: no agent-facing files found in ${report.root}`
      : `crashdummy-docs: ${files.length} agent-facing file${files.length === 1 ? '' : 's'} in ${report.root}`;
  // TODO(CD-29, CD-33): the real inventory by load type, findings and score land with those tickets.
  return [
    head,
    '',
    `  always loaded  ${totals.alwaysLoadedTokens} tokens`,
    `  conditional    ${totals.conditionalTokens} tokens`,
    `  on demand      ${totals.onDemandTokens} tokens`,
    `  dead           ${totals.deadTokens} tokens`,
    `  findings       ${findings.length}`,
    `  score          ${report.score === null ? 'n/a' : `${report.score}/100`}`,
  ].join('\n');
}

/** Plain one-line-per-fact text for a coding agent: no colours, no box drawing. */
function formatAgent(report: DocsReport): string {
  const { files, findings, totals } = report;
  if (files.length === 0) return 'crashdummy-docs: no agent-facing files found.';
  const score = report.score === null ? 'n/a' : `${report.score}/100`;
  return `crashdummy-docs: ${files.length} file${files.length === 1 ? '' : 's'}, ${totals.alwaysLoadedTokens} always-loaded tokens, ${totals.conditionalTokens} conditional, ${totals.onDemandTokens} on demand, ${totals.deadTokens} dead, ${findings.length} finding${findings.length === 1 ? '' : 's'}, score ${score}.`;
}

export function formatReport(report: DocsReport, format: ReportFormat): string {
  if (format === 'json') return formatJson(report);
  if (format === 'agent') return formatAgent(report);
  return formatPretty(report);
}
