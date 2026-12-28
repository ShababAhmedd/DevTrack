import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { DatabaseService } from '../src/database/database.service.js';
import { loginAs, SEED_USERS } from './utils/auth.js';
import { testDb } from './utils/db.js';
import { createTestApp } from './utils/test-app.js';

// AGL-16.1: GET /projects/{key}/backlog and POST /projects/{key}/backlog/rank
// (FR-ISS-03, FR-PRJ-04, BR-03, BR-15, SRS 1.3 and 5.3).
//
// Its own projects, refilled before each test. The issues are inserted directly
// and ranking writes no activities, so the app login can remove them again.
const KEY = 'BKLOG';
const ARCHIVED = 'BKARCH';
const NILA = 'nila@devtrack.local'; // team member of BKLOG
const HASAN = 'hasan@devtrack.local'; // not a member
const SADIA = 'sadia@devtrack.local'; // project manager, member, not the manager

interface Item {
  key: string;
}
interface Page {
  items: Item[];
  total: number;
  page: number;
  size: number;
}

describe('Product backlog API (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const ids: Record<string, string> = {};
  const projects: Record<string, string> = {};
  const token: Record<string, string> = {};

  const api = () => request(app.getHttpServer());
  const get = (as: string, query = '', key = KEY) =>
    api()
      .get(`/api/v1/projects/${key}/backlog${query}`)
      .set('Authorization', `Bearer ${token[as]}`);
  const rank = (as: string, body: object, key = KEY) =>
    api()
      .post(`/api/v1/projects/${key}/backlog/rank`)
      .set('Authorization', `Bearer ${token[as]}`)
      .send(body);
  const k = (...numbers: number[]) => numbers.map((n) => `${KEY}-${n}`);
  const order = async (as: string = SEED_USERS.manager) =>
    ((await get(as, '?size=100').expect(200)).body as Page).items.map(
      (i) => i.key,
    );

  const clear = async () => {
    const mine = Object.values(projects);
    await db.query(
      `DELETE FROM sprint_issues WHERE issue_id IN
         (SELECT id FROM issues WHERE project_id = ANY($1::bigint[]))`,
      [mine],
    );
    await db.query('DELETE FROM sprints WHERE project_id = ANY($1::bigint[])', [
      mine,
    ]);
    await db.query('DELETE FROM issues WHERE project_id = ANY($1::bigint[])', [
      mine,
    ]);
  };
  const addIssue = async (
    number: number,
    rankValue: number | string,
    status = 'TO_DO',
    project = KEY,
  ) =>
    (
      await db.query<{ id: string }>(
        `INSERT INTO issues
           (project_id, number, type, title, status, reporter_id, backlog_rank)
         VALUES ($1, $2, 'TASK', $3, $4::issue_status, $5, $6) RETURNING id`,
        [
          projects[project],
          number,
          `Backlog test ${number}`,
          status,
          ids[SEED_USERS.manager],
          rankValue,
        ],
      )
    )[0].id;
  const addToSprint = async (issueId: string, status: string, open = true) => {
    const sprint = await db.query<{ id: string }>(
      `INSERT INTO sprints (project_id, name, start_date, end_date, status)
       VALUES ($1, $2::text, '2026-11-08', '2026-11-21', $2::sprint_status)
       RETURNING id`,
      [projects[KEY], status],
    );
    await db.query(
      `INSERT INTO sprint_issues (sprint_id, issue_id, is_open) VALUES ($1, $2, $3)`,
      [sprint[0].id, issueId, open],
    );
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = testDb(app);
    const emails = [...Object.values(SEED_USERS), NILA, HASAN, SADIA];
    const users = await db.query<{ id: string; email: string }>(
      'SELECT id, email FROM users WHERE email = ANY($1)',
      [emails],
    );
    for (const u of users) ids[u.email] = u.id;

    for (const [key, archived] of [
      [KEY, false],
      [ARCHIVED, true],
    ] as const) {
      await db.query(
        `INSERT INTO projects (key, name, start_date, end_date, manager_id, is_archived)
         VALUES ($1, 'Backlog API test', '2026-11-02', '2027-01-22', $2, $3)
         ON CONFLICT DO NOTHING`,
        [key, ids[SEED_USERS.manager], archived],
      );
      projects[key] = (
        await db.query<{ id: string }>(
          'SELECT id FROM projects WHERE key = $1',
          [key],
        )
      )[0].id;
      // Admin and Hasan are not members.
      await db.query(
        `INSERT INTO project_members (project_id, user_id)
         SELECT $1, unnest($2::bigint[]) ON CONFLICT DO NOTHING`,
        [
          projects[key],
          [
            ids[SEED_USERS.manager],
            ids[SEED_USERS.member],
            ids[NILA],
            ids[SADIA],
          ],
        ],
      );
    }
    // 6 of the 10 logins allowed per minute.
    for (const email of emails) {
      token[email] = (await loginAs(app, email)).accessToken;
    }
  });

  // Numbers 1 to 4, in rank order 1, 2, 3, 4.
  beforeEach(async () => {
    await clear();
    for (const n of [1, 2, 3, 4]) await addIssue(n, n * 10);
    await addIssue(1, 10, 'TO_DO', ARCHIVED);
  });

  afterAll(async () => {
    if (app) {
      await clear();
      await app.close();
    }
  });

  it('TC-AGL-16.1-01: a member gets the backlog in rank order with the screen fields', async () => {
    await db.query(
      `UPDATE issues SET backlog_rank = 5, type = 'STORY', priority = 'HIGH',
              story_points = 8, assignee_id = $2
        WHERE project_id = $1 AND number = 3`,
      [projects[KEY], ids[SEED_USERS.member]],
    );

    const res = await get(SEED_USERS.member).expect(200);

    const body = res.body as Page;
    expect(body).toMatchObject({ total: 4, page: 1, size: 25 });
    expect(body.items.map((i) => i.key)).toEqual(k(3, 1, 2, 4));
    expect(body.items[0]).toEqual({
      id: expect.any(String),
      key: `${KEY}-3`,
      type: 'STORY',
      title: 'Backlog test 3',
      status: 'TO_DO',
      priority: 'HIGH',
      storyPoints: 8,
      assignee: { id: ids[SEED_USERS.member], name: 'Karim Hossain' },
      version: 1,
    });
  });

  it('TC-AGL-16.1-02: Done issues and issues in a planned or active sprint are left out; a closed sprint does not count', async () => {
    await addToSprint(await addIssue(5, 50), 'PLANNED');
    await addToSprint(await addIssue(6, 60, 'IN_PROGRESS'), 'ACTIVE');
    await addIssue(7, 70, 'DONE');
    // Returned by a closed sprint: its row stays, no longer open.
    await addToSprint(await addIssue(8, 80, 'IN_REVIEW'), 'CLOSED', false);

    const res = await get(SEED_USERS.manager).expect(200);

    expect((res.body as Page).items.map((i) => i.key)).toEqual(
      k(1, 2, 3, 4, 8),
    );
    expect((res.body as Page).total).toBe(5);
  });

  it('TC-AGL-16.1-03: page and size cut the list; past the end the total is still right', async () => {
    const second = (await get(SEED_USERS.member, '?page=2&size=3').expect(200))
      .body as Page;
    const past = (await get(SEED_USERS.member, '?page=9&size=3').expect(200))
      .body as Page;

    expect(second.items.map((i) => i.key)).toEqual(k(4));
    expect(second).toMatchObject({ total: 4, page: 2, size: 3 });
    expect(past).toEqual({ items: [], total: 4, page: 9, size: 3 });
  });

  it.each(['?size=0', '?size=101', '?page=0', '?page=x'])(
    'TC-AGL-16.1-04: %s is 400 VALIDATION_FAILED',
    async (query) => {
      const res = await get(SEED_USERS.member, query);

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    },
  );

  it.each([
    [{ issueKey: `${KEY}-4`, beforeKey: `${KEY}-1` }, [4, 1, 2, 3]],
    [{ issueKey: `${KEY}-4`, beforeKey: `${KEY}-3` }, [1, 2, 4, 3]],
    [{ issueKey: `${KEY}-1`, afterKey: `${KEY}-4` }, [2, 3, 4, 1]],
    [{ issueKey: 'bklog-1', afterKey: 'bklog-2' }, [2, 1, 3, 4]],
  ])(
    "TC-AGL-16.1-05: the manager's move %j is kept and every member sees it",
    async (body, expected) => {
      const res = await rank(SEED_USERS.manager, body);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ key: body.issueKey.toUpperCase() });
      for (const email of [SEED_USERS.manager, SEED_USERS.member, NILA]) {
        expect(await order(email)).toEqual(k(...expected));
      }
    },
  );

  it('TC-AGL-16.1-06: a move changes no version or time and writes no activity', async () => {
    const snapshot = () =>
      db.query(
        `SELECT number, version, updated_at FROM issues
          WHERE project_id = $1 ORDER BY number`,
        [projects[KEY]],
      );
    const activities = () =>
      db.query('SELECT count(*) FROM activities WHERE project_id = $1', [
        projects[KEY],
      ]);
    const before = [await snapshot(), await activities()];

    await rank(SEED_USERS.manager, {
      issueKey: `${KEY}-4`,
      beforeKey: `${KEY}-1`,
    }).expect(200);

    expect([await snapshot(), await activities()]).toEqual(before);
  });

  it('TC-AGL-16.1-07: moving into the same gap many times, and between equal ranks, keeps the order right', async () => {
    // Each move halves the gap after issue 1; 40 is more than 10 decimals hold.
    for (let i = 0; i < 40; i++) {
      const n = i % 2 === 0 ? 3 : 4;
      await rank(SEED_USERS.manager, {
        issueKey: `${KEY}-${n}`,
        afterKey: `${KEY}-1`,
      }).expect(200);
    }
    expect(await order()).toEqual(k(1, 4, 3, 2));

    await db.query('UPDATE issues SET backlog_rank = 7 WHERE project_id = $1', [
      projects[KEY],
    ]);
    await rank(SEED_USERS.manager, {
      issueKey: `${KEY}-4`,
      beforeKey: `${KEY}-2`,
    }).expect(200);
    expect(await order()).toEqual(k(1, 4, 2, 3));
  });

  it('TC-AGL-16.1-08: an admin who is not a member reads and ranks', async () => {
    await rank(SEED_USERS.admin, {
      issueKey: `${KEY}-2`,
      beforeKey: `${KEY}-1`,
    }).expect(200);

    expect(await order(SEED_USERS.admin)).toEqual(k(2, 1, 3, 4));
  });

  it.each([SEED_USERS.member, SADIA])(
    'TC-AGL-16.1-09: %s (not the project manager) is refused with 403 and nothing moves',
    async (email) => {
      const res = await rank(email, {
        issueKey: `${KEY}-4`,
        beforeKey: `${KEY}-1`,
      });
      const bad = await rank(email, {});

      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ code: 'FORBIDDEN_ROLE' });
      expect(bad.status).toBe(403);
      expect(await order()).toEqual(k(1, 2, 3, 4));
    },
  );

  it('TC-AGL-16.1-10: a non-member and an unknown project get the same 404 on both routes', async () => {
    const body = { issueKey: `${KEY}-4`, beforeKey: `${KEY}-1` };
    const answers = [
      await get(HASAN),
      await rank(HASAN, body),
      await get(SEED_USERS.manager, '', 'NOSUCHKEY'),
      await rank(SEED_USERS.manager, body, 'NOSUCHKEY'),
    ];

    for (const res of answers) {
      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.body).toMatchObject({
        code: 'NOT_FOUND',
        detail: 'Project not found.',
      });
    }
    expect(await order()).toEqual(k(1, 2, 3, 4));
  });

  it('TC-AGL-16.1-11: an archived project is read, but ranking is 409 PROJECT_ARCHIVED', async () => {
    await addIssue(2, 20, 'TO_DO', ARCHIVED);

    await get(SEED_USERS.member, '', ARCHIVED).expect(200);
    const res = await rank(
      SEED_USERS.manager,
      { issueKey: `${ARCHIVED}-2`, beforeKey: `${ARCHIVED}-1` },
      ARCHIVED,
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'PROJECT_ARCHIVED' });
    const after = (await get(SEED_USERS.member, '', ARCHIVED).expect(200))
      .body as Page;
    expect(after.items.map((i) => i.key)).toEqual([
      `${ARCHIVED}-1`,
      `${ARCHIVED}-2`,
    ]);
  });

  it.each([
    [{ issueKey: `${KEY}-4`, beforeKey: `${KEY}-5` }, 'beforeKey'],
    [{ issueKey: `${KEY}-5`, beforeKey: `${KEY}-1` }, 'issueKey'],
    [{ issueKey: `${KEY}-4`, beforeKey: `${KEY}-4` }, 'beforeKey'],
    [{ issueKey: `${KEY}-4` }, 'beforeKey'],
    [{}, 'issueKey'],
  ])(
    'TC-AGL-16.1-12: %j is 422 naming %s and nothing moves',
    async (body, field) => {
      await addIssue(5, 50, 'DONE');

      const res = await rank(SEED_USERS.manager, body);

      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED', field });
      expect(await order()).toEqual(k(1, 2, 3, 4));
    },
  );

  it.each([
    { issueKey: `${KEY}-99`, beforeKey: `${KEY}-1` },
    { issueKey: `${KEY}-4`, afterKey: 'ECOM-1' },
    { issueKey: 'nonsense', afterKey: `${KEY}-1` },
  ])(
    'TC-AGL-16.1-14: %j names no issue of this project: 404, nothing moves',
    async (body) => {
      const res = await rank(SEED_USERS.manager, body);

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'NOT_FOUND' });
      expect(await order()).toEqual(k(1, 2, 3, 4));
    },
  );

  it('TC-AGL-16.1-13: without a token both routes answer 401', async () => {
    await api().get(`/api/v1/projects/${KEY}/backlog`).expect(401);
    await api().post(`/api/v1/projects/${KEY}/backlog/rank`).expect(401);
  });
});
