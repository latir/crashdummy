import request from 'supertest';
import { test } from 'vitest';
import { app } from './app';

test('serves the pages', async () => {
  await request(app).get('/a').expect(200);
  await request(app).get('/b').expect(200);
});
