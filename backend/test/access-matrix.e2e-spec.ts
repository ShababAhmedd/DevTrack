import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { loginAs, SEED_USERS } from './utils/auth.js';
import { testDb } from './utils/db.js';
import { createTestApp } from './utils/test-app.js';

// AGL-34.3: role access matrix for the real endpoints (AGL-08, SRS §1.3, §5.3).
// Every route is called by every role, and by nobody (no token).
// Ownership rules come later, with the project and issue endpoints.
type UserKey = keyof typeof SEED_USERS;
type Method = 'get' | 'post' | 'patch';

// Test users made by this file. afterAll deletes them.
const EMAIL_PREFIX = 'agl-34-3-';
const newEmail = () =>
  `${EMAIL_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}@devtrack.test`;
const newUserBody = () => ({
  fullName: 'Matrix Test User',
  email: newEmail(),
  role: 'TEAM_MEMBER',
  temporaryPassword: 'Temp1234',
});

// The user the PATCH rows try to rename (made in beforeAll).
let targetId = '';

interface Route {
  method: Method;
  path: () => string;
  body?: () => object;
}

const ROUTES = {
  'GET /admin/users': { method: 'get', path: () => '/admin/users' },
  'POST /admin/users': {
    method: 'post',
    path: () => '/admin/users',
    body: newUserBody,
  },
  'PATCH /admin/users/:id': {
    method: 'patch',
    path: () => `/admin/users/${targetId}`,
    body: () => ({ fullName: 'Renamed By Matrix' }),
  },
  'GET /auth/me': { method: 'get', path: () => '/auth/me' },
  // An empty body: 400 means the role got past the guard (guards run before validation).
  // We never change a seed user's password here.
  'POST /me/password': {
    method: 'post',
    path: () => '/me/password',
    body: () => ({}),
  },
} satisfies Record<string, Route>;

type RouteName = keyof typeof ROUTES;

// Who may call which route.
// 403 = wrong role. Any other number = allowed, and the answer the route gives.
const MATRIX: Array<
  [id: string, route: RouteName, user: UserKey, status: number]
> = [
  ['01', 'GET /admin/users', 'admin', 200],
  ['02', 'GET /admin/users', 'manager', 403],
  ['03', 'GET /admin/users', 'member', 403],
  ['04', 'POST /admin/users', 'admin', 201],
  ['05', 'POST /admin/users', 'manager', 403],
  ['06', 'POST /admin/users', 'member', 403],
  ['07', 'PATCH /admin/users/:id', 'admin', 200],
  ['08', 'PATCH /admin/users/:id', 'manager', 403],
  ['09', 'PATCH /admin/users/:id', 'member', 403],
  ['10', 'GET /auth/me', 'admin', 200],
  ['11', 'GET /auth/me', 'manager', 200],
  ['12', 'GET /auth/me', 'member', 200],
  ['13', 'POST /me/password', 'admin', 400],
  ['14', 'POST /me/password', 'manager', 400],
  ['15', 'POST /me/password', 'member', 400],
];

const FORBIDDEN_ROLE = {
  statusCode: 403,
  code: 'FORBIDDEN_ROLE',
  message: 'You do not have permission to do this.',
};

describe('Access matrix: roles on every endpoint (e2e)', () => {
  let app: INestApplication<App>;
  const tokens = {} as Record<UserKey, string>;

  // Sends the route's request, with a token if one is given.
  function call(route: RouteName, token?: string) {
    const r: Route = ROUTES[route];
    let req = request(app.getHttpServer())[r.method](r.path());
    if (token) {
      req = req.set('Authorization', `Bearer ${token}`);
    }
    return r.body ? req.send(r.body()) : req;
  }

  async function userCount(email: string): Promise<number> {
    const rows = await testDb(app).query<{ n: number }>(
      'SELECT count(*)::int AS n FROM users WHERE email = $1',
      [email],
    );
    return rows[0].n;
  }

  beforeAll(async () => {
    app = await createTestApp();
    // One login per user (3 of the 10 allowed per minute).
    for (const user of Object.keys(SEED_USERS) as UserKey[]) {
      tokens[user] = (await loginAs(app, SEED_USERS[user])).accessToken;
    }
    const res = await request(app.getHttpServer())
      .post('/admin/users')
      .set('Authorization', `Bearer ${tokens.admin}`)
      .send(newUserBody())
      .expect(201);
    targetId = (res.body as { id: string }).id;
  });

  afterAll(async () => {
    await testDb(app).query('DELETE FROM users WHERE email LIKE $1', [
      `${EMAIL_PREFIX}%`,
    ]);
    await app.close();
  });

  it.each(MATRIX)(
    'TC-AGL-34.3-%s: %s as %s returns %i',
    async (_id, route, user, status) => {
      const res = await call(route, tokens[user]).expect(status);

      if (status === 403) {
        expect(res.body).toEqual(FORBIDDEN_ROLE);
      }
      if (route === 'POST /me/password') {
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
    },
  );

  // A refused request must not change anything.
  it.each(['manager', 'member'] as const)(
    'TC-AGL-34.3-16: POST /admin/users as %s does not create the user',
    async (user) => {
      const body = newUserBody();
      await request(app.getHttpServer())
        .post('/admin/users')
        .set('Authorization', `Bearer ${tokens[user]}`)
        .send(body)
        .expect(403);

      expect(await userCount(body.email)).toBe(0);
    },
  );

  it.each(['manager', 'member'] as const)(
    'TC-AGL-34.3-17: PATCH /admin/users/:id as %s does not change the user',
    async (user) => {
      const before = await testDb(app).query<{ full_name: string }>(
        'SELECT full_name FROM users WHERE id = $1',
        [targetId],
      );
      await request(app.getHttpServer())
        .patch(`/admin/users/${targetId}`)
        .set('Authorization', `Bearer ${tokens[user]}`)
        .send({ fullName: `Changed by ${user}` })
        .expect(403);

      const after = await testDb(app).query<{ full_name: string }>(
        'SELECT full_name FROM users WHERE id = $1',
        [targetId],
      );
      expect(after[0].full_name).toBe(before[0].full_name);
    },
  );

  // No token: every route except login, refresh and logout needs one.
  it.each(Object.keys(ROUTES) as RouteName[])(
    'TC-AGL-34.3-18: %s without a token returns 401 UNAUTHENTICATED',
    async (route) => {
      const res = await call(route).expect(401);
      expect(res.body.code).toBe('UNAUTHENTICATED');
    },
  );
});
