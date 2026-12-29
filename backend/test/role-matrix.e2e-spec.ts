import { METHODS } from 'node:http';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { loginAs, SEED_PASSWORD, SEED_USERS } from './utils/auth.js';
import { testDb } from './utils/db.js';
import { createTestApp } from './utils/test-app.js';

// AGL-34.3: who may call which endpoint, and on whose data (SRS §1.3, §5.3,
// NFR-SEC-03). Tokens, sessions and login are tested in the auth-*.e2e-spec.ts files.

// This file makes its own users, so the seed users never change.
const PREFIX = 'role-matrix-';
const USERS = {
  admin: 'ADMIN',
  manager: 'PROJECT_MANAGER',
  member: 'TEAM_MEMBER',
  passwordOwner: 'TEAM_MEMBER',
  otherAdmin: 'ADMIN',
  otherMember: 'TEAM_MEMBER',
} as const;
type UserName = keyof typeof USERS;

const ROLES = ['admin', 'manager', 'member'] as const;
type Caller = (typeof ROLES)[number] | 'nobody';

const emailOf = (name: string) => `${PREFIX}${name}@devtrack.test`;

interface Rule {
  tc: string;
  allowed: readonly Caller[];
  path?: () => string; // only when the path has an id
  body?: () => object;
  // Without it, an allowed caller must get a 2xx answer.
  allowedError?: { status: number; code: string };
}

// Written from SRS §1.3 and §5.3, not from the code. One row per endpoint.
const RULES: Record<string, Rule> = {
  'GET /api/v1/admin/users': { tc: '01', allowed: ['admin'] },
  'POST /api/v1/admin/users': {
    tc: '02',
    allowed: ['admin'],
    body: () => newUser('created'),
  },
  'PATCH /api/v1/admin/users/:id': {
    tc: '03',
    allowed: ['admin'],
    path: () => `/api/v1/admin/users/${ids.otherMember}`,
    body: () => ({ fullName: 'Edited by the matrix' }),
  },
  // FR-AUTH-03. The wrong current password keeps every password as it is:
  // this error shows that the caller got past the role check.
  'POST /api/v1/me/password': {
    tc: '04',
    allowed: ROLES,
    body: () => ({ currentPassword: 'Wrong1234', newPassword: 'NewPassw0rd' }),
    allowedError: { status: 400, code: 'CURRENT_PASSWORD_WRONG' },
  },
  // Not in the SRS. Same rule as its GET /me (role "Any"): who is signed in.
  'GET /api/v1/auth/me': { tc: '05', allowed: ROLES },
  // AGL-11.1, FR-PRJ-01: only a project manager or an admin creates a project.
  // Each call needs its own key, and the rows are removed in removeTestUsers().
  'POST /api/v1/projects': {
    tc: '12',
    allowed: ['admin', 'manager'],
    body: () => newProject(),
  },
  // FR-PRJ-04 / BR-03: every role may list; what each sees is tested in projects.service.spec.ts.
  'GET /api/v1/projects': { tc: '13', allowed: ROLES },
  // The project of beforeAll has all three roles as members, so each may open it.
  'GET /api/v1/projects/:key': {
    tc: '14',
    allowed: ROLES,
    path: () => `/api/v1/projects/${projectKey}`,
  },
  // AGL-11.2, FR-PRJ-02: only the project's manager or an admin edits. The member
  // of the same project is refused with 403 (by the service, not the role guard).
  'PATCH /api/v1/projects/:key': {
    tc: '15',
    allowed: ['admin', 'manager'],
    path: () => `/api/v1/projects/${projectKey}`,
    body: () => ({ description: 'Edited by the matrix' }),
  },
  // AGL-11.3, FR-PRJ-03: every member lists members.
  'GET /api/v1/projects/:key/members': {
    tc: '20',
    allowed: ROLES,
    path: () => `/api/v1/projects/${projectKey}/members`,
  },
  // AGL-12, FR-PRJ-03: the "add member" picker. Like adding itself, only the
  // project's manager or an admin; the member of the same project gets 403
  // from the service, not from the role guard.
  'GET /api/v1/projects/:key/member-candidates': {
    tc: '21',
    allowed: ['admin', 'manager'],
    path: () => `/api/v1/projects/${projectKey}/member-candidates`,
  },
  // AGL-16.1, FR-ISS-03: every member reads the backlog.
  'GET /api/v1/projects/:key/backlog': {
    tc: '22',
    allowed: ROLES,
    path: () => `/api/v1/projects/${projectKey}/backlog`,
  },
  // AGL-17.1, FR-SPR-05: every member reads the sprints.
  'GET /api/v1/projects/:key/sprints': {
    tc: '23',
    allowed: ROLES,
    path: () => `/api/v1/projects/${projectKey}/sprints`,
  },
};

