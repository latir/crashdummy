import { describe, expect, test } from 'vitest';
import { parseFile, walk, type AstNode } from '../src/index.js';

describe('parseFile', () => {
  test('parses TypeScript into ESTree-shaped nodes with 1-based comment lines', () => {
    const file = parseFile('a.ts', 'const a: number = 1;\n// note\nexport { a };\n');
    expect(file.errors).toEqual([]);
    expect(file.program.type).toBe('Program');
    expect(file.comments).toEqual([
      { type: 'Line', value: ' note', start: 21, end: 28, line: 2, endLine: 2 },
    ]);
  });

  test('reports syntax errors with a 1-based position', () => {
    const file = parseFile('a.ts', 'const = 1;');
    expect(file.errors.length).toBeGreaterThan(0);
    expect(file.errors[0]).toMatchObject({ line: 1 });
  });
});

describe('walk', () => {
  test('runs enter and exit handlers of every visitor in one pass, skipping types', () => {
    const file = parseFile('a.ts', 'type T = { x: string };\nfunction f(a: T) { return g(a); }\n');
    const seen: string[] = [];
    walk(
      file.program,
      [
        { CallExpression: (n: AstNode) => seen.push(`call@${n.start}`) },
        {
          FunctionDeclaration: () => seen.push('enter'),
          'FunctionDeclaration:exit': () => seen.push('exit'),
          TSTypeAliasDeclaration: () => seen.push('type'),
        },
      ],
      { path: 'a.ts', source: file.source, lines: file.lines },
    );
    expect(seen).toEqual(['enter', 'call@50', 'exit']);
  });
});
