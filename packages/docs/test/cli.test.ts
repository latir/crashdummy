import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const bundle = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

// The bundle is what users run. CI builds before it tests, so it runs there; locally it is
// skipped until `pnpm build` has run.
test.skipIf(!existsSync(bundle))('built bin prints an empty report in every format', () => {
  const dir = mkdtempSync(join(tmpdir(), 'crashdummy-docs-bundle-'));
  try {
    for (const format of ['pretty', 'agent', 'json']) {
      const r = spawnSync('node', [bundle, '--format', format], { cwd: dir, encoding: 'utf8' });
      expect(r.status, format).toBe(0);
      expect(r.stdout, format).toContain(format === 'json' ? '"files": []' : 'no agent-facing');
    }
    const bad = spawnSync('node', [bundle, 'nope'], { cwd: dir, encoding: 'utf8' });
    expect(bad.status).toBe(3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
