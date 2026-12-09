import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { loginAs, SEED_USERS } from './utils/auth.js';
import { createTestApp } from './utils/test-app.js';

// AGL-11.1 review: the error body of POST /projects keeps every field of the error.
describe('Projects: key errors (e2e)', () => {
  let app: INestApplication<App>;
  let token: string;

  beforeAll(async () => {
    app = await createTestApp();
    token = (await loginAs(app, SEED_USERS.manager)).accessToken;
  });
  afterAll(async () => {
    await app?.close();
  });

  it.each(['E', 'ECOM-1', 'ECOMMERCE123', 'straße'])(
    'key %s returns 422 with field "key", a code and a requestId',
    async (key) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${token}`)
        .send({
          name: 'X',
          key,
          startDate: '2026-11-02',
          endDate: '2027-01-22',
        });

      expect(res.status).toBe(422);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.body).toMatchObject({
        status: 422,
        code: 'VALIDATION_FAILED',
        field: 'key',
      });
      expect((res.body as { requestId?: string }).requestId).toBeTruthy();
    },
  );
});
