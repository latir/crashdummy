import type { Check } from './context.js';
import { missingPath } from './missing-path.js';
import { missingScript } from './missing-script.js';

export const checks: Check[] = [missingPath, missingScript];
