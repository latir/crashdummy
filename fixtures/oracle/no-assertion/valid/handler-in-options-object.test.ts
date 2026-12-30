import { test } from 'vitest';
import { stream } from './subject.js';

test('checks a job handed to a call inside an options object', async () => {
  await new Promise<void>((resolve) => {
    stream({
      handler: (job: { id: number }) => {
        expect(job.id).toBe(1);
        resolve();
      },
    });
  });
});
