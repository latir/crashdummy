# bench

tinybench suites for 10, 100 and 500 files, and the 300 ms tier 0 budget check. CI compares against `main`.

`docs.mjs`: the crashdummy-docs budget. Spawns the built bin (Node startup counts) and fails when the median of 11 runs is 300 ms or more, on a generated repo with 10 agent files and on this repo. Paths passed as arguments are timed too, without the budget. `pnpm build && node bench/docs.mjs [path ...]`.
