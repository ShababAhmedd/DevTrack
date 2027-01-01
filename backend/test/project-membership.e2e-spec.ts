import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { loginAs, SEED_USERS } from './utils/auth.js';
import { createAdminDb, testDb, type AdminDb } from './utils/db.js';
import { createTestApp } from './utils/test-app.js';

// AGL-34.4: whose project (BR-03) and ID tampering (NFR-SEC-04).
// Which role may call what is tested in role-matrix.e2e-spec.ts.
//
// BR-03, FR-PRJ-04: someone who is not in a project gets 404 (not 403) on the
// project and on everything inside it, so they cannot even tell that it exists.
// The project manager and an admin (admins see every project) get the normal
// answer on the same calls.
// NFR-SEC-04: putting another project's id in a URL or body is refused and
// changes nothing.
//
// The project and member rows use the real AGL-11 routes (projects by key).
// A row whose route is not in the app yet is skipped, so it can never pass by
// accident (a missing route also answers 404). A skipped row is NOT verified.
//
// Row status after AGL-14 (AGL-14.5):
// - Real routes, running: 06 create issue, 07 view issue, 08 edit issue,
//   17 to 19 history, tamper rows 20, 21, 26 and 27 (AGL-14.1 to 14.3).
//   Sprints: 11, 12, 14, 34 to 37 and tamper rows 23 to 25 (AGL-17.1).
// - Still a guess, skipped until their story builds them:
//   05 issue list: the SRS route is GET /issues?project= (FR-ISS-06, search).
//   09, 10 and tamper 22 comments.
// TODO: when one of these routes is built, make its path match the real one.

const API = '/api/v1';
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

// The number of A's second backlog issue, for the rank rows. High, so that the
// issues the create rows make never reach it.
const RANKED = 900;

// An id and a project key that no row has.
const UNKNOWN_ID = '999999999999';
const UNKNOWN_KEY = 'ZZNOSUCH';

// Test data, filled in beforeAll.
const ids = {
  users: {} as Record<UserName, string>,
  projectA: '',
  projectB: '',
  keyA: '',
  keyB: '',
  issueA: '',
  issueB: '',
  sprintA: '',
  sprintB: '',
};

// The values that go into a path. "unknown" puts ids that do not exist everywhere.
type Ids = {
  key: string;
  issue: string;
  issueKey: string;
  sprint: string;
  user: string;
};
const idsOfA = (): Ids => ({
  key: ids.keyA,
  issue: ids.issueA,
  issueKey: `${ids.keyA}-1`, // makeIssue gives number 1
  sprint: ids.sprintA,
  user: ids.users.memberA,
});
const unknownIds = (): Ids => ({
  key: UNKNOWN_KEY,
  issue: UNKNOWN_ID,
  issueKey: `${UNKNOWN_KEY}-1`,
  sprint: UNKNOWN_ID,
  user: UNKNOWN_ID,
});

interface Rule {
  tc: string;
  route: string; // "METHOD /path" exactly as Express lists it
  ok: number; // the status the manager and an admin must get
  admin?: number; // only when an admin who is not the manager gets another one
  body?: () => object;
  // Puts project A's sprint in a state where the manager's call works.
  sprint?: { status: 'PLANNED' | 'ACTIVE'; holdsIssue: boolean };
}

