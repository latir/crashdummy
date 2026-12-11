import type { Check } from './context.js';
import { duplicateSection } from './duplicate.js';
import { missingPath } from './missing-path.js';
import { missingScript } from './missing-script.js';

export const checks: Check[] = [missingPath, missingScript, duplicateSection];
