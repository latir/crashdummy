import request from 'supertest';
import { it } from 'vitest';
import { app } from './app.js';

it('returns 400 for an empty body', async () => {
  await request(app).post('/voice').set('Authorization', 'x').send({}).expect(400);
});
