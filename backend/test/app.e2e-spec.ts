import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { loginAs, SEED_PASSWORD, SEED_USERS } from './utils/auth.js';
import { createTestApp } from './utils/test-app.js';

// Smoke test for the API test framework (AGL-34.1):
// the app starts, talks to the test database, and login works end to end.
describe('API smoke (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET / is public and returns 200', () => {
    return request(app.getHttpServer()).get('/').expect(200);
  });

  it('POST /api/v1/auth/login with a seed user returns a token and a refresh cookie', async () => {
    const { accessToken, refreshCookie } = await loginAs(app, SEED_USERS.admin);

    expect(accessToken).toEqual(expect.any(String));
    expect(refreshCookie).toMatch(/^refresh_token=.+/);
  });

  it('GET /api/v1/auth/me works with the access token', async () => {
    const { accessToken } = await loginAs(app, SEED_USERS.member);

    const res = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(res.body).toMatchObject({ role: 'TEAM_MEMBER' });
  });

  it('GET /api/v1/auth/me without a token returns 401', () => {
    return request(app.getHttpServer()).get('/api/v1/auth/me').expect(401);
  });

  // SRS §5.3: the API lives under /api/v1 only, so it cannot clash with app pages.
  // Only GET / stays at the root.
  it.each([
    ['POST', '/'],
    ['POST', '/auth/login'],
    ['GET', '/auth/me'],
    ['GET', '/admin/users'],
    ['POST', '/me/password'],
  ])('%s %s without /api/v1 returns 404', async (method, path) => {
    const verb = method.toLowerCase() as 'get' | 'post';
    await request(app.getHttpServer())[verb](path).expect(404);
  });

  it('the refresh cookie is sent only to /api/v1/auth', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: SEED_USERS.admin, password: SEED_PASSWORD })
      .expect(200);

    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const refresh = cookies.find((c) => c.startsWith('refresh_token='));
    expect(refresh).toMatch(/; Path=\/api\/v1\/auth(;|$)/);
  });
});
