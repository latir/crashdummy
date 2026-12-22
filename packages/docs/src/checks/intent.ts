/**
 * What the prose around a code span says about it (spec §6, CD-30, CD-36, CD-41): a path or
 * name to create, one the text says may not exist, or an example. Shared by
 * `stale/missing-path` and `stale/missing-symbol`. Readers are linear (spec §3).
 */
import { proseLines } from '../references.js';
import type { CodeSpan } from './markdown.js';

/** A verb before the span in its sentence: the path is one to create, not one that exists. */
const TO_CREATE =
  /\b(create[sd]?|creating|add(s|ed|ing)?|new|(re-?)?generate[sd]?|(re-?)?generating|write|writes|writing|written|make[s]?|making|touch|scaffold(s|ed|ing)?|rename[sd]?|renaming|move[sd]?|moving|emit(s|ted|ting)?|output(s|ting)?)\b/i;

const TO_CREATE_ALL = new RegExp(TO_CREATE.source, 'gi');

/** Right after a span, a parenthetical that creates it: "(or create it)", "(created on …)". */
const CREATED_AFTER =
  /^\s*\((?:or\s+)?(?:create[sd]?|creating|(?:re-?)?generated?|(?:re-?)?generating|made|make)\b/i;
/**
 * Right after a span, a parenthetical that makes it optional (CD-41): "(if it exists)",
 * "(if they are present)", "(if any)". A subject needs an existence predicate, so
 * "(if it fails, …)" says nothing about the path.
 */
const OPTIONAL_AFTER =
  /^\s*\((?:or\s+)?if\s+(?:(?:it|they)\s+(?:(?:already\s+)?exists?|(?:does|do)(?:\s+not|n['’]t)\s+exist|(?:is|are)\s+(?:present|there))|present|any|needed)\b/i;
/** Right after a span, its existence is the subject: "`x` exists", "`x` does not exist". */
const EXISTS_AFTER = /^\s*(?:exists?|(?:does|do)(?:\s+not|n['’]t)\s+exist)\b/i;
/** Right before a span: "no `x`" (there is no such file). */
const NO_BEFORE = /\bno\s+$/i;
/** The end of the text before an example list: "e.g.", "e.g.,", "for example:". */
const EXAMPLE_BEFORE = /(?:\be\.\s?g\.|\beg\.|\bfor\s+(?:example|instance))[,:]?\s*\(?$/i;
/** Between two spans of one list: commas, `and`, `or`. */
const LIST_GAP = /^[\s,]*(?:(?:and|or)\s+)?$/i;

/**
 * What the text around a span says about it (CD-41): a path to `create`, one that is `optional`
 * (it may not exist), an `example`, or nothing.
 */
export type SpanIntent = 'create' | 'optional' | 'example' | null;

const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s/;

/**
 * `line` after its last `.`, `!`, `?` or `;` followed by whitespace, as `creationReader` counts
 * a break, so `Node.js` or `a.ts` is not one. One backward scan, linear in its length.
 */
function lastSentence(line: string): string {
  let at = line.length;
  while (at > 0 && !('.!?;'.includes(line[at - 1]!) && /\s/.test(line[at] ?? ''))) at--;
  return line.slice(at);
}

/**
 * Per line: whether it is a list item under a lead-in that creates its items, a line ending
 * with `:` whose last sentence has a creation verb ("Configs are written per agent:"). Blank
 * and indented lines keep the list going; any other line starts over. One pass: linear.
 */
function createdLists(lines: readonly string[], prose: readonly string[]): boolean[] {
  const out: boolean[] = [];
  let creates = false;
  lines.forEach((line, n) => {
    if (LIST_ITEM.test(line)) out.push(creates);
    else {
      out.push(false);
      if (line.trim() !== '' && !/^\s/.test(line)) {
        const end = line.trimEnd();
        // The verb is read from prose only: `make` in a code span is not one.
        const words = (prose[n] ?? '').slice(0, end.length);
        creates = end.endsWith(':') && TO_CREATE.test(lastSentence(words));
      }
    }
  });
  return out;
}

/**
 * What the text says about a code span (CD-41):
 * - `create`: a path to create. "Create `scripts/deploy.sh`" (a creation verb in its sentence
 *   before it on the same line, from the last `.`, `!`, `?` or `;` followed by whitespace; on a
 *   list item with no sentence break before it, the list's lead-in counts too,
 *   `createdLists`); "`x` (or create it)", "`x` (created on first run)" right after it. Verbs are read from prose, never from inside a
 *   code span.
 * - `optional`: one the text says may not exist: "`x` (if it exists)" right after it; "no `x`";
 *   "`x` exists", "`x` does not exist".
 * - `example`: in a list of examples after "e.g." or "for example". This wins over the others.
 *
 * Spans must come in order; each line is scanned once, however many spans it holds, and the text
 * around a span is read within a bounded window (spec §3: readers are linear).
 */
export function intentReader(text: string): (span: CodeSpan) => SpanIntent {
  const created = creationReader(text);
  const lines = text.split(/\r?\n/);
  let current = -1;
  let prevEnd = 0;
  let inExample = false;
  return (span) => {
    const line = lines[span.line - 1] ?? '';
    if (span.line !== current) [current, prevEnd, inExample] = [span.line, 0, false];
    const at = span.column;
    const run = /^`+/.exec(line.slice(at, at + 64))?.[0].length ?? 1;
    const close = line.indexOf('`'.repeat(run), at + run);
    const end = close === -1 ? line.length : close + run;
    let gap = line.slice(Math.max(prevEnd, at - 64), at);
    // A span that starts its line continues the line before it, when that line is prose of the
    // same paragraph: "There is intentionally no" + newline + "`x`" (CD-41).
    if (prevEnd === 0 && gap.trim() === '' && span.line > 1) {
      const before = (lines[span.line - 2] ?? '').slice(-64);
      if (before.trim() !== '') gap = `${before.trimEnd()} ${gap}`;
    }
    inExample =
      (inExample && prevEnd >= at - 64 && LIST_GAP.test(gap)) ||
      EXAMPLE_BEFORE.test(gap.slice(-24));
    prevEnd = end;
    const after = line.slice(end, end + 64);
    // An example never makes a path one to create (spec §6), so it is read first.
    if (inExample) return 'example';
    if (created(span) || CREATED_AFTER.test(after)) return 'create';
    if (OPTIONAL_AFTER.test(after) || EXISTS_AFTER.test(after) || NO_BEFORE.test(gap.slice(-8))) {
      return 'optional';
    }
    return null;
  };
}

/** Whether a code span is a path to create, from the verbs before it (see `intentReader`). */
function creationReader(text: string): (span: CodeSpan) => boolean {
  const lines = text.split(/\r?\n/);
  // Code spans and fences blanked, offsets kept: a verb inside a span (`src/new.ts`) or a `.` in
  // one is not prose.
  const prose = proseLines(text);
  let lists: boolean[] | undefined;
  let current = -1;
  let line = '';
  let boundaries: number[] = [];
  let verbs: { start: number; end: number }[] = [];
  let b = 0;
  let v = 0;
  let boundary = -1;
  let verb = -1;
  return (span) => {
    if (span.line !== current) {
      current = span.line;
      line = prose[span.line - 1] ?? '';
      // A list marker (`1.`) is not a sentence break.
      const marker = LIST_ITEM.exec(line)?.[0].length ?? 0;
      boundaries = [...line.matchAll(/[.!?;](?=\s)/g)]
        .map((m) => m.index)
        .filter((i) => i >= marker);
      verbs = [...line.matchAll(TO_CREATE_ALL)].map((m) => ({
        start: m.index,
        end: m.index + m[0].length,
      }));
      [b, v, boundary, verb] = [0, 0, -1, -1];
    }
    const at = span.column;
    while (b < boundaries.length && boundaries[b]! + 1 < at) boundary = boundaries[b++]!;
    while (v < verbs.length && verbs[v]!.end <= at) verb = verbs[v++]!.start;
    if (/[.!?;]/.test(line[at - 1] ?? '')) return false; // the sentence before it is empty
    if (verb > boundary) return true;
    return boundary === -1 && (lists ??= createdLists(lines, prose))[span.line - 1] === true;
  };
}