// Endpoints without a row above, and where they are tested.
const TESTED_ELSEWHERE = [
  'GET /', // app
  'POST /api/v1/auth/login', // auth-login, auth-lockout, auth-rate-limit
  'POST /api/v1/auth/refresh', // auth-session
  'POST /api/v1/auth/logout', // auth-session
  'POST /api/v1/projects/:key/members', // projects-members
  'DELETE /api/v1/projects/:key/members/:userId', // projects-members
  // issues-create: every role, a non-member, an admin non-member and no token.
  // Kept out of RULES because each call leaves an issue and activity rows that
  // this file's clean-up cannot remove.
  'POST /api/v1/projects/:key/issues',
  // backlog: every role, a non-member, an admin non-member and no token. It
  // needs issues in the project, which this file does not make.
  'POST /api/v1/projects/:key/backlog/rank',
  // sprints: every role, a non-member, an admin non-member and no token. Each
  // write leaves activity rows that this file's clean-up cannot remove.
  'POST /api/v1/projects/:key/sprints',
  'GET /api/v1/sprints/:id',
  'POST /api/v1/sprints/:id/issues',
  'DELETE /api/v1/sprints/:id/issues/:key',
  'POST /api/v1/sprints/:id/start',
  'POST /api/v1/sprints/:id/close',
  // issues-view: every role, a non-member, an admin non-member and no token.
  'GET /api/v1/issues/:key',
  'GET /api/v1/issues/:key/activity',
  // issues-update: every role, a non-member, an admin non-member and no token.
  'PATCH /api/v1/issues/:key',
  // issues-view: 405 for every role (FR-ACT-02).
  'PATCH /api/v1/issues/:key/activity',
  'PATCH /api/v1/issues/:key/activity/:id',
  'DELETE /api/v1/issues/:key/activity',
  'DELETE /api/v1/issues/:key/activity/:id',
  'GET /api/v1/access-check/any', // auth-roles
  'GET /api/v1/access-check/manager', // auth-roles
  'GET /api/v1/access-check/admin', // auth-roles
];

const ids = {} as Record<UserName, string>;

// Letters only: a project key is 2-10 letters A-Z. "RM" + 6 random letters.
const randomKey = () =>
  'RM' +
  Array.from({ length: 6 }, () =>
    String.fromCharCode(65 + Math.floor(Math.random() * 26)),
  ).join('');
const newProject = () => ({
  name: 'Role Matrix project',
  key: randomKey(),
  startDate: '2026-11-02',
  endDate: '2027-01-22',
});
let projectKey = '';

const newUser = (name: string) => ({
  fullName: 'Role Matrix',
  email: emailOf(name),
  role: 'TEAM_MEMBER',
  temporaryPassword: 'Temp1234',
});

