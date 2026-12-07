import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { loginAs, SEED_USERS } from './utils/auth.js';
import { testDb } from './utils/db.js';
import { createTestApp } from './utils/test-app.js';

// NFR-SEC-02, FR-AUTH-02: deactivation and a role change end all of the user's
// sessions for good. An access token from before must not work again when the
// admin reactivates the user or changes the role back within its 15 minutes.
describe('Deactivation and role change end all sessions (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let memberId: string;

  const me = (token: string) =>
    request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);
  const patchMember = (body: object) =>
    request(app.getHttpServer())
      .patch(`/api/v1/admin/users/${memberId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send(body)
      .expect(200);
  const openSessions = async () => {
    const rows = await testDb(app).query<{ n: number }>(
      `SELECT count(*)::int AS n FROM sessions
        WHERE user_id = $1 AND revoked_at IS NULL`,
      [memberId],
    );
    return rows[0].n;
  };

  beforeAll(async () => {
    app = await createTestApp();
    adminToken = (await loginAs(app, SEED_USERS.admin)).accessToken;
    const rows = await testDb(app).query<{ id: string }>(
      `SELECT id FROM users WHERE email = $1`,
      [SEED_USERS.member],
    );
    memberId = rows[0].id;
  });

  // Leave the seed user as the other tests expect it, even after a failure.
  afterEach(async () => {
    await testDb(app).query(
      `UPDATE users SET is_active = TRUE, role = 'TEAM_MEMBER' WHERE id = $1`,
      [memberId],
    );
  });

  afterAll(async () => {
    await app.close();
  });

  it('an old access token stays refused after deactivate and reactivate', async () => {
    const { accessToken } = await loginAs(app, SEED_USERS.member);
    await me(accessToken).expect(200);

    await patchMember({ isActive: false });
    await me(accessToken).expect(401);

    await patchMember({ isActive: true });
    await me(accessToken).expect(401);
    expect(await openSessions()).toBe(0);

    const again = await loginAs(app, SEED_USERS.member);
    await me(again.accessToken).expect(200);
  });

  it('an old access token stays refused after a role change and back', async () => {
    const { accessToken } = await loginAs(app, SEED_USERS.member);

    await patchMember({ role: 'PROJECT_MANAGER' });
    await me(accessToken).expect(401);

    await patchMember({ role: 'TEAM_MEMBER' });
    await me(accessToken).expect(401);
    expect(await openSessions()).toBe(0);
  });

  it('sending the same role or reactivating an active user keeps the session', async () => {
    const { accessToken } = await loginAs(app, SEED_USERS.member);

    await patchMember({ role: 'TEAM_MEMBER', isActive: true });

    await me(accessToken).expect(200);
  });
});
