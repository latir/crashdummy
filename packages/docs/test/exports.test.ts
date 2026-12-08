import { describe, expect, test } from 'vitest';
import { listExports } from '../src/exports.js';

describe('listExports', () => {
  test('declarations, specifiers and default', () => {
    const source = [
      'export function run() {}',
      'export class Cart {}',
      'export const a = 1, { b, c: [d], ...rest } = obj;',
      'const local = 2;',
      "export { local as renamed, local as 'quoted name' };",
      'export default run;',
    ].join('\n');
    expect(listExports('src/index.ts', source)).toEqual([
      'Cart',
      'a',
      'b',
      'd',
      'default',
      'quoted name',
      'renamed',
      'rest',
      'run',
    ]);
  });

  test('type-only exports and namespaces count', () => {
    const source = [
      'export interface Options {}',
      'export type Format = "json";',
      'export enum Level { Low }',
      'export namespace Util {}',
      'type Hidden = 1;',
      'export type { Hidden };',
    ].join('\n');
    expect(listExports('src/types.ts', source)).toEqual([
      'Format',
      'Hidden',
      'Level',
      'Options',
      'Util',
    ]);
  });

  test('re-exports: a named namespace counts, a bare export * is not followed', () => {
    const source = "export * as helpers from './helpers';\nexport * from './more';\n";
    expect(listExports('src/index.ts', source)).toEqual(['helpers']);
  });

  test('a module without exports lists nothing', () => {
    expect(listExports('src/main.js', 'console.log(1);\n')).toEqual([]);
  });

  test('a syntax error is unknown, not an empty list', () => {
    expect(listExports('src/broken.ts', 'export const = 1;')).toBeUndefined();
  });
});
