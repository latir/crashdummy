/** Where the dogfood checkouts live; shared by `fetch.mjs` and `dogfood.test.ts`. */
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** `$CRASHDUMMY_DOGFOOD_DIR`, or `<tmpdir>/crashdummy-dogfood`: never inside this repo. */
export function dogfoodDir() {
  return process.env.CRASHDUMMY_DOGFOOD_DIR ?? join(tmpdir(), 'crashdummy-dogfood');
}

/** `https://github.com/owner/repo` → `owner__repo`. */
export function slugOf(repo) {
  return new URL(repo).pathname.replace(/^\/|\.git$/g, '').replace(/\//g, '__');
}
