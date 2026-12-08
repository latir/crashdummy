/**
 * Inline-code identifiers in an agent file that clearly name a code symbol (spec §6,
 * `stale/missing-symbol`; §14 concern 5). Deliberately narrow: a span that might be a word, a
 * product, a global or a keyword is not a candidate, so a valid reference is never flagged.
 */
import { proseLines } from '../references.js';

export interface SymbolCandidate {
  /** The identifier, without call parentheses. */
  name: string;
  /** 1-based line of the code span. */
  line: number;
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
/** `name()` or `name(args)`, no nested parentheses. */
const CALL = /^([A-Za-z_$][\w$]*)\([^()]*\)$/;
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
  if (call) name = call[1]!;
  else if (IDENTIFIER.test(content) && (isCamelCase(content) || isPascalCase(content))) {
    name = content;
  } else return undefined;
  return knownElsewhere(name) ? undefined : name;
}

/**
 * Symbol candidates in a markdown text, in order. Only single-backtick code spans on one line
 * outside fenced code are read. Spans are located with `proseLines`, which masks every code
 * span and fence: a candidate is a range between two adjacent single backticks on a line that
 * `proseLines` blanked completely. Linear in the input.
 */
export function symbolCandidates(text: string): SymbolCandidate[] {
  const masked = proseLines(text);
  const lines = text.split(/\r?\n/);
  const out: SymbolCandidate[] = [];
  lines.forEach((line, n) => {
    if (!line.includes('`')) return;
    const blanked = masked[n] ?? '';
    // Backtick runs of length 1, in order.
    const ticks = [...line.matchAll(/`+/g)].filter((m) => m[0].length === 1).map((m) => m.index);
    for (let k = 0; k + 1 < ticks.length; k++) {
      const start = ticks[k]!;
      const end = ticks[k + 1]!;
      if (line[start + 1] === '`' || end <= start + 1 || blanked.length <= end) continue;
      if (!/^ *$/.test(blanked.slice(start, end + 1))) continue;
      const name = symbolName(line.slice(start + 1, end));
      if (name !== undefined) out.push({ name, line: n + 1 });
    }
  });
  return out;
}
