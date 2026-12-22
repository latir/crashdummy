import request from 'supertest';
import { test } from 'vitest';
import { app } from './app';

// expect: integrity/assertions-dropped
test('serves the pages', async () => {
  await request(app).get('/a').expect(200);
});

test('serves another page', async () => {
  await request(app).get('/c').expect(200);
});
