/**
 * Complexity checks that survive a loaded machine. An absolute "within N ms" flakes when other
 * workers share the CPU; the growth of the time with the input does not, and it is measured in
 * CPU time of this process, which other processes do not inflate. `expectLinear` times the work
 * at n and at 8n (best of 7 interleaved runs) and fails when the time grew by 32× or more, a
 * log-log slope of 5/3. Quadratic work grows about 64× (slope 2). Linear work grows about 8×,
 * but caches and the garbage collector push functions that build one long string to about 20×
 * (slope 1.45) under load; 32× sits between the two, with a margin of 1.6× or more either way.
 */
import { expect } from 'vitest';

const FACTOR = 8;
const MAX_RATIO = 32;
const RUNS = 7;
/** Below this the timer and the scheduler dominate: the starting size doubles until it is reached. */
const MIN_MS = 1;
const MAX_DOUBLINGS = 6;

/** Timeout for a test that checks growth: the large size runs eight times, on a loaded CI runner. */
export const GROWTH_TIMEOUT = 30_000;

/** Builds a fresh input of size n (untimed) and returns the work to time on it, run once. */
export type Prepare = (n: number) => () => unknown;
export type PrepareAsync = (n: number) => Promise<() => Promise<unknown>>;

/** CPU milliseconds of this process: unlike wall time, not inflated when other processes run. */
function cpuMs(since?: NodeJS.CpuUsage): number {
  const u = process.cpuUsage(since);
  return (u.user + u.system) / 1000;
}

function time(work: () => unknown): number {
  const start = process.cpuUsage();
  work();
  return cpuMs(start);
}

async function timeAsync(work: () => Promise<unknown>): Promise<number> {
  const start = process.cpuUsage();
  await work();
  return cpuMs(start);
}

/**
 * Time at FACTOR·n over time at n, best of RUNS each; n grows first if the work is too quick.
 * Every timed run gets a fresh input from `prepare`, built outside the timer, so nothing one run
 * caches on its input (a per-context measure, a parsed file) speeds up the next: what is timed
 * is always the uncached work (Copilot round 2 on PR #36).
 */
export function growthRatio(prepare: Prepare, n: number): number {
  for (let k = 0; time(prepare(n)) < MIN_MS && k < MAX_DOUBLINGS; k++) n *= 2;
  prepare(n * FACTOR)(); // warm-up
  let a = Infinity;
  let b = Infinity;
  for (let r = 0; r < RUNS; r++) {
    a = Math.min(a, time(prepare(n)));
    b = Math.min(b, time(prepare(n * FACTOR)));
  }
  return b / a;
}

export async function growthRatioAsync(prepare: PrepareAsync, n: number): Promise<number> {
  for (let k = 0; (await timeAsync(await prepare(n))) < MIN_MS && k < MAX_DOUBLINGS; k++) n *= 2;
  const warm = await prepare(n * FACTOR);
  await warm(); // warm-up
  let a = Infinity;
  let b = Infinity;
  for (let r = 0; r < RUNS; r++) {
    a = Math.min(a, await timeAsync(await prepare(n)));
    b = Math.min(b, await timeAsync(await prepare(n * FACTOR)));
  }
  return b / a;
}

const message = (ratio: number) =>
  `time grew ${ratio.toFixed(1)}× for ${FACTOR}× the input (linear ≈ ${FACTOR}×, quadratic ≈ ${FACTOR * FACTOR}×)`;

/** Fails when the work looks quadratic (or worse) in n. */
export function expectLinear(prepare: Prepare, n: number): void {
  const ratio = growthRatio(prepare, n);
  expect(ratio, message(ratio)).toBeLessThan(MAX_RATIO);
}

export async function expectLinearAsync(prepare: PrepareAsync, n: number): Promise<void> {
  const ratio = await growthRatioAsync(prepare, n);
  expect(ratio, message(ratio)).toBeLessThan(MAX_RATIO);
}