// One row per project-scoped endpoint. The route keeps the ":param" names,
// so it can be matched with the app's own route list.
// The DELETE row removes memberA, so each allowed call puts memberA back first.
const RULES: Rule[] = [
  { tc: '01', route: `GET ${API}/projects/:key`, ok: 200 },
  {
    tc: '02',
    route: `PATCH ${API}/projects/:key`,
    ok: 200,
    body: () => ({ name: 'Changed by an outsider' }),
  },
  { tc: '03', route: `GET ${API}/projects/:key/members`, ok: 200 },
  {
    tc: '04',
    route: `POST ${API}/projects/:key/members`,
    ok: 200,
    // memberA is already in A, so the manager's call adds nobody new.
    body: () => ({ userIds: [ids.users.memberA] }),
  },
  // Guess. SRS 5.3 lists issues at GET /issues?project= (FR-ISS-06, search).
  { tc: '05', route: `GET ${API}/projects/:key/issues`, ok: 200 },
  {
    tc: '06',
    route: `POST ${API}/projects/:key/issues`,
    ok: 201,
    body: () => ({ type: 'TASK', title: 'Made by an outsider' }),
  },
  // SRS 5.3: one issue is addressed by its key, /issues/{key} (AGL-14.2).
  { tc: '07', route: `GET ${API}/issues/:key`, ok: 200 },
  { tc: '17', route: `GET ${API}/issues/:key/activity`, ok: 200 },
  // FR-ACT-02: history cannot be changed; a member gets 405, an outsider 404.
  { tc: '18', route: `PATCH ${API}/issues/:key/activity`, ok: 405 },
  { tc: '18', route: `PATCH ${API}/issues/:key/activity/:id`, ok: 405 },
  { tc: '19', route: `DELETE ${API}/issues/:key/activity`, ok: 405 },
  { tc: '19', route: `DELETE ${API}/issues/:key/activity/:id`, ok: 405 },
  {
    tc: '08',
    route: `PATCH ${API}/issues/:key`,
    ok: 200,
    body: () => ({ title: 'Changed by an outsider' }),
  },
  {
    tc: '09',
    route: `GET ${API}/projects/:key/issues/:issueId/comments`,
    ok: 200,
  },
  {
    tc: '10',
    route: `POST ${API}/projects/:key/issues/:issueId/comments`,
    ok: 201,
    body: () => ({ body: 'Written by an outsider' }),
  },
  { tc: '11', route: `GET ${API}/projects/:key/sprints`, ok: 200 },
  {
    tc: '12',
    route: `POST ${API}/projects/:key/sprints`,
    ok: 201,
    admin: 403,
    body: () => ({ name: 'Outsider sprint' }),
  },
  // SRS 5.3: one sprint is addressed by its id, /sprints/{id} (AGL-17.1).
  // AGL-17: only the project's manager changes sprints, so an admin gets 403.
  { tc: '34', route: `GET ${API}/sprints/:id`, ok: 200 },
  {
    tc: '14',
    route: `POST ${API}/sprints/:id/issues`,
    ok: 200,
    admin: 403,
    body: () => ({ issueKeys: [`${ids.keyA}-1`] }),
    sprint: { status: 'PLANNED', holdsIssue: false },
  },
  {
    tc: '35',
    route: `DELETE ${API}/sprints/:id/issues/:key`,
    ok: 200,
    admin: 403,
    sprint: { status: 'PLANNED', holdsIssue: true },
  },
  {
    tc: '36',
    route: `POST ${API}/sprints/:id/start`,
    ok: 200,
    admin: 403,
    body: () => ({ startDate: '2027-01-04', endDate: '2027-01-15' }),
    sprint: { status: 'PLANNED', holdsIssue: true },
  },
  // Last of the sprint rows: it leaves A's issue in the backlog again.
  {
    tc: '37',
    route: `POST ${API}/sprints/:id/close`,
    ok: 200,
    admin: 403,
    sprint: { status: 'ACTIVE', holdsIssue: true },
  },
  // AGL-12: the user picker of the "Add members" dialog.
  { tc: '16', route: `GET ${API}/projects/:key/member-candidates`, ok: 200 },
  // AGL-16.1: the product backlog.
  { tc: '31', route: `GET ${API}/projects/:key/backlog`, ok: 200 },
  {
    tc: '32',
    route: `POST ${API}/projects/:key/backlog/rank`,
    ok: 200,
    body: () => ({
      issueKey: `${ids.keyA}-${RANKED}`,
      beforeKey: `${ids.keyA}-1`,
    }),
  },
  { tc: '15', route: `DELETE ${API}/projects/:key/members/:userId`, ok: 204 },
];

