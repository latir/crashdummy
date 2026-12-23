# bench

tinybench suites for 10, 100 and 500 files, and the 300 ms tier 0 budget check. CI compares against `main`.

`docs.mjs`: the crashdummy-docs budget. Spawns the built bin (Node startup counts) and fails when the median of 11 runs is 300 ms or more, on a generated repo with 10 agent files and on this repo. Paths passed as arguments are timed too, without the budget. `pnpm build && node bench/docs.mjs [path ...]`.

- `--phases`: also prints the median self time of each phase per target (Node startup and load, `git`, walk, discovery, file reads, each check, score, format). The bin reports them on stderr when `CRASHDUMMY_DOCS_TIMING=1` is set; they are never part of the report.
- `--record`: implies `--phases` and appends one JSON line per target to `docs-history.jsonl`: date, commit, machine (CPU, cores, memory, OS, Node), the target's commit, runs, median wall time, in-process time, file counts and phase medians.

Large-repo history: record the pinned dogfood monorepos before a release, and with any change aimed at speed, so the history shows the trend on one kind of machine:

```sh
# fetch.mjs falls back to <tmpdir>/crashdummy-dogfood; resolve the same directory here.
export CRASHDUMMY_DOGFOOD_DIR="$(node --input-type=module -e "import { dogfoodDir } from './packages/docs/test/dogfood/paths.mjs'; console.log(dogfoodDir())")"
node packages/docs/test/dogfood/fetch.mjs
pnpm build && node bench/docs.mjs --runs 5 --record \
  "$CRASHDUMMY_DOGFOOD_DIR"/{twentyhq__twenty,mastra-ai__mastra,PackmindHub__packmind,getsentry__sentry-javascript,vercel__ai,triggerdotdev__trigger.dev}
```

Compare lines only within one machine: the same build ran 1.1 s on twenty on one 4-core machine and 1.8 s on another.
