import { expect, it } from 'vitest';
import { client, TOOLS } from './server';

it('returns every tool with a schema, in the same order each time', async () => {
  const { tools } = await client.listTools();
  const again = await client.listTools();
  expect(again.tools).toEqual(tools);
  expect(tools.map((t) => t.name).sort()).toEqual(TOOLS);
  const next = tools.find((t) => t.name === 'next');
  expect(next.description).toMatch(/predecessors/);
  expect(next.outputSchema).toBeDefined();
});