// Every route of the app that is NOT inside a project, listed by hand.
// The guard test (TC-30) makes each route of the app be either here or in
// RULES. So any new route, whatever its path, fails CI until someone decides
// which list it belongs to (and a project route then needs a rule).
const NOT_IN_A_PROJECT = [
  `GET ${API}/access-check/any`,
  `GET ${API}/access-check/admin`,
  `GET ${API}/access-check/manager`,
  `POST ${API}/auth/login`,
  `POST ${API}/auth/refresh`,
  `POST ${API}/auth/logout`,
  `GET ${API}/auth/me`,
  `POST ${API}/me/password`,
  `GET ${API}/admin/users`,
  `POST ${API}/admin/users`,
  `PATCH ${API}/admin/users/:id`,
  `GET ${API}/projects`, // the list: BR-03 there is tested in AGL-11.4
  `POST ${API}/projects`, // create: no project exists yet
];

// Puts the values into a route path: ":key" -> "MABCDEF", and so on.
function fill(path: string, to: Ids): string {
  // In /issues/{key} and /sprints/{id}/issues/{key} the key is an issue key,
  // e.g. "MABCDEF-1", and in /sprints/{id} the id is a sprint id (SRS 5.3).
  const inSprint = path.startsWith(`${API}/sprints/`);
  const key =
    inSprint || path.startsWith(`${API}/issues/`) ? to.issueKey : to.key;
  return path
    .replace(':key', key)
    .replace(':issueId', to.issue)
    .replace(':userId', to.user)
    .replace(':id', inSprint ? to.sprint : to.issue);
}

