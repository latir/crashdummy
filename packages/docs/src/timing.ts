/**
 * Phase timings for benchmarks (CD-35): off by default, on with `CRASHDUMMY_DOCS_TIMING=1`, when
 * the CLI writes one JSON line of them to stderr after the report. Never part of the report.
 * Times are self times: a phase nested in another is subtracted from it, so the phases add up to
 * the run (a file read during a check counts as `read`, not as the check).
 */
import { performance } from 'node:perf_hooks';

export interface Timer {
  /** Runs `fn` as phase `name`; time spent in phases nested inside it is not counted here. */
  phase<T>(name: string, fn: () => T): T;
  /** Self milliseconds and call counts per phase, in first-seen order. */
  phases(): Record<string, { ms: number; calls: number }>;
}

/** The timer when timing is off: runs each phase, records nothing. */
export const noTimer: Timer = {
  phase: (_name, fn) => fn(),
  phases: () => ({}),
};

export function createTimer(now: () => number = () => performance.now()): Timer {
  const totals = new Map<string, { ms: number; calls: number }>();
  /** Time spent in nested phases, per open phase (innermost last). */
  const nested: number[] = [];
  return {
    phase(name, fn) {
      const start = now();
      nested.push(0);
      try {
        return fn();
      } finally {
        const elapsed = now() - start;
        const inner = nested.pop()!;
        if (nested.length > 0) nested[nested.length - 1]! += elapsed;
        const total = totals.get(name) ?? { ms: 0, calls: 0 };
        total.ms += elapsed - inner;
        total.calls++;
        totals.set(name, total);
      }
    },
    phases() {
      const out: Record<string, { ms: number; calls: number }> = {};
      for (const [name, { ms, calls }] of totals)
        out[name] = { ms: Math.round(ms * 10) / 10, calls };
      return out;
    },
  };
}
