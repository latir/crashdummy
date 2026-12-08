import { child, children, parseFile, str, type AstNode } from '@crashdummy/shared';

/** Names a binding pattern declares: `a`, `{ a, b: [c], ...d }`, `[a = 1]`. */
function bindingNames(node: AstNode | undefined): string[] {
  if (!node) return [];
  switch (node.type) {
    case 'Identifier':
      return [str(node, 'name') ?? ''];
    case 'ObjectPattern':
      return children(node, 'properties').flatMap((p) =>
        bindingNames(p.type === 'RestElement' ? child(p, 'argument') : child(p, 'value')),
      );
    case 'ArrayPattern':
      return children(node, 'elements').flatMap((e) => bindingNames(e));
    case 'AssignmentPattern':
      return bindingNames(child(node, 'left'));
    case 'RestElement':
      return bindingNames(child(node, 'argument'));
    default:
      return [];
  }
}

/** `a` or `'a'` in `export { x as a }`. */
function exportedName(node: AstNode | undefined): string | undefined {
  if (!node) return undefined;
  if (node.type === 'Literal' && typeof node['value'] === 'string') return node['value'];
  return str(node, 'name');
}

function declarationNames(decl: AstNode): string[] {
  if (decl.type === 'VariableDeclaration') {
    return children(decl, 'declarations').flatMap((d) => bindingNames(child(d, 'id')));
  }
  // functions, classes, interfaces, type aliases, enums, namespaces
  const id = child(decl, 'id');
  return id?.type === 'Identifier' ? bindingNames(id) : [];
}

/**
 * The names a parsed JS/TS module exports, sorted and without duplicates. Type-only exports
 * count: docs can name a type. A default export is `default`. `export * from './x'` adds
 * nothing, because its names live in another file that is not followed here.
 */
export function exportsOf(program: AstNode): string[] {
  const names = new Set<string>();
  for (const node of children(program, 'body')) {
    if (node.type === 'ExportNamedDeclaration') {
      const decl = child(node, 'declaration');
      if (decl) for (const name of declarationNames(decl)) names.add(name);
      for (const spec of children(node, 'specifiers')) {
        const name = exportedName(child(spec, 'exported'));
        if (name !== undefined) names.add(name);
      }
    } else if (node.type === 'ExportDefaultDeclaration' || node.type === 'TSExportAssignment') {
      names.add('default');
    } else if (node.type === 'ExportAllDeclaration') {
      const name = exportedName(child(node, 'exported'));
      if (name !== undefined) names.add(name);
    }
  }
  return [...names].sort();
}

/**
 * The names a JS/TS module exports (`exportsOf`), parsed from its source.
 *
 * Undefined when the file has a syntax error: its exports are unknown, not empty.
 */
export function listExports(path: string, source: string): string[] | undefined {
  const file = parseFile(path, source);
  if (file.errors.length > 0) return undefined;
  return exportsOf(file.program);
}