describe('Role and ownership matrix (e2e)', () => {
  let app: INestApplication<App>;
  const tokens: Partial<Record<Caller | 'passwordOwner', string>> = {};

  function send(
    caller: Caller | 'passwordOwner',
    method: string,
    path: string,
    body?: object,
  ) {
    const verb = method.toLowerCase() as 'get' | 'post' | 'patch';
    const req = request(app.getHttpServer())[verb](path);
    const token = tokens[caller];
    if (token) {
      req.set('Authorization', `Bearer ${token}`);
    }
    return req.send(body);
  }

  // What a caller who is not allowed must get (SRS §5.3 error table).
  function refusal(caller: Caller) {
    return caller === 'nobody'
      ? { status: 401, code: 'UNAUTHENTICATED' }
      : { status: 403, code: 'FORBIDDEN_ROLE' };
  }

  const answer = (res: request.Response) => ({
    status: res.status,
    code: (res.body as { code?: string }).code,
  });

  // Everything another person must not be able to change.
  async function account(name: UserName) {
    const rows = await testDb(app).query<{
      full_name: string;
      role: string;
      is_active: boolean;
      password_hash: string;
    }>(
      'SELECT full_name, role, is_active, password_hash FROM users WHERE id = $1',
      [ids[name]],
    );
    return rows[0];
  }

  async function removeTestUsers() {
    const mine = `(SELECT id FROM users WHERE email LIKE '${PREFIX}%')`;
    // Projects made by the test users (projects.manager_id points to users).
    const db = testDb(app);
    const theirs = `(SELECT id FROM projects WHERE manager_id IN ${mine})`;
    await db.query(`DELETE FROM project_members WHERE project_id IN ${theirs}`);
    await db.query(`DELETE FROM project_members WHERE user_id IN ${mine}`);
    await db.query(`DELETE FROM projects WHERE manager_id IN ${mine}`);
    await testDb(app).query(
      `DELETE FROM refresh_tokens WHERE user_id IN ${mine}`,
    );
    await testDb(app).query(`DELETE FROM sessions WHERE user_id IN ${mine}`);
    await testDb(app).query(`DELETE FROM users WHERE email LIKE '${PREFIX}%'`);
  }

  beforeAll(async () => {
    app = await createTestApp();
    await removeTestUsers(); // left over if an earlier run was stopped
    for (const name of Object.keys(USERS) as UserName[]) {
      // Same password as the seed users, and no password change at first login.
      const rows = await testDb(app).query<{ id: string }>(
        `INSERT INTO users (full_name, email, role, password_hash, must_reset_pw)
         SELECT $1, $2, $3::system_role, password_hash, FALSE
           FROM users WHERE email = $4
         RETURNING id`,
        [`Matrix ${name}`, emailOf(name), USERS[name], SEED_USERS.admin],
      );
      ids[name] = rows[0].id;
    }
    // A project where manager, member and admin are all members (GET /projects/:key).
    projectKey = randomKey();
    const project = await testDb(app).query<{ id: string }>(
      `INSERT INTO projects (key, name, start_date, end_date, manager_id)
       VALUES ($1, 'Role Matrix base', '2026-11-02', '2027-01-22', $2)
       RETURNING id`,
      [projectKey, ids.manager],
    );
    for (const name of ROLES) {
      await testDb(app).query(
        'INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)',
        [project[0].id, ids[name]],
      );
    }
    // 4 of the 10 logins allowed per minute.
    for (const name of [...ROLES, 'passwordOwner'] as const) {
      tokens[name] = (await loginAs(app, emailOf(name))).accessToken;
    }
  });

  afterAll(async () => {
    if (app) {
      await removeTestUsers();
      await app.close();
    }
  });

  const CALLS = Object.entries(RULES).flatMap(([route, rule]) =>
    [...ROLES, 'nobody' as const].map((caller) => {
      const result = rule.allowed.includes(caller) ? 'let in' : 'refused';
      return [rule.tc, route, caller, result, rule] as const;
    }),
  );

  it.each(CALLS)(
    'TC-AGL-34.3-%s: %s as %s is %s',
    async (_tc, route, caller, _result, rule) => {
      const [method, path] = route.split(' ');
      const res = await send(
        caller,
        method,
        rule.path?.() ?? path,
        rule.body?.(),
      );

      if (!rule.allowed.includes(caller)) {
        expect(answer(res)).toEqual(refusal(caller));
      } else if (rule.allowedError) {
        expect(answer(res)).toEqual(rule.allowedError);
      } else {
        expect(res.ok, `status ${res.status}`).toBe(true);
      }
    },
  );

  it.each(['manager', 'member', 'nobody'] as const)(
    'TC-AGL-34.3-06: a create refused for %s makes no user',
    async (caller) => {
      const body = newUser(`refused-${caller}`);
      const res = await send(caller, 'POST', '/api/v1/admin/users', body);

      expect(answer(res)).toEqual(refusal(caller));
      const rows = await testDb(app).query(
        'SELECT id FROM users WHERE email = $1',
        [body.email],
      );
      expect(rows).toEqual([]);
    },
  );

  it.each(
    (['manager', 'member', 'nobody'] as const).flatMap((caller) =>
      (['otherMember', 'otherAdmin'] as const).map(
        (target) => [target, caller] as const,
      ),
    ),
  )(
    'TC-AGL-34.3-07: an edit of %s refused for %s changes nothing',
    async (target, caller) => {
      const before = await account(target);
      const res = await send(
        caller,
        'PATCH',
        `/api/v1/admin/users/${ids[target]}`,
        {
          fullName: 'Changed',
          role: before.role === 'ADMIN' ? 'TEAM_MEMBER' : 'ADMIN',
          isActive: false,
        },
      );

      expect(answer(res)).toEqual(refusal(caller));
      expect(await account(target)).toEqual(before);
    },
  );

  it.each(['manager', 'member'] as const)(
    'TC-AGL-34.3-08: a %s cannot make themselves an admin',
    async (caller) => {
      const res = await send(
        caller,
        'PATCH',
        `/api/v1/admin/users/${ids[caller]}`,
        {
          role: 'ADMIN',
        },
      );

      expect(answer(res)).toEqual(refusal(caller));
      expect((await account(caller)).role).toBe(USERS[caller]);
    },
  );

  // Otherwise the answer would show which user ids exist.
  it.each(['manager', 'member'] as const)(
    'TC-AGL-34.3-09: a %s gets the same answer for a real and an unknown user id',
    async (caller) => {
      const body = { fullName: 'Changed' };
      const real = await send(
        caller,
        'PATCH',
        `/api/v1/admin/users/${ids.otherMember}`,
        body,
      );
      const unknown = await send(
        caller,
        'PATCH',
        '/api/v1/admin/users/999999999999',
        body,
      );

      expect(answer(real)).toEqual(refusal(caller));
      expect(answer(unknown)).toEqual(answer(real));
    },
  );

  // FR-AUTH-03: "my account stays mine".
  it("TC-AGL-34.3-10: a password change cannot reach another user's account", async () => {
    const otherBefore = await account('otherMember');
    const ownBefore = await account('passwordOwner');
    const res = await send('passwordOwner', 'POST', '/api/v1/me/password', {
      currentPassword: SEED_PASSWORD,
      newPassword: 'NewPassw0rd',
      id: ids.otherMember,
      userId: ids.otherMember,
      email: emailOf('otherMember'),
    });

    expect(res.ok, `status ${res.status}`).toBe(true);
    expect(await account('otherMember')).toEqual(otherBefore);
    expect((await account('passwordOwner')).password_hash).not.toBe(
      ownBefore.password_hash,
    );
  });

  // AGL-11.2, FR-PRJ-02, BR-14, BR-15. Each test makes its own project (as the
  // manager), so archiving one never changes the project of the other tests.
  // The rows are removed in removeTestUsers() with the rest of the manager's projects.
  async function ownProject() {
    const res = await send('manager', 'POST', '/api/v1/projects', newProject());
    expect(res.status, 'project not created').toBe(201);
    return (res.body as { key: string }).key;
  }
  const projectRow = async (key: string) =>
    (
      await testDb(app).query(
        `SELECT name, description, key, is_archived,
                to_char(start_date, 'YYYY-MM-DD') AS start_date,
                to_char(end_date, 'YYYY-MM-DD') AS end_date
           FROM projects WHERE key = $1`,
        [key],
      )
    )[0];

  it.each(['NEWKEY', 'ECOM'])(
    'TC-AGL-34.3-16: key %s in the body is 422 FIELD_IMMUTABLE and changes nothing',
    async (newKey) => {
      const key = await ownProject();
      const before = await projectRow(key);
      const res = await send('manager', 'PATCH', `/api/v1/projects/${key}`, {
        key: newKey === 'ECOM' ? key : newKey,
        name: 'Should not be saved',
      });

      expect(answer(res)).toEqual({ status: 422, code: 'FIELD_IMMUTABLE' });
      expect((res.body as { field?: string }).field).toBe('key');
      expect(await projectRow(key)).toEqual(before);
    },
  );

  it.each([
    [{ endDate: '2026-11-01' }, 'only endDate is before the saved startDate'],
    [{ startDate: '2027-02-01' }, 'only startDate is after the saved endDate'],
  ])(
    'TC-AGL-34.3-17: %j is 400 naming endDate (%s) and changes nothing',
    async (body, _why) => {
      const key = await ownProject();
      const before = await projectRow(key);
      const res = await send(
        'manager',
        'PATCH',
        `/api/v1/projects/${key}`,
        body,
      );

      expect(answer(res)).toEqual({ status: 400, code: 'VALIDATION_FAILED' });
      expect((res.body as { field?: string }).field).toBe('endDate');
      expect(await projectRow(key)).toEqual(before);
    },
  );

  it('TC-AGL-34.3-18: archive, then every edit is 409 PROJECT_ARCHIVED but reading still works', async () => {
    const key = await ownProject();
    const url = `/api/v1/projects/${key}`;

    const archived = await send('manager', 'PATCH', url, { isArchived: true });
    expect(archived.status).toBe(200);
    expect((archived.body as { isArchived: boolean }).isArchived).toBe(true);

    const before = await projectRow(key);
    for (const caller of ['manager', 'admin'] as const) {
      const res = await send(caller, 'PATCH', url, { name: 'Another' });
      expect(answer(res)).toEqual({ status: 409, code: 'PROJECT_ARCHIVED' });
    }
    expect(await projectRow(key)).toEqual(before);
    expect((await send('manager', 'GET', url)).status).toBe(200);
  });

  it('TC-AGL-34.3-19: isArchived false keeps an active project active, and a valid edit is saved', async () => {
    const key = await ownProject();
    const res = await send('manager', 'PATCH', `/api/v1/projects/${key}`, {
      name: ' Renamed ',
      isArchived: false,
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'Renamed', isArchived: false });
    expect(await projectRow(key)).toMatchObject({
      name: 'Renamed',
      is_archived: false,
      start_date: '2026-11-02',
      end_date: '2027-01-22',
    });
  });

  // "Every endpoint": a new endpoint fails here until it has a row in RULES.
  it('TC-AGL-34.3-11: every endpoint of the app has a rule', () => {
    const { router } = app.getHttpAdapter().getInstance() as {
      router: {
        stack: {
          route?: { path: string; methods: Record<string, boolean> };
        }[];
      };
    };
    // GET / is outside /api/v1, so Nest adds its 404 handler on / for every
    // HTTP method (POST / still gets a 404). That handler is not an endpoint.
    const answersEveryMethod = (methods: Record<string, boolean>) =>
      METHODS.every((method) => methods[method.toLowerCase()]);
    const endpoints = router.stack
      .filter(({ route }) => route && !answersEveryMethod(route.methods))
      .flatMap(({ route }) =>
        Object.keys(route?.methods ?? {}).map(
          (method) => `${method.toUpperCase()} ${route?.path}`,
        ),
      );

    expect(endpoints.sort()).toEqual(
      [...Object.keys(RULES), ...TESTED_ELSEWHERE].sort(),
    );
  });
});
