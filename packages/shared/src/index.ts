/**
 * What crashdummy and crashdummy-docs share: the oxc-parser wrapper with the AST adapter and walk,
 * and the reporter plumbing. Nothing here knows about tests or docs.
 */
export {
  parseFile,
  type ParsedComment,
  type ParsedFile,
  type ParseDiagnostic,
} from './parse/oxc.js';
export { walk, type Handler, type Visitor, type WalkContext } from './parse/walk.js';
export {
  LineIndex,
  child,
  children,
  isFunction,
  isNode,
  isTsValueWrapper,
  isTypeOnly,
  memberPath,
  sourceText,
  staticNumber,
  staticString,
  str,
  unwrap,
  type AstNode,
} from './parse/ast.js';
export { REPORT_FORMATS, type ReportFormat } from './report/format.js';
export { painter, useColor, type Painter } from './report/color.js';
export { AGENT_MAX_LINES, capLines } from './report/agent.js';
export { stableJson } from './report/json.js';
