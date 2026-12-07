# A bounded Markdown and YAML subset, not real parsers

crashdummy docs reads frontmatter and Markdown references with its own small readers. Reviews of the discovery PR (#27, CD-28) kept finding Markdown and YAML edge cases those readers get wrong (escaped backticks, multi-line constructs, YAML features nobody uses in agent files), and each fix invited the next. Without a boundary, "correct" means "matches CommonMark and YAML 1.2", which hand-written readers never reach. So the spec now lists the **supported subset** exactly ([spec §3](../spec.md#supported-markdown-and-yaml-subset)). Input outside it degrades to unknown or absent, never to a crash or a finding by itself, and a review finding about it is declined unless it shows a crash, a non-deterministic result or a false positive on the dogfood set.

## Considered Options

- **(a) Specify the subset** (chosen): matches what agent files actually use, costs no dependencies, and turns open-ended edge cases into a yes/no check against the spec.
- **(b) Real parsers** (a CommonMark parser and a YAML library): correct by construction, but uses up to two of the five production dependencies (spec §10), adds startup time against the 300 ms budget, and a full parse is more than reference extraction needs.
- **(c) Leave as is**: every review round reopens the same class of findings, with no rule for when to stop.

## Consequences

- Reviewers and agents decline out-of-subset findings by linking the spec section instead of patching the readers.
- Growing the subset is a spec change first, then the reader and its tests.
- Some real Markdown (indented code, HTML comments, multi-line links) is read as prose, so a reference there can be followed. Accepted while the dogfood set shows no false positive; (b) stays open if it does.
- Readers must stay linear in input size; a regression test guards the code-span masking.
