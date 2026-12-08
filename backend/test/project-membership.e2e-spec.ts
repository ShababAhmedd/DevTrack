import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { loginAs, SEED_USERS } from './utils/auth.js';
import { testDb } from './utils/db.js';
import { createTestApp } from './utils/test-app.js';

// AGL-34.4: whose project (BR-03) and ID tampering (NFR-SEC-04).
// Which role may call what is tested in role-matrix.e2e-spec.ts.
//
// BR-03: someone who is not in a project gets 404 (not 403) on the project
// and on everything inside it, so they cannot even tell that it exists.
// NFR-SEC-04: putting another project's id in a URL or body is refused and
// changes nothing.
//
// TODO(AGL-11): the paths in RULES are a guess from the SRS. When AGL-11 is on
// master, make each path match the real route. A row whose route is not in
// the app yet is skipped, so it can never pass by accident (a missing route
// also answers 404).

const PREFIX = 'membership-';
const emailOf = (name: string) => `${PREFIX}${name}@devtrack.test`;

// A = the project under test. B = another project.
const USERS = {
  managerA: 'PROJECT_MANAGER', // manages project A
  memberA: 'TEAM_MEMBER', // in project A
  managerB: 'PROJECT_MANAGER', // manages project B, not in A
  memberB: 'TEAM_MEMBER', // in project B, not in A
} as const;
type UserName = keyof typeof USERS;

// The people outside project A. Both must get 404 on all of A.
const OUTSIDERS = ['managerB', 'memberB'] as const;

// An id that no row has.
const UNKNOWN_ID = '999999999999';

// Test data ids, filled in beforeAll.
const ids = {
  users: {} as Record<UserName, string>,
  projectA: '',
  projectB: '',
  issueA: '',
  issueB: '',
  sprintA: '',
  sprintB: '',
};

// The ids that go into a path. "unknown" puts UNKNOWN_ID everywhere.
type Ids = { project: string; issue: string; sprint: string };
const idsOfA = (): Ids => ({
  project: ids.projectA,
  issue: ids.issueA,
  sprint: ids.sprintA,
});
const unknownIds = (): Ids => ({
  project: UNKNOWN_ID,
  issue: UNKNOWN_ID,
  sprint: UNKNOWN_ID,
});

interface Rule {
  tc: string;
  route: string; // "METHOD /path" exactly as Nest lists it
  body?: () => object;
}

// One row per project-scoped endpoint. The route keeps the Nest ":param"
// names, so it can be matched with the app's own route list.
const RULES: Rule[] = [
  { tc: '01', route: 'GET /projects/:projectId' },
  {
    tc: '02',
    route: 'PATCH /projects/:projectId',
    body: () => ({ name: 'Changed by an outsider' }),
  },
  { tc: '03', route: 'GET /projects/:projectId/members' },
  {
    tc: '04',
    route: 'POST /projects/:projectId/members',
    body: () => ({ userId: ids.users.memberB }),
  },
  { tc: '05', route: 'GET /projects/:projectId/issues' },
  {
    tc: '06',
    route: 'POST /projects/:projectId/issues',
    body: () => ({ type: 'TASK', title: 'Made by an outsider' }),
  },
  { tc: '07', route: 'GET /projects/:projectId/issues/:issueId' },
  {
    tc: '08',
    route: 'PATCH /projects/:projectId/issues/:issueId',
    body: () => ({ title: 'Changed by an outsider' }),
  },
  { tc: '09', route: 'GET /projects/:projectId/issues/:issueId/comments' },
  {
    tc: '10',
    route: 'POST /projects/:projectId/issues/:issueId/comments',
    body: () => ({ body: 'Written by an outsider' }),
  },
  { tc: '11', route: 'GET /projects/:projectId/sprints' },
  {
    tc: '12',
    route: 'POST /projects/:projectId/sprints',
    body: () => ({ name: 'Outsider sprint', startDate: '2027-01-04' }),
  },
  {
    tc: '13',
    route: 'PATCH /projects/:projectId/sprints/:sprintId',
    body: () => ({ goal: 'Changed by an outsider' }),
  },
  {
    tc: '14',
    route: 'POST /projects/:projectId/sprints/:sprintId/issues',
    body: () => ({ issueId: ids.issueA }),
  },
];

// A route is "project-scoped" if it has one of these in its path.
// The guard test (TC-30) makes every such route have a row in RULES.
const SCOPED = /\/projects\/|\/issues\b|\/sprints\b|\/comments\b/;

// Puts the ids into a route path: ":projectId" -> "12", and so on.
function fill(path: string, to: Ids): string {
  return path
    .replace(':projectId', to.project)
    .replace(':issueId', to.issue)
    .replace(':sprintId', to.sprint);
}

