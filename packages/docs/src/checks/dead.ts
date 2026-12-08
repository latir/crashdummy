import type { AgentFile } from '../report.js';
import type { CheckContext } from './context.js';

function codePoints(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

/**
 * Dead tokens of one line of an agent file (spec §8): the line's share of the file's
 * always-loaded tokens, `round(alwaysTokens × lineChars / alwaysChars)`. Only a file whose
 * `load` is `always` has always-loaded text here; for any other file, including a skill whose
 * description alone is always loaded, the line is not counted (0). Never NaN.
 */
export function lineDeadTokens(ctx: CheckContext, file: AgentFile, line: number): number {
  if (file.load !== 'always') return 0;
  const text = ctx.read(file.path);
  const chars = codePoints(text);
  if (chars === 0) return 0;
  const lineText = text.split(/\r?\n/)[line - 1] ?? '';
  return Math.round((file.tokens * codePoints(lineText)) / chars);
}
