import type { Check } from './context.js';
import { duplicateSection } from './duplicate.js';
import { missingPath } from './missing-path.js';
import { missingScript } from './missing-script.js';
import { createMissingSymbol, type MissingSymbolOptions } from './missing-symbol.js';

/** What checks need beyond their context: discovery's walk of the root. */
export type CheckOptions = MissingSymbolOptions;

/** Every check with the rule it reports, built over one walk of the root. */
export function namedChecks(options: CheckOptions): [name: string, check: Check][] {
  return [
    ['stale/missing-path', missingPath],
    ['stale/missing-script', missingScript],
    ['duplicate/section', duplicateSection],
    ['stale/missing-symbol', createMissingSymbol(options)],
  ];
}

/** Every check, built over one walk of the root. */
export function createChecks(options: CheckOptions): Check[] {
  return namedChecks(options).map(([, check]) => check);
}
