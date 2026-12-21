import type { Check } from './context.js';
import { duplicateSection } from './duplicate.js';
import { missingPath } from './missing-path.js';
import { missingScript } from './missing-script.js';
import { createMissingSymbol, type MissingSymbolOptions } from './missing-symbol.js';

/** What checks need beyond their context: discovery's walk of the root. */
export type CheckOptions = MissingSymbolOptions;

/** Every check, built over one walk of the root. */
export function createChecks(options: CheckOptions): Check[] {
  return [missingPath, missingScript, duplicateSection, createMissingSymbol(options)];
}