describe('Project membership and ID tampering (e2e)', () => {
  let app: INestApplication<App>;
  let admin: AdminDb;
  // "admin" is the seed admin. It is in no test project.
  type Caller = UserName | 'admin';
  const tokens = {} as Record<Caller, string>;
  let routes: string[] = [];

  const db = () => testDb(app);

  async function send(
    caller: Caller,
    route: string,
    path: string,
    body?: object,
  ) {
    const verb = route.split(' ')[0].toLowerCase() as
      'get' | 'post' | 'patch' | 'put' | 'delete';
    const req = request(app.getHttpServer())
      [verb](path)
      .set('Authorization', `Bearer ${tokens[caller]}`);
    // FR-ISS-02: an issue edit needs If-Match with the issue's current version,
    // so the row tests access, not a missing or stale version.
    if (route === `PATCH ${API}/issues/:key`) {
      req.set('If-Match', `"${await issueVersion(path)}"`);
    }
    return req.send(body);
  }

  // The version of the issue in an /issues/{key} path (1 when there is none).
  async function issueVersion(path: string): Promise<number> {
    const m = /\/issues\/([A-Z]+)-(\d+)$/.exec(path);
    if (!m) return 1;
    const rows = await db().query<{ version: number }>(
      `SELECT i.version FROM issues i JOIN projects p ON p.id = i.project_id
        WHERE p.key = $1 AND i.number = $2`,
      [m[1], Number(m[2])],
    );
    return rows[0]?.version ?? 1;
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
      // The history (BR-12): a refused call must not write a row.
      activities: await q(
        'SELECT * FROM activities WHERE project_id = $1 ORDER BY id',
      ),
      issueLinks: await q(
        `SELECT l.* FROM issue_links l JOIN issues i ON i.id = l.bug_id
          WHERE i.project_id = $1 ORDER BY l.bug_id, l.story_id`,
      ),
      bugDetails: await q(
        `SELECT b.* FROM bug_details b JOIN issues i ON i.id = b.issue_id
          WHERE i.project_id = $1 ORDER BY b.issue_id`,
      ),
    };
  }

  // Removes this file's projects and users. Uses the owner login, because the
  // app user may not delete activity rows (BR-12) and member changes write some.
  async function removeTestData() {
    // Found by manager, not by name: test 02 renames project A.
    const users = `(SELECT id FROM users WHERE email LIKE '${PREFIX}%')`;
    const projects = `(SELECT id FROM projects WHERE manager_id IN ${users})`;
    const issues = `(SELECT id FROM issues WHERE project_id IN ${projects})`;
    const steps = [
      `DELETE FROM comments WHERE issue_id IN ${issues}`,
      `DELETE FROM issue_links WHERE bug_id IN ${issues} OR story_id IN ${issues}`,
      `DELETE FROM bug_details WHERE issue_id IN ${issues}`,
      `DELETE FROM sprint_issues WHERE issue_id IN ${issues}`,
      `DELETE FROM activities WHERE project_id IN ${projects}`,
      `DELETE FROM sprints WHERE project_id IN ${projects}`,
      `DELETE FROM issues WHERE project_id IN ${projects}`,
      `DELETE FROM project_members WHERE project_id IN ${projects}`,
      `DELETE FROM project_members WHERE user_id IN ${users}`,
      `DELETE FROM projects WHERE manager_id IN ${users}`,
      `DELETE FROM refresh_tokens WHERE user_id IN ${users}`,
      `DELETE FROM sessions WHERE user_id IN ${users}`,
      `DELETE FROM users WHERE email LIKE '${PREFIX}%'`,
    ];
    for (const sql of steps) {
      await admin.query(sql);
    }
  }

  // A random key per run (BR-14: 2 to 10 letters).
  const newKey = () =>
    'M' +
    Array.from({ length: 6 }, () =>
      String.fromCharCode(65 + Math.floor(Math.random() * 26)),
    ).join('');

  async function makeProject(name: string, manager: UserName) {
    const rows = await db().query<{ id: string; key: string }>(
      `INSERT INTO projects (key, name, start_date, end_date, manager_id)
       VALUES ($1, $2, DATE '2027-01-04', DATE '2027-06-30', $3)
       RETURNING id, key`,
      [newKey(), `${PREFIX}${name}`, ids.users[manager]],
    );
    return rows[0];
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

  // Sets A's sprint to a state, with or without A's issue in it.
  async function setSprintA({
    status,
    holdsIssue,
  }: NonNullable<Rule['sprint']>) {
    await db().query('DELETE FROM sprint_issues WHERE sprint_id = $1', [
      ids.sprintA,
    ]);
    await db().query(
      'UPDATE sprints SET status = $2::sprint_status WHERE id = $1',
      [ids.sprintA, status],
    );
    if (holdsIssue) {
      await db().query(
        'INSERT INTO sprint_issues (sprint_id, issue_id) VALUES ($1, $2)',
        [ids.sprintA, ids.issueA],
      );
    }
  }

  beforeAll(async () => {
    app = await createTestApp();
    admin = createAdminDb();
    routes = appRoutes();
    await removeTestData(); // left over if an earlier run was stopped

    // Same password as the seed users, no password change at first login.
    for (const name of Object.keys(USERS) as UserName[]) {
      const rows = await db().query<{ id: string }>(
        `INSERT INTO users (full_name, email, role, password_hash, must_reset_pw)
         SELECT $1, $2, $3::system_role, password_hash, FALSE
           FROM users WHERE email = $4
         RETURNING id`,
        [`Membership ${name}`, emailOf(name), USERS[name], SEED_USERS.admin],
      );
      ids.users[name] = rows[0].id;
    }

    const a = await makeProject('A', 'managerA');
    const b = await makeProject('B', 'managerB');
    ids.projectA = a.id;
    ids.keyA = a.key;
    ids.projectB = b.id;
    ids.keyB = b.key;
    await addMembers(ids.projectA, ['managerA', 'memberA']);
    await addMembers(ids.projectB, ['managerB', 'memberB']);
    ids.issueA = await makeIssue(ids.projectA, 'managerA');
    ids.issueB = await makeIssue(ids.projectB, 'managerB');
    await db().query(
      `INSERT INTO issues (project_id, number, type, title, reporter_id, backlog_rank)
       VALUES ($1, $2, 'TASK', 'Membership ranked issue', $3, 2)`,
      [ids.projectA, RANKED, ids.users.managerA],
    );
    ids.sprintA = await makeSprint(ids.projectA);
    ids.sprintB = await makeSprint(ids.projectB);

    // 5 of the 10 logins allowed per minute.
    for (const name of Object.keys(USERS) as UserName[]) {
      tokens[name] = (await loginAs(app, emailOf(name))).accessToken;
    }
    tokens.admin = (await loginAs(app, SEED_USERS.admin)).accessToken;
  });

  afterAll(async () => {
    if (admin) await removeTestData();
    if (app) await app.close();
    await admin?.end();
  });

  // ---- BR-03: an outsider gets 404 on all of project A ----

  const OUTSIDER_CALLS = RULES.flatMap((rule) =>
    OUTSIDERS.map((caller) => [rule.tc, rule.route, caller, rule] as const),
  );

  test.for(OUTSIDER_CALLS)(
    'TC-AGL-34.4-%s: %s as %s (not in the project) is 404 and changes nothing',
    async ([, route, caller, rule], ctx) => {
      ctx.skip(!routes.includes(route), 'route not in the app yet (AGL-14)');
      const path = route.split(' ')[1];
      if (rule.sprint) await setSprintA(rule.sprint);

      const before = await snapshot(ids.projectA);
      const res = await send(
        caller,
        route,
        fill(path, idsOfA()),
        rule.body?.(),
      );

      expect(answer(res).status, JSON.stringify(res.body)).toBe(404);
      expect(await snapshot(ids.projectA)).toEqual(before);

      // Same answer as for a project that does not exist: nothing leaks.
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
  // route: the manager of project A, and an admin who is not in project A,
  // get exactly the expected answer on the same call (BR-03, FR-PRJ-04).
  // The manager goes last, so a refused admin call leaves nothing half done.
  const ALLOWED_CALLS = RULES.flatMap((rule) =>
    (['admin', 'managerA'] as const).map((caller) => {
      const status = caller === 'admin' ? (rule.admin ?? rule.ok) : rule.ok;
      return [rule.tc, rule.route, caller, status, rule] as const;
    }),
  );

  test.for(ALLOWED_CALLS)(
    'TC-AGL-34.4-%s: %s as %s gets %i',
    async ([, route, caller, status, rule], ctx) => {
      ctx.skip(!routes.includes(route), 'route not in the app yet (AGL-14)');
      const path = route.split(' ')[1];
      // The DELETE row removes memberA: put them back before every call.
      await db().query(
        `INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [ids.projectA, ids.users.memberA],
      );
      if (rule.sprint) await setSprintA(rule.sprint);

      const res = await send(
        caller,
        route,
        fill(path, idsOfA()),
        rule.body?.(),
      );

      expect(res.status, JSON.stringify(res.body)).toBe(status);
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
    // "refused": the answer must be 404 (or 400 for an unknown user id).
    // "ignored": the field is not an input (ValidationPipe whitelist drops it),
    // so the call may succeed, but it must not move anything into project B.
    expect: 'refused' | 'ignored';
  }

  const TAMPERS: Tamper[] = [
    {
      tc: '20',
      what: "B's issue key read by A's manager",
      route: `GET ${API}/issues/:key`,
      path: () => `${API}/issues/${ids.keyB}-1`,
      expect: 'refused',
    },
    {
      tc: '21',
      what: "B's issue key edited by A's manager",
      route: `PATCH ${API}/issues/:key`,
      path: () => `${API}/issues/${ids.keyB}-1`,
      body: () => ({ title: 'Tampered' }),
      expect: 'refused',
    },
    {
      tc: '22',
      what: "a comment on B's issue under A's URL",
      route: `POST ${API}/projects/:key/issues/:issueId/comments`,
      path: () => `${API}/projects/${ids.keyA}/issues/${ids.issueB}/comments`,
      body: () => ({ body: 'Tampered' }),
      expect: 'refused',
    },
    {
      tc: '23',
      what: "B's sprint started by A's manager",
      route: `POST ${API}/sprints/:id/start`,
      path: () => `${API}/sprints/${ids.sprintB}/start`,
      body: () => ({ startDate: '2027-01-04', endDate: '2027-01-15' }),
      expect: 'refused',
    },
    {
      tc: '24',
      what: "B's issue in the body, added to A's sprint",
      route: `POST ${API}/sprints/:id/issues`,
      path: () => `${API}/sprints/${ids.sprintA}/issues`,
      body: () => ({ issueKeys: [`${ids.keyB}-1`] }),
      expect: 'refused',
    },
    {
      tc: '25',
      what: "A's issue added to B's sprint",
      route: `POST ${API}/sprints/:id/issues`,
      path: () => `${API}/sprints/${ids.sprintB}/issues`,
      body: () => ({ issueKeys: [`${ids.keyA}-1`] }),
      expect: 'refused',
    },
    {
      tc: '26',
      what: 'projectId of B in the body of a new issue in A',
      route: `POST ${API}/projects/:key/issues`,
      path: () => `${API}/projects/${ids.keyA}/issues`,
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
      route: `PATCH ${API}/issues/:key`,
      path: () => `${API}/issues/${ids.keyA}-1`,
      body: () => ({ title: 'Edited', projectId: ids.projectB }),
      expect: 'ignored',
    },
    {
      tc: '28',
      what: "B's member removed through A's URL",
      route: `DELETE ${API}/projects/:key/members/:userId`,
      path: () => `${API}/projects/${ids.keyA}/members/${ids.users.memberB}`,
      expect: 'refused',
    },
    {
      tc: '33',
      what: "B's issue key in the body of a rank move in A",
      route: `POST ${API}/projects/:key/backlog/rank`,
      path: () => `${API}/projects/${ids.keyA}/backlog/rank`,
      body: () => ({
        issueKey: `${ids.keyA}-${RANKED}`,
        beforeKey: `${ids.keyB}-1`,
      }),
      expect: 'refused',
    },
    {
      tc: '29',
      what: "managerId of B's manager in the body of an edit of project A",
      route: `PATCH ${API}/projects/:key`,
      path: () => `${API}/projects/${ids.keyA}`,
      body: () => ({ managerId: ids.users.managerB }),
      expect: 'ignored',
    },
  ];

  test.for(TAMPERS.map((t) => [t.tc, t.what, t] as const))(
    'TC-AGL-34.4-%s: %s is refused and changes nothing in project B',
    async ([, , t], ctx) => {
      ctx.skip(!routes.includes(t.route), 'route not in the app yet (AGL-14)');

      const before = await snapshot(ids.projectB);
      const issueABefore = await db().query(
        'SELECT project_id FROM issues WHERE id = $1',
        [ids.issueA],
      );
      const managerABefore = await db().query(
        'SELECT manager_id FROM projects WHERE id = $1',
        [ids.projectA],
      );
      const res = await send('managerA', t.route, t.path(), t.body?.());

      if (t.expect === 'refused') {
        expect(res.status, JSON.stringify(res.body)).toBe(404);
      }
      expect(await snapshot(ids.projectB)).toEqual(before);
      // A's issue is still in project A, and A's manager is unchanged.
      expect(
        await db().query('SELECT project_id FROM issues WHERE id = $1', [
          ids.issueA,
        ]),
      ).toEqual(issueABefore);
      expect(
        await db().query('SELECT manager_id FROM projects WHERE id = $1', [
          ids.projectA,
        ]),
      ).toEqual(managerABefore);
    },
  );

  // ---- Guard: a new project-scoped endpoint fails CI until it has a rule ----

  it('TC-AGL-34.4-30: every endpoint of the app is listed, and every project endpoint has a rule', () => {
    const covered = RULES.map((rule) => rule.route);
    const listed = [...covered, ...NOT_IN_A_PROJECT];
    // "/" is the liveness check outside /api/v1. Express lists it once per
    // HTTP method, so it is left out here.
    const real = routes.filter((r) => r.split(' ')[1] !== '/');

    // A new route that is in neither list fails here.
    expect(real.filter((r) => !listed.includes(r)).sort()).toEqual([]);
    // A route with a project key in its path may not hide in the other list.
    expect(NOT_IN_A_PROJECT.filter((r) => r.includes(':key'))).toEqual([]);
    // The hand-made list has no stale entries.
    expect(NOT_IN_A_PROJECT.filter((r) => !real.includes(r))).toEqual([]);
  });
});
