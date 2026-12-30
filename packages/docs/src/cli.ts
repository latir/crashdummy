import { readFileSync } from 'node:fs';
import { useColor } from '@crashdummy/shared';
import { run } from './main.js';

const code = await run(process.argv.slice(2), {
  cwd: process.cwd(),
  color: useColor(process.stdout, process.env),
  timing: process.env.CRASHDUMMY_DOCS_TIMING === '1',
  // a terminal has nothing piped in: read nothing instead of waiting
  stdin: () => (process.stdin.isTTY ? '' : readFileSync(0, 'utf8')),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
});
// set, not process.exit(): lets stdout flush when it is a pipe
process.exitCode = code;
