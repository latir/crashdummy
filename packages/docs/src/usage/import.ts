/**
 * `crashdummy-docs import` (spec §15): adds history lines, one JSON object per line, from the
 * history script or any other source. Lines that name nothing the audit knows are dropped, and
 * no line is ever printed.
 */
import { HARNESS, appendLog, isDate, logPath, type Access, type Repo } from './log.js';
import type { Inventory } from './inventory.js';
import { resolveRef, trackable, type Ref } from './match.js';

function parseLine(line: string): { ref: Ref; date: string } | null {
  try {
    const { v, file, skill, agent, date, harness } = JSON.parse(line) as Record<string, unknown>;
    if (v !== 1 || harness !== HARNESS || !isDate(date)) return null;
    if (typeof file === 'string') return { ref: { file }, date };
    if (typeof skill === 'string') return { ref: { skill }, date };
    if (typeof agent === 'string') return { ref: { agent }, date };
    return null;
  } catch {
    return null;
  }
}

export interface Imported {
  lines: number;
  added: number;
  known: number;
  ignored: number;
}

/** `inventory` is of the repository's top directory, which history paths are relative to. */
export function importHistory(
  text: string,
  repo: Repo,
  inventory: Inventory,
  env: NodeJS.ProcessEnv,
  today: string,
): Imported {
  const files = trackable(inventory.files, inventory.aliases);
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  const resolved = new Map<string, string | null>();
  const accesses: Access[] = [];
  for (const line of lines) {
    const parsed = parseLine(line);
    if (!parsed || parsed.date > today) continue;
    const key = JSON.stringify(parsed.ref);
    let file = resolved.get(key);
    if (file === undefined) {
      resolved.set(key, (file = resolveRef(parsed.ref, files, inventory.read, inventory.real)));
    }
    if (file !== null) accesses.push({ v: 1, file, date: parsed.date, harness: HARNESS });
  }
  const added = appendLog(logPath(repo, env), accesses);
  return {
    lines: lines.length,
    added,
    known: accesses.length - added,
    ignored: lines.length - accesses.length,
  };
}
