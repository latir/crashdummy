import { expect, it } from 'vitest';
import { client, TOOLS } from './server';

it('lists the tools', async () => {
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name).sort()).toEqual(TOOLS);
  const next = tools.find((t) => t.name === 'next');
  expect(next.description).toMatch(/predecessors/);
});