describe('Project membership and ID tampering (e2e)', () => {
  let app: INestApplication<App>;
  const tokens = {} as Record<UserName, string>;
  let routes: string[] = [];

  const db = () => testDb(app);

  function send(caller: UserName, route: string, path: string, body?: object) {
    const verb = route.split(' ')[0].toLowerCase() as
      'get' | 'post' | 'patch' | 'put' | 'delete';
    return request(app.getHttpServer())
      [verb](path)
      .set('Authorization', `Bearer ${tokens[caller]}`)
      .send(body);
  }

  const answer = (res: request.Response) => ({
    status: res.status,
    code: (res.body as { code?: string }).code,
  });

  // Every route of the app, as "METHOD /path".
  function appRoutes(): string[] {
    const { router } = app.getHttpAdapter().getInstance() as {
      router: {
        stack: {
          route?: { path: string; methods: Record<string, boolean> };
        }[];
      };
    };
    return router.stack.flatMap(({ route }) =>
      Object.keys(route?.methods ?? {}).map(
        (method) => `${method.toUpperCase()} ${route?.path}`,
      ),
    );
  }

  // Everything stored for one project. Compared before and after a call
  // to show the call changed nothing.
  async function snapshot(projectId: string) {
    const q = (sql: string) => db().query(sql, [projectId]);
    return {
      project: await q('SELECT * FROM projects WHERE id = $1'),
      members: await q(
        'SELECT user_id FROM project_members WHERE project_id = $1 ORDER BY user_id',
      ),
      issues: await q('SELECT * FROM issues WHERE project_id = $1 ORDER BY id'),
      sprints: await q(
        'SELECT * FROM sprints WHERE project_id = $1 ORDER BY id',
      ),
      sprintIssues: await q(
        `SELECT si.sprint_id, si.issue_id, si.is_open, si.removed_at
           FROM sprint_issues si JOIN sprints s ON s.id = si.sprint_id
          WHERE s.project_id = $1 ORDER BY 1, 2`,
      ),
      comments: await q(
        `SELECT c.* FROM comments c JOIN issues i ON i.id = c.issue_id
          WHERE i.project_id = $1 ORDER BY c.id`,
      ),
    };
  }

  // Removes this file's projects and users. Rows in "activities" can never be
  // deleted (the app role has no DELETE on it), so a project or user that has
  // activities is kept and only archived. Each run makes new projects anyway.
  async function removeTestData() {
    const projects = `(SELECT id FROM projects WHERE name LIKE '${PREFIX}%')`;
    const issues = `(SELECT id FROM issues WHERE project_id IN ${projects})`;
    const steps = [
      `DELETE FROM comments WHERE issue_id IN ${issues}`,
      `DELETE FROM issue_links WHERE bug_id IN ${issues} OR story_id IN ${issues}`,
      `DELETE FROM bug_details WHERE issue_id IN ${issues}`,
      `DELETE FROM sprint_issues WHERE issue_id IN ${issues}`,
      `DELETE FROM sprints WHERE project_id IN ${projects}`,
      `DELETE FROM issues WHERE project_id IN ${projects}`,
      `DELETE FROM project_members WHERE project_id IN ${projects}`,
    ];
    for (const sql of steps) {
      await db().query(sql);
    }
    try {
      await db().query(`DELETE FROM projects WHERE name LIKE '${PREFIX}%'`);
    } catch {
      await db().query(
        `UPDATE projects SET is_archived = TRUE WHERE name LIKE '${PREFIX}%'`,
      );
    }
    const users = `(SELECT id FROM users WHERE email LIKE '${PREFIX}%')`;
    await db().query(`DELETE FROM refresh_tokens WHERE user_id IN ${users}`);
    await db().query(`DELETE FROM sessions WHERE user_id IN ${users}`);
    try {
      await db().query(`DELETE FROM users WHERE email LIKE '${PREFIX}%'`);
    } catch {
      // Kept because of activities; beforeAll reuses them.
    }
  }

  // A new random key per run, so a kept (archived) project never clashes.
  const newKey = () =>
    'M' +
    Array.from({ length: 6 }, () =>
      String.fromCharCode(65 + Math.floor(Math.random() * 26)),
    ).join('');

  async function makeProject(name: string, manager: UserName) {
    const rows = await db().query<{ id: string }>(
      `INSERT INTO projects (key, name, start_date, end_date, manager_id)
       VALUES ($1, $2, DATE '2027-01-04', DATE '2027-06-30', $3)
       RETURNING id`,
      [newKey(), `${PREFIX}${name}`, ids.users[manager]],
    );
    return rows[0].id;
  }

  async function addMembers(projectId: string, users: UserName[]) {
    for (const user of users) {
      await db().query(
        'INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)',
        [projectId, ids.users[user]],
      );
    }
  }

  async function makeIssue(projectId: string, reporter: UserName) {
    const rows = await db().query<{ id: string }>(
      `INSERT INTO issues (project_id, number, type, title, reporter_id, backlog_rank)
       VALUES ($1, 1, 'TASK', 'Membership test issue', $2, 1)
       RETURNING id`,
      [projectId, ids.users[reporter]],
    );
    await db().query(
      'UPDATE projects SET next_issue_number = 2 WHERE id = $1',
      [projectId],
    );
    return rows[0].id;
  }

  async function makeSprint(projectId: string) {
    const rows = await db().query<{ id: string }>(
      `INSERT INTO sprints (project_id, name, start_date, end_date)
       VALUES ($1, 'Membership sprint', DATE '2027-01-04', DATE '2027-01-17')
       RETURNING id`,
      [projectId],
    );
    return rows[0].id;
  }

  beforeAll(async () => {
    app = await createTestApp();
    routes = appRoutes();
    await removeTestData(); // left over if an earlier run was stopped

    // Same password as the seed users, no password change at first login.
    // ON CONFLICT: a user kept by an earlier run is reused.
    for (const name of Object.keys(USERS) as UserName[]) {
      const rows = await db().query<{ id: string }>(
        `INSERT INTO users (full_name, email, role, password_hash, must_reset_pw)
         SELECT $1, $2, $3::system_role, password_hash, FALSE
           FROM users WHERE email = $4
         ON CONFLICT (email) DO UPDATE
           SET role = EXCLUDED.role, is_active = TRUE, must_reset_pw = FALSE,
               password_hash = EXCLUDED.password_hash
         RETURNING id`,
        [`Membership ${name}`, emailOf(name), USERS[name], SEED_USERS.admin],
      );
      ids.users[name] = rows[0].id;
    }

    ids.projectA = await makeProject('A', 'managerA');
    ids.projectB = await makeProject('B', 'managerB');
    await addMembers(ids.projectA, ['managerA', 'memberA']);
    await addMembers(ids.projectB, ['managerB', 'memberB']);
    ids.issueA = await makeIssue(ids.projectA, 'managerA');
    ids.issueB = await makeIssue(ids.projectB, 'managerB');
    ids.sprintA = await makeSprint(ids.projectA);
    ids.sprintB = await makeSprint(ids.projectB);

    // 4 of the 10 logins allowed per minute.
    for (const name of Object.keys(USERS) as UserName[]) {
      tokens[name] = (await loginAs(app, emailOf(name))).accessToken;
    }
  });

  afterAll(async () => {
    if (app) {
      await removeTestData();
      await app.close();
    }
  });

  // ---- BR-03: an outsider gets 404 on all of project A ----

  const OUTSIDER_CALLS = RULES.flatMap((rule) =>
    OUTSIDERS.map((caller) => [rule.tc, rule.route, caller, rule] as const),
  );

  test.for(OUTSIDER_CALLS)(
    'TC-AGL-34.4-%s: %s as %s (not in the project) is 404 and changes nothing',
    async ([, route, caller, rule], ctx) => {
      ctx.skip(!routes.includes(route), 'route not in the app yet (AGL-11)');
      const path = route.split(' ')[1];

      const before = await snapshot(ids.projectA);
      const res = await send(
        caller,
        route,
        fill(path, idsOfA()),
        rule.body?.(),
      );

      expect(answer(res).status).toBe(404);
      expect(await snapshot(ids.projectA)).toEqual(before);

      // Same answer as for ids that do not exist: nothing leaks.
      const unknown = await send(
        caller,
        route,
        fill(path, unknownIds()),
        rule.body?.(),
      );
      expect(answer(res)).toEqual(answer(unknown));
    },
  );

  // Shows the 404 above comes from the membership check, not from a broken
  // route: the manager of project A is let in on the same call.
  test.for(RULES.map((rule) => [rule.tc, rule.route, rule] as const))(
    'TC-AGL-34.4-%s: %s as the manager of the project is not 404',
    async ([, route, rule], ctx) => {
      ctx.skip(!routes.includes(route), 'route not in the app yet (AGL-11)');
      const path = route.split(' ')[1];

      const res = await send(
        'managerA',
        route,
        fill(path, idsOfA()),
        rule.body?.(),
      );

      expect(res.status, JSON.stringify(res.body)).not.toBe(404);
      expect(res.status, JSON.stringify(res.body)).not.toBe(403);
    },
  );

  // ---- NFR-SEC-04: another project's id in a URL or body ----
  // The caller is the manager of A, so the role check always passes.
  // Only the mixed-up id can make the call fail.

  interface Tamper {
    tc: string;
    what: string;
    route: string;
    path: () => string;
    body?: () => object;
    // "refused": the answer must be 404.
    // "ignored": the field is not an input (ValidationPipe whitelist drops it),
    // so the call may succeed, but it must not move anything into project B.
    expect: 'refused' | 'ignored';
  }

  const TAMPERS: Tamper[] = [
    {
      tc: '20',
      what: "B's issue under A's URL (read)",
      route: 'GET /projects/:projectId/issues/:issueId',
      path: () => `/projects/${ids.projectA}/issues/${ids.issueB}`,
      expect: 'refused',
    },
    {
      tc: '21',
      what: "B's issue under A's URL (edit)",
      route: 'PATCH /projects/:projectId/issues/:issueId',
      path: () => `/projects/${ids.projectA}/issues/${ids.issueB}`,
      body: () => ({ title: 'Tampered' }),
      expect: 'refused',
    },
    {
      tc: '22',
      what: "a comment on B's issue under A's URL",
      route: 'POST /projects/:projectId/issues/:issueId/comments',
      path: () => `/projects/${ids.projectA}/issues/${ids.issueB}/comments`,
      body: () => ({ body: 'Tampered' }),
      expect: 'refused',
    },
    {
      tc: '23',
      what: "B's sprint under A's URL (edit)",
      route: 'PATCH /projects/:projectId/sprints/:sprintId',
      path: () => `/projects/${ids.projectA}/sprints/${ids.sprintB}`,
      body: () => ({ goal: 'Tampered' }),
      expect: 'refused',
    },
    {
      tc: '24',
      what: "B's issue in the body, added to A's sprint",
      route: 'POST /projects/:projectId/sprints/:sprintId/issues',
      path: () => `/projects/${ids.projectA}/sprints/${ids.sprintA}/issues`,
      body: () => ({ issueId: ids.issueB }),
      expect: 'refused',
    },
    {
      tc: '25',
      what: "A's issue added to B's sprint under A's URL",
      route: 'POST /projects/:projectId/sprints/:sprintId/issues',
      path: () => `/projects/${ids.projectA}/sprints/${ids.sprintB}/issues`,
      body: () => ({ issueId: ids.issueA }),
      expect: 'refused',
    },
    {
      tc: '26',
      what: 'projectId of B in the body of a new issue in A',
      route: 'POST /projects/:projectId/issues',
      path: () => `/projects/${ids.projectA}/issues`,
      body: () => ({
        type: 'TASK',
        title: 'Tampered',
        projectId: ids.projectB,
      }),
      expect: 'ignored',
    },
    {
      tc: '27',
      what: "projectId of B in the body of an edit of A's issue",
      route: 'PATCH /projects/:projectId/issues/:issueId',
      path: () => `/projects/${ids.projectA}/issues/${ids.issueA}`,
      body: () => ({ title: 'Edited', projectId: ids.projectB }),
      expect: 'ignored',
    },
  ];

  test.for(TAMPERS.map((t) => [t.tc, t.what, t] as const))(
    'TC-AGL-34.4-%s: %s is refused and changes nothing in project B',
    async ([, , t], ctx) => {
      ctx.skip(!routes.includes(t.route), 'route not in the app yet (AGL-11)');

      const before = await snapshot(ids.projectB);
      const issueABefore = await db().query(
        'SELECT project_id FROM issues WHERE id = $1',
        [ids.issueA],
      );
      const res = await send('managerA', t.route, t.path(), t.body?.());

      if (t.expect === 'refused') {
        expect(res.status, JSON.stringify(res.body)).toBe(404);
      }
      expect(await snapshot(ids.projectB)).toEqual(before);
      // A's issue is still in project A.
      expect(
        await db().query('SELECT project_id FROM issues WHERE id = $1', [
          ids.issueA,
        ]),
      ).toEqual(issueABefore);
    },
  );

  // ---- Guard: a new project-scoped endpoint fails CI until it has a rule ----

  it('TC-AGL-34.4-30: every project-scoped endpoint of the app has a rule', () => {
    const scoped = routes.filter((r) => SCOPED.test(r.split(' ')[1]));
    const covered = RULES.map((rule) => rule.route);

    expect(scoped.filter((r) => !covered.includes(r)).sort()).toEqual([]);
  });
});
