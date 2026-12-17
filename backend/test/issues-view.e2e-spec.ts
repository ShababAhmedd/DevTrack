import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { DatabaseService } from '../src/database/database.service.js';
import { loginAs, SEED_USERS } from './utils/auth.js';
import { testDb } from './utils/db.js';
import { createTestApp } from './utils/test-app.js';

// AGL-14.2: GET /issues/{key}, GET /issues/{key}/activity and the 405 on
// changing history (FR-ISS-07, FR-ACT-01, FR-ACT-02, FR-PRJ-04, BR-03, BR-12).
// Uses the kept project ISSAPI (see issues-create.e2e-spec.ts).
const KEY = 'ISSAPI';
const HASAN = 'hasan@devtrack.local'; // not a member of ISSAPI

describe('View issue API (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let projectId: string;
  const ids: Record<string, string> = {};
  const token: Record<string, string> = {};
  let story: { id: string; key: string; version: number };
  let bug: { id: string; key: string };

  const api = () => request(app.getHttpServer());
  const get = (as: string, path: string) =>
    api().get(`/api/v1${path}`).set('Authorization', `Bearer ${token[as]}`);

  beforeAll(async () => {
    app = await createTestApp();
    db = testDb(app);
    const users = await db.query<{ id: string; email: string }>(
      'SELECT id, email FROM users WHERE email = ANY($1)',
      [[SEED_USERS.admin, SEED_USERS.manager, SEED_USERS.member, HASAN]],
    );
    for (const u of users) ids[u.email] = u.id;
    await db.query(
      `INSERT INTO projects (key, name, start_date, end_date, manager_id)
       VALUES ($1, 'Issue API test', '2026-11-02', '2027-01-22', $2)
       ON CONFLICT DO NOTHING`,
      [KEY, ids[SEED_USERS.manager]],
    );
    projectId = (
      await db.query<{ id: string }>('SELECT id FROM projects WHERE key = $1', [
        KEY,
      ])
    )[0].id;
    await db.query(
      `INSERT INTO project_members (project_id, user_id)
       SELECT $1, u FROM unnest($2::bigint[]) AS u ON CONFLICT DO NOTHING`,
      [projectId, [ids[SEED_USERS.manager], ids[SEED_USERS.member]]],
    );
    for (const email of [
      SEED_USERS.admin,
      SEED_USERS.manager,
      SEED_USERS.member,
      HASAN,
    ]) {
      token[email] = (await loginAs(app, email)).accessToken;
    }

    const create = (body: object) =>
      api()
        .post(`/api/v1/projects/${KEY}/issues`)
        .set('Authorization', `Bearer ${token[SEED_USERS.manager]}`)
        .send(body)
        .expect(201);
    story = (
      await create({
        type: 'STORY',
        title: 'Viewed story',
        description: 'All the fields',
        priority: 'HIGH',
        storyPoints: 5,
        assigneeId: ids[SEED_USERS.member],
      })
    ).body as typeof story;
    bug = (
      await create({
        type: 'BUG',
        title: 'Viewed bug',
        environment: 'Staging, Chrome 130',
        stepsToReproduce: 'Open the page',
        expectedResult: 'It loads',
        actualResult: 'It does not',
        severity: 'MINOR',
      })
    ).body as typeof bug;
    // FR-BUG-02 links come later; one row is enough to show them here.
    await db.query(
      `INSERT INTO issue_links (bug_id, story_id, created_by) VALUES ($1, $2, $3)`,
      [bug.id, story.id, ids[SEED_USERS.manager]],
    );
    // A later change, as the edit API (AGL-14.3) will record it.
    await db.query(
      `INSERT INTO activities
         (project_id, entity_type, entity_id, actor_id, action, field, old_value, new_value)
       VALUES ($1, 'ISSUE', $2, $3, 'FIELD_CHANGED', 'priority', 'MEDIUM', 'HIGH')`,
      [projectId, story.id, ids[SEED_USERS.member]],
    );
  });
  afterAll(async () => {
    await app?.close();
  });

  it('TC-AGL-14.2-01: a member gets every field of the issue, and ETag holds its version', async () => {
    const res = await get(SEED_USERS.member, `/issues/${story.key}`);

    expect(res.status).toBe(200);
    expect(res.headers.etag).toBe(`"${story.version}"`);
    expect(res.body).toMatchObject({
      key: story.key,
      type: 'STORY',
      title: 'Viewed story',
      description: 'All the fields',
      status: 'TO_DO',
      priority: 'HIGH',
      storyPoints: 5,
      assignee: { id: ids[SEED_USERS.member] },
      reporter: { id: ids[SEED_USERS.manager] },
      sprint: null,
      bug: null,
      version: story.version,
      linkedBugs: [{ key: bug.key, title: 'Viewed bug' }],
      affects: [],
    });
    expect(
      (res.body as { reporter: { name: string } }).reporter.name,
    ).toBeTruthy();
  });

  it('TC-AGL-14.2-02: a Bug shows its reproduction details and the story it affects', async () => {
    const res = await get(SEED_USERS.manager, `/issues/${bug.key}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      type: 'BUG',
      bug: {
        environment: 'Staging, Chrome 130',
        stepsToReproduce: 'Open the page',
        expectedResult: 'It loads',
        actualResult: 'It does not',
        severity: 'MINOR',
      },
      linkedBugs: [],
      affects: [{ key: story.key, title: 'Viewed story' }],
    });
  });

  it('TC-AGL-14.2-03: an admin who is not a member can open the issue; the key is not case-sensitive', async () => {
    const admin = await get(SEED_USERS.admin, `/issues/${story.key}`);
    const lower = await get(
      SEED_USERS.member,
      `/issues/${story.key.toLowerCase()}`,
    );

    expect(admin.status).toBe(200);
    expect(lower.status).toBe(200);
    expect(lower.body).toMatchObject({ key: story.key });
  });

  it.each([
    ['a non-member', HASAN, () => `/issues/${story.key}`],
    ['an unknown number', SEED_USERS.manager, () => `/issues/${KEY}-999999`],
    ['an unknown project', SEED_USERS.manager, () => '/issues/NOSUCH-1'],
    ['a key without a number', SEED_USERS.manager, () => `/issues/${KEY}`],
    ['number 0', SEED_USERS.manager, () => `/issues/${KEY}-0`],
    ['an id instead of a key', SEED_USERS.manager, () => `/issues/${story.id}`],
  ])(
    'TC-AGL-14.2-04: %s gets the same 404 with no issue data',
    async (_name, as, path) => {
      const res = await get(as, path());

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({
        code: 'NOT_FOUND',
        message: 'Issue not found.',
      });
      expect(JSON.stringify(res.body)).not.toContain('Viewed story');
    },
  );

  it('TC-AGL-14.2-05: the history shows who changed what and when, oldest first', async () => {
    const res = await get(SEED_USERS.manager, `/issues/${story.key}/activity`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ total: 2, page: 1, size: 25 });
    expect((res.body as { items: unknown[] }).items).toMatchObject([
      {
        action: 'CREATED',
        field: null,
        actor: { id: ids[SEED_USERS.manager] },
      },
      {
        action: 'FIELD_CHANGED',
        field: 'priority',
        oldValue: 'MEDIUM',
        newValue: 'HIGH',
        actor: { id: ids[SEED_USERS.member] },
      },
    ]);
    const first = (res.body as { items: { createdAt: string }[] }).items[0];
    expect(Number.isNaN(Date.parse(first.createdAt))).toBe(false);
  });

  it('TC-AGL-14.2-06: the history is paged with page and size', async () => {
    const second = await get(
      SEED_USERS.member,
      `/issues/${story.key}/activity?page=2&size=1`,
    );
    const past = await get(
      SEED_USERS.member,
      `/issues/${story.key}/activity?page=9&size=1`,
    );
    const tooBig = await get(
      SEED_USERS.member,
      `/issues/${story.key}/activity?size=101`,
    );

    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ total: 2, page: 2, size: 1 });
    expect((second.body as { items: unknown[] }).items).toMatchObject([
      { field: 'priority' },
    ]);
    expect(past.body).toMatchObject({ items: [], total: 2 });
    expect(tooBig.status).toBe(400);
  });

  it('TC-AGL-14.2-07: a non-member gets 404 for the history too', async () => {
    const res = await get(HASAN, `/issues/${story.key}/activity`);

    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ code: 'NOT_FOUND' });
  });

  it.each([SEED_USERS.admin, SEED_USERS.manager, SEED_USERS.member])(
    'TC-AGL-14.2-08: PATCH and DELETE on history are 405 for %s and change nothing',
    async (as) => {
      const before = await db.query(
        `SELECT * FROM activities WHERE entity_type = 'ISSUE' AND entity_id = $1
          ORDER BY id`,
        [story.id],
      );
      const activityId = (before[0] as { id: string }).id;
      const auth = { Authorization: `Bearer ${token[as]}` };
      const base = `/api/v1/issues/${story.key}/activity`;

      const answers = [
        await api().patch(base).set(auth).send({ newValue: 'tampered' }),
        await api().delete(base).set(auth),
        await api()
          .patch(`${base}/${activityId}`)
          .set(auth)
          .send({ newValue: 'tampered' }),
        await api().delete(`${base}/${activityId}`).set(auth),
      ];

      for (const res of answers) {
        expect(res.status).toBe(405);
        expect(res.headers.allow).toBe('GET');
        expect(res.body).toMatchObject({ code: 'METHOD_NOT_ALLOWED' });
      }
      expect(
        await db.query(
          `SELECT * FROM activities WHERE entity_type = 'ISSUE' AND entity_id = $1
            ORDER BY id`,
          [story.id],
        ),
      ).toEqual(before);
    },
  );

  it('TC-AGL-14.2-09: without a token the answer is 401', async () => {
    expect((await api().get(`/api/v1/issues/${story.key}`)).status).toBe(401);
    expect(
      (await api().get(`/api/v1/issues/${story.key}/activity`)).status,
    ).toBe(401);
  });
});
