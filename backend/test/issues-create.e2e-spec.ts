import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { DatabaseService } from '../src/database/database.service.js';
import { loginAs, SEED_USERS } from './utils/auth.js';
import { testDb } from './utils/db.js';
import { createTestApp } from './utils/test-app.js';

// AGL-14.1: POST /api/v1/projects/{key}/issues (FR-ISS-01, FR-ISS-05,
// FR-BUG-01, BR-03, BR-06, BR-07, BR-15).
//
// Issues get activity rows, and the app login may not delete activities, so the
// two test projects are created on the first run and kept (like KEYTEST in
// AGL-13.1). Tests compare keys with the counter read before each call.
const KEY = 'ISSAPI';
const ARCHIVED = 'ISSARCH';
const HASAN = 'hasan@devtrack.local'; // team member, not in ISSAPI

describe('Create issue API (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let projectId: string;
  const ids: Record<string, string> = {};
  const token: Record<string, string> = {};

  const post = (as: string, body: object, key = KEY) =>
    request(app.getHttpServer())
      .post(`/api/v1/projects/${key}/issues`)
      .set('Authorization', `Bearer ${token[as]}`)
      .send(body);
  const nextNumber = async () =>
    (
      await db.query<{ n: number }>(
        'SELECT next_issue_number AS n FROM projects WHERE id = $1',
        [projectId],
      )
    )[0].n;
  const issueCount = async (key: string) =>
    Number(
      (
        await db.query<{ n: string }>(
          `SELECT count(*) AS n FROM issues i JOIN projects p ON p.id = i.project_id
            WHERE p.key = $1`,
          [key],
        )
      )[0].n,
    );

  beforeAll(async () => {
    app = await createTestApp();
    db = testDb(app);
    const users = await db.query<{ id: string; email: string }>(
      'SELECT id, email FROM users WHERE email = ANY($1)',
      [[SEED_USERS.admin, SEED_USERS.manager, SEED_USERS.member, HASAN]],
    );
    for (const u of users) ids[u.email] = u.id;

    for (const [key, archived] of [
      [KEY, false],
      [ARCHIVED, true],
    ] as const) {
      await db.query(
        `INSERT INTO projects (key, name, start_date, end_date, manager_id, is_archived)
         VALUES ($1, 'Issue API test', '2026-11-02', '2027-01-22', $2, $3)
         ON CONFLICT DO NOTHING`,
        [key, ids[SEED_USERS.manager], archived],
      );
      // Rahim (manager) and Karim (member) are members; Hasan and admin are not.
      await db.query(
        `INSERT INTO project_members (project_id, user_id)
         SELECT p.id, u FROM projects p, unnest($2::bigint[]) AS u WHERE p.key = $1
         ON CONFLICT DO NOTHING`,
        [key, [ids[SEED_USERS.manager], ids[SEED_USERS.member]]],
      );
    }
    projectId = (
      await db.query<{ id: string }>('SELECT id FROM projects WHERE key = $1', [
        KEY,
      ])
    )[0].id;

    for (const email of [
      SEED_USERS.admin,
      SEED_USERS.manager,
      SEED_USERS.member,
      HASAN,
    ]) {
      token[email] = (await loginAs(app, email)).accessToken;
    }
  });
  afterAll(async () => {
    await app?.close();
  });

  it('TC-AGL-14.1-01: a Story then a Task get the next two keys, To Do, in the backlog, with ETag and a CREATED activity', async () => {
    const n = await nextNumber();

    const story = await post(SEED_USERS.manager, {
      type: 'STORY',
      title: '  Customer registration  ',
    });
    const task = await post(SEED_USERS.manager, {
      type: 'TASK',
      title: 'Set up email templates',
    });

    expect(story.status).toBe(201);
    expect(story.headers.etag).toBe('"1"');
    expect(story.body).toMatchObject({
      key: `${KEY}-${n}`,
      type: 'STORY',
      title: 'Customer registration',
      description: '',
      status: 'TO_DO',
      priority: 'MEDIUM',
      storyPoints: null,
      assignee: null,
      reporter: { id: ids[SEED_USERS.manager] },
      sprint: null,
      bug: null,
      version: 1,
    });
    expect(task.status).toBe(201);
    expect(task.body).toMatchObject({ key: `${KEY}-${n + 1}`, type: 'TASK' });

    const acts = await db.query<{ action: string; actor_id: string }>(
      `SELECT action, actor_id FROM activities
        WHERE entity_type = 'ISSUE' AND entity_id = $1`,
      [(story.body as { id: string }).id],
    );
    expect(acts).toEqual([
      { action: 'CREATED', actor_id: ids[SEED_USERS.manager] },
    ]);
  });

  it('TC-AGL-14.1-02: a team member of the project creates a Task', async () => {
    const res = await post(SEED_USERS.member, {
      type: 'TASK',
      title: 'Made by Karim',
      priority: 'HIGH',
      description: 'Some details',
    });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      priority: 'HIGH',
      description: 'Some details',
      reporter: { id: ids[SEED_USERS.member] },
    });
  });

  it.each([{}, { title: '' }, { title: '   ' }])(
    'TC-AGL-14.1-03: no title (%o) is 422 naming "title" and uses no number',
    async (extra) => {
      const n = await nextNumber();

      const res = await post(SEED_USERS.manager, { type: 'TASK', ...extra });

      expect(res.status).toBe(422);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.body).toMatchObject({
        code: 'VALIDATION_FAILED',
        field: 'title',
      });
      expect(await nextNumber()).toBe(n);
    },
  );

  it('TC-AGL-14.1-04: a Bug without steps or severity is 422 naming both', async () => {
    const res = await post(SEED_USERS.manager, {
      type: 'BUG',
      title: 'Duplicate registration allowed',
      environment: 'Staging, Chrome 130',
      expectedResult: 'Second registration refused',
      actualResult: 'Second account created',
    });

    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect((res.body as { fields: string[] }).fields).toEqual([
      'stepsToReproduce',
      'severity',
    ]);
  });

  it('TC-AGL-14.1-05: a complete Bug with an assignee is saved with its details', async () => {
    const res = await post(SEED_USERS.member, {
      type: 'BUG',
      title: 'Duplicate registration allowed',
      environment: 'Staging, Chrome 130',
      stepsToReproduce: '1. Register\n2. Register again with the same email',
      expectedResult: 'Second registration refused',
      actualResult: 'Second account created',
      severity: 'MAJOR',
      priority: 'HIGH',
      assigneeId: ids[SEED_USERS.member],
    });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      type: 'BUG',
      priority: 'HIGH',
      assignee: { id: ids[SEED_USERS.member] },
      bug: {
        environment: 'Staging, Chrome 130',
        expectedResult: 'Second registration refused',
        actualResult: 'Second account created',
        severity: 'MAJOR',
      },
    });
  });

  it.each([
    [5, 201],
    [21, 201],
    [4, 422],
    [0, 422],
  ])('TC-AGL-14.1-06: story points %i give %i', async (points, status) => {
    const res = await post(SEED_USERS.manager, {
      type: 'STORY',
      title: `Points ${points}`,
      storyPoints: points,
    });

    expect(res.status).toBe(status);
    if (status === 201) {
      expect(res.body).toMatchObject({ storyPoints: points });
    } else {
      expect(res.body).toMatchObject({
        code: 'INVALID_POINTS',
        field: 'storyPoints',
      });
    }
  });

  it('TC-AGL-14.1-07: a team member may not set points or assign someone else, but may assign themselves', async () => {
    const points = await post(SEED_USERS.member, {
      type: 'STORY',
      title: 'Karim sets points',
      storyPoints: 3,
    });
    const other = await post(SEED_USERS.member, {
      type: 'TASK',
      title: 'Karim assigns Rahim',
      assigneeId: ids[SEED_USERS.manager],
    });
    const self = await post(SEED_USERS.member, {
      type: 'TASK',
      title: 'Karim assigns himself',
      assigneeId: ids[SEED_USERS.member],
    });

    expect(points.status).toBe(403);
    expect(points.body).toMatchObject({ code: 'FORBIDDEN_ROLE' });
    expect(other.status).toBe(403);
    expect(self.status).toBe(201);
    expect(self.body).toMatchObject({
      assignee: { id: ids[SEED_USERS.member] },
    });
  });

  it('TC-AGL-14.1-08: assigning a non-member is 422 ASSIGNEE_NOT_MEMBER and uses no number', async () => {
    const n = await nextNumber();

    const res = await post(SEED_USERS.manager, {
      type: 'TASK',
      title: 'Assigned to Hasan',
      assigneeId: ids[HASAN],
    });

    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: 'ASSIGNEE_NOT_MEMBER' });
    expect(await nextNumber()).toBe(n);
  });

  it('TC-AGL-14.1-09: a non-member and an unknown project both get the same 404, and nothing is created', async () => {
    const before = await issueCount(KEY);

    const outsider = await post(HASAN, { type: 'TASK', title: 'By Hasan' });
    const unknown = await post(
      SEED_USERS.manager,
      { type: 'TASK', title: 'Nowhere' },
      'NOSUCHKEY',
    );

    expect(outsider.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(outsider.body).toMatchObject({ code: 'NOT_FOUND' });
    expect((outsider.body as { message: string }).message).toBe(
      (unknown.body as { message: string }).message,
    );
    expect(await issueCount(KEY)).toBe(before);
  });

  it('TC-AGL-14.1-10: an archived project refuses a new issue with 409 PROJECT_ARCHIVED', async () => {
    const before = await issueCount(ARCHIVED);

    const res = await post(
      SEED_USERS.manager,
      { type: 'TASK', title: 'Too late' },
      ARCHIVED,
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'PROJECT_ARCHIVED' });
    expect(await issueCount(ARCHIVED)).toBe(before);
  });

  it('TC-AGL-14.1-11: an admin who is not a member can create an issue', async () => {
    const res = await post(SEED_USERS.admin, {
      type: 'TASK',
      title: 'Made by the admin',
    });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      reporter: { id: ids[SEED_USERS.admin] },
    });
  });

  it.each([
    [{ type: 'EPIC', title: 'Wrong type' }, 'type'],
    [{ title: 'No type' }, 'type'],
    [{ type: 'TASK', title: 'Bad priority', priority: 'URGENT' }, 'priority'],
    [{ type: 'TASK', title: 'Bad assignee', assigneeId: 'abc' }, 'assigneeId'],
    [{ type: 'TASK', title: 'x'.repeat(201) }, 'title'],
  ])('TC-AGL-14.1-12: %o is 422 naming %s', async (body, field) => {
    const res = await post(SEED_USERS.manager, body);

    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED', field });
  });

  it('TC-AGL-14.1-13: without a token the answer is 401', async () => {
    const res = await request(app.getHttpServer())
      .post(`/api/v1/projects/${KEY}/issues`)
      .send({ type: 'TASK', title: 'Anonymous' });

    expect(res.status).toBe(401);
  });
});
