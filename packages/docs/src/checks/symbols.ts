/**
 * Inline-code identifiers in an agent file that clearly name a code symbol (spec §6,
 * `stale/missing-symbol`; §14 concern 5). Deliberately narrow: a span that might be a word, a
 * product, a global or a keyword is not a candidate, so a valid reference is never flagged.
 */
import { SPAN_MARK, inlineLinkDestinations, proseLines } from '../references.js';

export interface SymbolCandidate {
  /** The identifier, without call parentheses. */
  name: string;
  /** 1-based line of the code span. */
  line: number;
  /**
   * JS/TS paths named on the same line, as written: code spans (`src/config.ts`) and inline
   * link destinations (`[config](src/config.ts)`, valid links only), in order, without
   * duplicates. One array per line, shared by the line's candidates: do not mutate.
   */
  paths: readonly string[];
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
/** `name()` or `name(args)`, no nested parentheses. */
const CALL = /^([A-Za-z_$][\w$]*)\([^()]*\)$/;
/** An underscore between two letters or digits: `snake_case`, `SCREAMING_CASE`. */
const SNAKE = /[A-Za-z0-9]_[A-Za-z0-9]/;
/** A relative JS/TS path (`src/config.ts`, `./a.mjs`); not a URL, flag or absolute path. */
const JS_PATH = /^(?:\.{1,2}\/)*[\w@-][\w@.-]*(?:\/[\w@.-]+)*\.(?:[cm]?[jt]s|[jt]sx)$/;
/** An uppercase letter followed by a lowercase one: one hump of a camelCase or PascalCase word. */
const HUMP = /[A-Z][a-z]/g;

/** `loadConfig`, `getHTTPResponse`; not `parseURL` or `macOS` (no hump with lowercase after it). */
function isCamelCase(name: string): boolean {
  return /^[a-z][A-Za-z0-9]*$/.test(name) && /[A-Z][a-z]/.test(name);
}

/** `ParsedFile`, `XMLHttpRequest`; not `Config` (one hump: a word, a type or a class). */
function isPascalCase(name: string): boolean {
  return /^[A-Z][A-Za-z0-9]*$/.test(name) && (name.match(HUMP)?.length ?? 0) >= 2;
}

/** Reserved words and keywords: `import()` or `super()` name no symbol. */
const KEYWORDS = new Set(
  (
    'await break case catch class const continue debugger default delete do else enum export ' +
    'extends false finally for function if import in instanceof let new null return static super ' +
    'switch this throw true try typeof var void while with yield async of get set implements ' +
    'interface package private protected public declare readonly keyof infer satisfies asserts ' +
    'abstract override namespace module require type unique accessor'
  ).split(' '),
);

/** Globals of other runtimes and test runners, and TypeScript's built-in types. */
const KNOWN_ELSEWHERE = new Set(
  // test runners
  (
    'describe it test expect beforeEach afterEach beforeAll afterAll vi jest suite bench ' +
    'expectTypeOf assertType ' +
    // test-runner APIs and config options (Vitest, Jest)
    'spyOn requireActual importActual requireMock importMock doMock doUnmock hoisted ' +
    'restoreMocks clearMocks resetMocks mockReset restoreAllMocks clearAllMocks resetAllMocks ' +
    'useFakeTimers useRealTimers advanceTimersByTime advanceTimersToNextTimer runAllTimers ' +
    'runOnlyPendingTimers setSystemTime stubGlobal stubEnv unstubAllGlobals unstubAllEnvs ' +
    'waitFor waitUntil mockImplementation mockImplementationOnce mockReturnValue ' +
    'mockReturnValueOnce mockResolvedValue mockResolvedValueOnce mockRejectedValue ' +
    'mockRejectedValueOnce mockClear mockRestore mockName lastCalledWith nthCalledWith ' +
    'lastReturnedWith nthReturnedWith userEvent ' +
    // React hooks
    'useState useEffect useMemo useCallback useRef useContext useReducer useLayoutEffect useId ' +
    'useTransition useDeferredValue useSyncExternalStore useImperativeHandle useInsertionEffect ' +
    'useOptimistic useActionState useFormStatus ' +
    // browsers and CommonJS
    'window document navigator location history localStorage sessionStorage indexedDB ' +
    'requestAnimationFrame cancelAnimationFrame requestIdleCallback cancelIdleCallback ' +
    'getComputedStyle matchMedia alert confirm prompt addEventListener removeEventListener ' +
    'dispatchEvent customElements IntersectionObserver ResizeObserver MutationObserver ' +
    'PerformanceObserver XMLHttpRequest DocumentFragment ShadowRoot __dirname __filename ' +
    // TypeScript built-in types
    'Partial Required Readonly Record Pick Omit Exclude Extract NonNullable Parameters ' +
    'ConstructorParameters ReturnType InstanceType ThisParameterType OmitThisParameter ThisType ' +
    'Awaited Uppercase Lowercase Capitalize Uncapitalize NoInfer ReadonlyArray ReadonlyMap ' +
    'ReadonlySet PropertyKey ArrayLike PromiseLike TemplateStringsArray PropertyDescriptor'
  ).split(' '),
);

/** Product and naming-convention words shaped like code symbols. */
const PRODUCT_WORDS = new Set(
  (
    'TypeScript JavaScript CoffeeScript ActionScript GitHub GitLab BitBucket PowerShell YouTube ' +
    'LinkedIn WordPress PayPal DevTools DevOps OpenAI WebStorm IntelliJ CircleCI JetBrains ' +
    'PlayStation StackOverflow CloudFlare DigitalOcean SourceGraph SonarQube PlanetScale FaceBook ' +
    'WhatsApp TikTok LaTeX MacBook OneDrive SharePoint SoundCloud NodeJs NextJs NuxtJs VueJs ' +
    'iPhone iPad iPod iCloud iTunes iMac eBay camelCase PascalCase CamelCase lowerCamelCase ' +
    'UpperCamelCase kebabCase snakeCase titleCase'
  ).split(' '),
);

/**
 * Test-runner matchers (`toEqual`, `toHaveBeenCalledWith`, `toMatchTypeOf`) and Testing Library
 * queries (`getByRole`, `findAllByText`). A repo helper such as `toCamelCase` is still a candidate.
 */
const LIBRARY_PATTERN =
  /^to(?:Be|Have|Match|Throw|Equal|StrictEqual|Contain|Return|Satisfy|Extend|Resolve|Reject)(?:[A-Z]|$)|^(?:get|find|query)(?:All)?By[A-Z]/;

/** Methods and statics of the built-in objects: `forEach()`, `toUpperCase()`, `fromEntries()`. */
const BUILTIN_MEMBERS: ReadonlySet<string> = (() => {
  const out = new Set<string>();
  const owners: object[] = [Object, Array, String, Number, Promise, Map, Set, JSON, Math, Reflect];
  owners.push(...owners.map((o) => (o as { prototype?: object }).prototype ?? {}));
  owners.push(Function.prototype, Date.prototype, RegExp.prototype, WeakMap.prototype);
  for (const o of owners) for (const k of Object.getOwnPropertyNames(o)) out.add(k);
  return out;
})();

/**
 * Whether `name` is something other than the repo's own symbol: a keyword, a global of this
 * Node (`fetch`, `structuredClone`; a newer Node can only add globals, so only remove findings),
 * a browser or test global, a test-runner or React API, a built-in method or type, or a product
 * name.
 */
function knownElsewhere(name: string): boolean {
  return (
    KEYWORDS.has(name) ||
    KNOWN_ELSEWHERE.has(name) ||
    PRODUCT_WORDS.has(name) ||
    BUILTIN_MEMBERS.has(name) ||
    LIBRARY_PATTERN.test(name) ||
    name in globalThis
  );
}

/** The symbol a code span's whole content names, or undefined when it is not clearly one. */
export function symbolName(content: string): string | undefined {
  const call = CALL.exec(content);
  let name: string;
  // `get_user()` is snake_case: never a candidate (spec §6), call or not.
  if (call) {
    if (SNAKE.test(call[1]!)) return undefined;
    name = call[1]!;
  } else if (IDENTIFIER.test(content) && (isCamelCase(content) || isPascalCase(content))) {
    name = content;
  } else return undefined;
  return knownElsewhere(name) ? undefined : name;
}

/**
 * Symbol candidates in a markdown text, in order. Only code spans opened and closed by a single
 * backtick on one line, outside fenced code, are read: `proseLines` marks exactly those, so a
 * backtick inside a double-backtick span is content, never a delimiter. Linear in the input.
 */
export function symbolCandidates(text: string): SymbolCandidate[] {
  const lines = text.split(/\r?\n/);
  const out: SymbolCandidate[] = [];
  proseLines(text, true).forEach((marked, n) => {
    if (!marked.includes(SPAN_MARK)) return;
    const line = lines[n]!;
    const spans: string[] = [];
    for (let at = marked.indexOf(SPAN_MARK); at !== -1;) {
      const end = marked.indexOf(SPAN_MARK, at + 1);
      spans.push(line.slice(at + 1, end));
      at = marked.indexOf(SPAN_MARK, end + 1);
    }
    const names = spans.map(symbolName).filter((x): x is string => x !== undefined);
    if (names.length === 0) return;
    const found = new Set(spans.filter((c) => JS_PATH.test(c)));
    // Valid inline links only (Copilot round 2): `\[x](a.ts)` is escaped prose, not a link.
    for (const dest of inlineLinkDestinations(marked)) {
      const path = dest.split('#')[0]!.split('?')[0]!;
      if (JS_PATH.test(path)) found.add(path);
    }
    // One array per line, shared: many names and many paths on a line stay linear.
    const paths: readonly string[] = [...found];
    for (const name of names) out.push({ name, line: n + 1, paths });
  });
  return out;
}
