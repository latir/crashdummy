import request from 'supertest';
import { it } from 'vitest';
import { app } from './app.js';

// expect: oracle/no-assertion
it('sends the request and checks nothing', async () => {
  await request(app).post('/voice').send({});
});
