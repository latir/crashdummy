import type { CheckContext } from './context.js';

/**
 * Agent files whose text the stale checks read: markdown and the legacy single-file rules, and
 * only when they are text (no NUL). Other imported files (any extension) are not scanned.
 */
export function isReadableMarkdown(ctx: CheckContext, path: string): boolean {
  if (!/\.(md|mdc|markdown)$/i.test(path) && !/(^|\/)\.(cursorrules|windsurfrules)$/.test(path)) {
    return false;
  }
  return !ctx.read(path).includes('\0');
}
