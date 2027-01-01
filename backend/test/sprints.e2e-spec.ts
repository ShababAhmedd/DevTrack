import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { DatabaseService } from '../src/database/database.service.js';
import { loginAs, SEED_USERS } from './utils/auth.js';
import { createAdminDb, testDb, type AdminDb } from './utils/db.js';
import { createTestApp } from './utils/test-app.js';

// AGL-17.1: plan, start and complete a sprint (FR-SPR-01 to 06, BR-01, BR-03,
// BR-09, BR-10, BR-11, BR-15, SRS 4.2 and 5.3).
//
// Its own projects, refilled before each test. Issues are inserted directly, and
// their status is set in the database: no route changes a status yet.
const KEY = 'SPRNT';
const ARCHIVED = 'SPARCH';
const OTHER = 'SPOTHR';
const HASAN = 'hasan@devtrack.local'; // not a member
const SADIA = 'sadia@devtrack.local'; // project manager, member, not the manager
const { admin: ADMIN, manager: MANAGER, member: MEMBER } = SEED_USERS;
const DATES = { startDate: '2027-01-04', endDate: '2027-01-15' };

interface Sprint {
  id: string;
  name: string;
  status: string;
  plannedPoints: number;
  committedPoints: number | null;
  completedPoints: number | null;
  issueCount: number;
  issues: { key: string; status: string; addedAfterStart: boolean }[];
}

describe('Sprint lifecycle API (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let owner: AdminDb; // clean-up only: the app login may not delete activities
  const ids: Record<string, string> = {};
  const projects: Record<string, string> = {};
  const token: Record<string, string> = {};

  function send(
    as: string | null,
    method: 'get' | 'post' | 'delete',
    path: string,
    body?: object,
  ) {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`);
    if (as) req.set('Authorization', `Bearer ${token[as]}`);
    return req.send(body);
  }
  const k = (...numbers: number[]) => numbers.map((n) => `${KEY}-${n}`);

  // The steps as the project manager, each expected to work.
  const plan = async (numbers: number[] = [], name = 'Sprint 1') => {
    const res = await send(MANAGER, 'post', `/projects/${KEY}/sprints`, {
      name,
    }).expect(201);
    const sprint = res.body as Sprint;
    return numbers.length > 0 ? add(sprint.id, ...numbers) : sprint;
  };
  const add = async (id: string, ...numbers: number[]) =>
    (
      await send(MANAGER, 'post', `/sprints/${id}/issues`, {
        issueKeys: k(...numbers),
      }).expect(200)
    ).body as Sprint;
  const start = async (id: string) =>
    (await send(MANAGER, 'post', `/sprints/${id}/start`, DATES).expect(200))
      .body as Sprint;
  const close = async (id: string) =>
    (await send(MANAGER, 'post', `/sprints/${id}/close`).expect(200))
      .body as Sprint;
  const read = async (id: string) =>
    (await send(MEMBER, 'get', `/sprints/${id}`).expect(200)).body as Sprint;

  const backlog = async () =>
    (
      (
        await send(MEMBER, 'get', `/projects/${KEY}/backlog?size=100`).expect(
          200,
        )
      ).body as { items: { key: string }[] }
    ).items.map((i) => i.key);
  const setStatus = (number: number, status: string) =>
    db.query(
      `UPDATE issues SET status = $3::issue_status WHERE project_id = $1 AND number = $2`,
      [projects[KEY], number, status],
    );
  const issue = async (number: number) =>
    (
      await db.query<{ id: string; status: string; version: number }>(
        `SELECT id, status, version FROM issues WHERE project_id = $1 AND number = $2`,
        [projects[KEY], number],
      )
    )[0];
  const history = (type: string, id: string) =>
    db.query(
      `SELECT action, field, old_value, new_value, actor_id FROM activities
        WHERE entity_type = $1 AND entity_id = $2 ORDER BY id`,
      [type, id],
    );

  // Everything a refused call must leave as it was.
  const snapshot = async () => {
    const mine = [Object.values(projects)];
    return {
      sprints: await db.query(
        'SELECT * FROM sprints WHERE project_id = ANY($1::bigint[]) ORDER BY id',
        mine,
      ),
      rows: await db.query(
        `SELECT si.* FROM sprint_issues si JOIN sprints s ON s.id = si.sprint_id
          WHERE s.project_id = ANY($1::bigint[]) ORDER BY 1, 2`,
        mine,
      ),
      issues: await db.query(
        'SELECT * FROM issues WHERE project_id = ANY($1::bigint[]) ORDER BY id',
        mine,
      ),
      activities: await db.query(
        'SELECT * FROM activities WHERE project_id = ANY($1::bigint[]) ORDER BY id',
        mine,
      ),
    };
  };
  const expectRefused = async (
    call: () => PromiseLike<request.Response>,
    status: number,
    code: string,
  ) => {
    const before = await snapshot();
    const res = await call();
    expect(
      { status: res.status, code: (res.body as { code?: string }).code },
      JSON.stringify(res.body),
    ).toEqual({ status, code });
    expect(await snapshot()).toEqual(before);
    return res;
  };

  const clear = async () => {
    const mine = [Object.values(projects)];
    const inMine = 'project_id = ANY($1::bigint[])';
    await owner.query(
      `DELETE FROM sprint_issues WHERE sprint_id IN (SELECT id FROM sprints WHERE ${inMine})`,
      mine,
    );
    for (const table of ['activities', 'sprints', 'issues']) {
      await owner.query(`DELETE FROM ${table} WHERE ${inMine}`, mine);
    }
  };
  const addIssue = (number: number, points: number | null, project = KEY) =>
    db.query(
      `INSERT INTO issues
         (project_id, number, type, title, story_points, reporter_id, backlog_rank)
       VALUES ($1, $2, 'TASK', $3, $4, $5, $6)`,
      [
        projects[project],
        number,
        `Sprint test ${number}`,
        points,
        ids[MANAGER],
        number * 10,
      ],
    );

  beforeAll(async () => {
    app = await createTestApp();
    db = testDb(app);
    owner = createAdminDb();
    const emails = [ADMIN, MANAGER, MEMBER, HASAN, SADIA];
    const users = await db.query<{ id: string; email: string }>(
      'SELECT id, email FROM users WHERE email = ANY($1)',
      [emails],
    );
    for (const u of users) ids[u.email] = u.id;

    for (const [key, archived] of [
      [KEY, false],
      [ARCHIVED, true],
      [OTHER, false],
    ] as const) {
      await db.query(
        `INSERT INTO projects (key, name, start_date, end_date, manager_id, is_archived)
         VALUES ($1, 'Sprint API test', '2026-11-02', '2027-06-30', $2, $3)
         ON CONFLICT DO NOTHING`,
        [key, ids[MANAGER], archived],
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
        [projects[key], [ids[MANAGER], ids[MEMBER], ids[SADIA]]],
      );
    }
    // 5 of the 10 logins allowed per minute.
    for (const email of emails) {
      token[email] = (await loginAs(app, email)).accessToken;
    }
  });

  // Points 5, 3, 8, none, 2 for numbers 1 to 5, in that backlog order.
  beforeEach(async () => {
    await clear();
    for (const [i, points] of [5, 3, 8, null, 2].entries()) {
      await addIssue(i + 1, points);
    }
    await addIssue(1, 1, ARCHIVED);
    await addIssue(1, 1, OTHER);
  });

  afterAll(async () => {
    if (owner) {
      await clear();
      await owner.end();
    }
    if (app) await app.close();
  });

  describe('plan (FR-SPR-01, FR-SPR-02)', () => {
    it('TC-AGL-17.1-01: the manager creates a planned sprint with a name and goal, without dates', async () => {
      const res = await send(MANAGER, 'post', `/projects/${KEY}/sprints`, {
        name: ' Sprint 1 ',
        goal: 'Login works',
      });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        projectKey: KEY,
        name: 'Sprint 1',
        goal: 'Login works',
        status: 'PLANNED',
        startDate: null,
        endDate: null,
        issueCount: 0,
        plannedPoints: 0,
        committedPoints: null,
        completedPoints: null,
        issues: [],
      });
      expect(await history('SPRINT', (res.body as Sprint).id)).toMatchObject([
        { action: 'CREATED', actor_id: ids[MANAGER] },
      ]);
    });

    it('TC-AGL-17.1-02: a sprint without a name is 400 naming "name"', async () => {
      const res = await expectRefused(
        () => send(MANAGER, 'post', `/projects/${KEY}/sprints`, { goal: 'x' }),
        400,
        'VALIDATION_FAILED',
      );
      expect((res.body as { field: string }).field).toBe('name');
    });

    it('TC-AGL-17.1-03: added issues leave the backlog and their points are summed', async () => {
      const before = await issue(1);
      const sprint = await plan([1, 2, 3]);

      expect(sprint).toMatchObject({
        issueCount: 3,
        plannedPoints: 16,
        unestimatedCount: 0,
        committedPoints: null,
      });
      expect(sprint.issues.map((i) => i.key)).toEqual(k(1, 2, 3));
      expect(await backlog()).toEqual(k(4, 5));
      // A tracked change: a history row and a new version (FR-ACT-01, BR-04).
      expect((await issue(1)).version).toBe(before.version + 1);
      expect(await history('ISSUE', before.id)).toEqual([
        {
          action: 'FIELD_CHANGED',
          field: 'sprint',
          old_value: null,
          new_value: 'Sprint 1',
          actor_id: ids[MANAGER],
        },
      ]);
    });

    it('TC-AGL-17.1-04: an issue without points is added and counted as not estimated', async () => {
      expect(await plan([1, 4])).toMatchObject({
        issueCount: 2,
        plannedPoints: 5,
        unestimatedCount: 1,
      });
    });

    it('TC-AGL-17.1-05: a removed issue goes back to its place in the backlog and can be added again', async () => {
      const { id } = await plan([1, 2, 3]);

      const res = await send(
        MANAGER,
        'delete',
        `/sprints/${id}/issues/${KEY}-2`,
      );

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ issueCount: 2, plannedPoints: 13 });
      expect(await backlog()).toEqual(k(2, 4, 5));
      expect(await history('ISSUE', (await issue(2)).id)).toMatchObject([
        { old_value: null, new_value: 'Sprint 1' },
        { old_value: 'Sprint 1', new_value: null },
      ]);
      expect(await add(id, 2)).toMatchObject({
        issueCount: 3,
        plannedPoints: 16,
      });
    });

    it('TC-AGL-17.1-06: an issue in another sprint or already Done is 422, and none of the list is added (BR-11)', async () => {
      const first = await plan([1]);
      const second = await plan([], 'Sprint 2');
      await setStatus(2, 'DONE');

      for (const taken of [1, 2]) {
        const res = await expectRefused(
          () =>
            send(MANAGER, 'post', `/sprints/${second.id}/issues`, {
              issueKeys: k(3, taken),
            }),
          422,
          'VALIDATION_FAILED',
        );
        expect((res.body as { detail: string }).detail).toContain(k(taken)[0]);
      }
      // Also while the first sprint is active.
      await start(first.id);
      await expectRefused(
        () =>
          send(MANAGER, 'post', `/sprints/${second.id}/issues`, {
            issueKeys: k(1),
          }),
        422,
        'VALIDATION_FAILED',
      );
    });

    it('TC-AGL-17.1-07: an unknown issue, or one of another project, is 404 and nothing is added', async () => {
      const { id } = await plan([1]);

      for (const key of [`${KEY}-99`, `${OTHER}-1`, 'nonsense']) {
        await expectRefused(
          () =>
            send(MANAGER, 'post', `/sprints/${id}/issues`, {
              issueKeys: [...k(2), key],
            }),
          404,
          'NOT_FOUND',
        );
        await expectRefused(
          () => send(MANAGER, 'delete', `/sprints/${id}/issues/${key}`),
          404,
          'NOT_FOUND',
        );
      }
      // In the project, but not in this sprint.
      await expectRefused(
        () => send(MANAGER, 'delete', `/sprints/${id}/issues/${KEY}-2`),
        404,
        'NOT_FOUND',
      );
    });

    it('TC-AGL-17.1-08: two sprints taking the same issue at once: only one gets it (BR-11)', async () => {
      const a = await plan([], 'A');
      const b = await plan([], 'B');

      const results = await Promise.all(
        [a, b].map((s) =>
          send(MANAGER, 'post', `/sprints/${s.id}/issues`, {
            issueKeys: k(1),
          }),
        ),
      );

      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        200, 422,
      ]);
    });
  });

  describe('start (FR-SPR-03)', () => {
    it('TC-AGL-17.1-09: start saves the dates and freezes the committed points (BR-09)', async () => {
      const { id } = await plan([1, 2, 3]);

      const res = await send(MANAGER, 'post', `/sprints/${id}/start`, DATES);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'ACTIVE',
        ...DATES,
        committedPoints: 16,
        plannedPoints: 16,
        completedPoints: null,
        startedAt: expect.any(String) as string,
      });
      expect(await history('SPRINT', id)).toMatchObject([
        { action: 'CREATED' },
        { action: 'SPRINT_STARTED', actor_id: ids[MANAGER] },
      ]);

      // A later points change moves the planned total, not the committed one.
      await db.query('UPDATE issues SET story_points = 13 WHERE id = $1', [
        (await issue(1)).id,
      ]);
      expect(await read(id)).toMatchObject({
        committedPoints: 16,
        plannedPoints: 24,
      });
    });

    it.each([
      [undefined, 'startDate'],
      [{ startDate: '2027-01-04' }, 'endDate'],
      [{ endDate: '2027-01-15' }, 'startDate'],
      [{ startDate: '2027-01-04', endDate: '2027-01-04' }, 'endDate'],
      [{ startDate: '2027-01-04', endDate: '2027-01-03' }, 'endDate'],
      [{ startDate: '2027-02-30', endDate: '2027-03-15' }, 'startDate'],
    ])(
      'TC-AGL-17.1-10: start with %j is 400 naming %s',
      async (body, field) => {
        const { id } = await plan([1]);
        const res = await expectRefused(
          () => send(MANAGER, 'post', `/sprints/${id}/start`, body),
          400,
          'VALIDATION_FAILED',
        );
        expect((res.body as { field: string }).field).toBe(field);
      },
    );

    it('TC-AGL-17.1-11: a sprint without issues is 422 SPRINT_EMPTY, also when all were removed', async () => {
      const { id } = await plan([1]);
      await send(MANAGER, 'delete', `/sprints/${id}/issues/${KEY}-1`).expect(
        200,
      );

      await expectRefused(
        () => send(MANAGER, 'post', `/sprints/${id}/start`, DATES),
        422,
        'SPRINT_EMPTY',
      );
    });

    it('TC-AGL-17.1-12: a second sprint, or the same one again, is 409 ACTIVE_SPRINT_EXISTS (BR-01)', async () => {
      const first = await plan([1], 'Sprint 1');
      const second = await plan([2], 'Sprint 2');
      await start(first.id);

      for (const id of [second.id, first.id]) {
        await expectRefused(
          () => send(MANAGER, 'post', `/sprints/${id}/start`, DATES),
          409,
          'ACTIVE_SPRINT_EXISTS',
        );
      }
      // Once the first is complete, the second can start.
      await close(first.id);
      expect((await start(second.id)).status).toBe('ACTIVE');
    });

    it('TC-AGL-17.1-13: two sprints started at the same moment: exactly one becomes active (BR-01)', async () => {
      const a = await plan([1], 'A');
      const b = await plan([2], 'B');

      const results = await Promise.all([
        send(MANAGER, 'post', `/sprints/${a.id}/start`, DATES),
        send(MANAGER, 'post', `/sprints/${b.id}/start`, DATES),
      ]);

      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        200, 409,
      ]);
      expect(results.find((r) => r.status === 409)?.body).toMatchObject({
        code: 'ACTIVE_SPRINT_EXISTS',
      });
      expect(
        [(await read(a.id)).status, (await read(b.id)).status].sort(),
      ).toEqual(['ACTIVE', 'PLANNED']);
    });
  });

  it('TC-AGL-17.1-26: a points change being saved while the sprint starts is in the committed points (BR-09)', async () => {
    const { id } = await plan([1, 2]);
    const issueId = (await issue(1)).id;
    let started: Promise<Sprint> | undefined;

    // The change from 5 to 13 is written but not committed when start arrives.
    await db.transaction(async (query) => {
      await query('UPDATE issues SET story_points = 13 WHERE id = $1', [
        issueId,
      ]);
      started = start(id);
      await new Promise((resolve) => setTimeout(resolve, 500));
    });

    expect(await started).toMatchObject({
      committedPoints: 16,
      plannedPoints: 16,
    });
  });

  describe('change an active sprint (FR-SPR-06)', () => {
    it('TC-AGL-17.1-14: an issue added after start is marked, and the committed points stay (BR-09)', async () => {
      const { id } = await plan([1, 2]);
      await start(id);

      const sprint = await add(id, 3);

      expect(sprint).toMatchObject({ committedPoints: 8, plannedPoints: 16 });
      expect(sprint.issues).toMatchObject([
        { key: `${KEY}-1`, addedAfterStart: false },
        { key: `${KEY}-2`, addedAfterStart: false },
        { key: `${KEY}-3`, addedAfterStart: true },
      ]);
      expect(await history('ISSUE', (await issue(3)).id)).toMatchObject([
        { field: 'sprint', old_value: null, new_value: 'Sprint 1' },
      ]);
    });

    it('TC-AGL-17.1-15: an issue taken out goes to the backlog, and the row is kept with the time', async () => {
      const { id } = await plan([1, 2]);
      await start(id);

      const res = await send(
        MANAGER,
        'delete',
        `/sprints/${id}/issues/${KEY}-1`,
      );

      expect(res.body).toMatchObject({
        issueCount: 1,
        committedPoints: 8,
        plannedPoints: 3,
      });
      expect(await backlog()).toEqual(k(1, 3, 4, 5));
      const rows = () =>
        db.query(
          `SELECT is_open, added_after_start, removed_at IS NOT NULL AS removed
             FROM sprint_issues WHERE sprint_id = $1 AND issue_id = $2`,
          [id, issueId],
        );
      const issueId = (await issue(1)).id;
      expect(await rows()).toEqual([
        { is_open: true, added_after_start: false, removed: true },
      ]);

      // Put back: still committed work, not an addition.
      expect(await add(id, 1)).toMatchObject({ plannedPoints: 8 });
      expect(await rows()).toEqual([
        { is_open: true, added_after_start: false, removed: false },
      ]);
      expect(await history('ISSUE', issueId)).toMatchObject([
        { old_value: null, new_value: 'Sprint 1' },
        { old_value: 'Sprint 1', new_value: null },
        { old_value: null, new_value: 'Sprint 1' },
      ]);
    });

    it('TC-AGL-17.1-27: a Done issue cannot be taken out of the active sprint: 422', async () => {
      const { id } = await plan([1, 2]);
      await start(id);
      await setStatus(1, 'DONE');

      await expectRefused(
        () => send(MANAGER, 'delete', `/sprints/${id}/issues/${KEY}-1`),
        422,
        'VALIDATION_FAILED',
      );
      expect(await close(id)).toMatchObject({ completedPoints: 5 });
    });
  });

  describe('complete (FR-SPR-04, FR-SPR-05)', () => {
    it('TC-AGL-17.1-16: Done issues stay, the others go to the top of the backlog in their order, keeping their status (BR-10)', async () => {
      const { id } = await plan([2, 3, 5]);
      await start(id);
      await setStatus(2, 'DONE');
      await setStatus(5, 'IN_PROGRESS');
      const before = await issue(5);

      const closed = await close(id);

      expect(closed).toMatchObject({
        status: 'CLOSED',
        ...DATES,
        committedPoints: 13,
        plannedPoints: 13,
        completedPoints: 3,
        issueCount: 1,
        closedAt: expect.any(String) as string,
      });
      expect(closed.issues).toMatchObject([
        { key: `${KEY}-2`, status: 'DONE' },
      ]);
      // 1 was first in the backlog; 3 and 5 are now above it.
      expect(await backlog()).toEqual(k(3, 5, 1, 4));
      expect(await issue(5)).toMatchObject({
        status: 'IN_PROGRESS',
        version: before.version + 1,
      });
      expect(await history('ISSUE', before.id)).toMatchObject([
        { new_value: 'Sprint 1' },
        { old_value: 'Sprint 1', new_value: null },
      ]);
      expect(await history('SPRINT', id)).toMatchObject([
        { action: 'CREATED' },
        { action: 'SPRINT_STARTED' },
        { action: 'SPRINT_CLOSED', actor_id: ids[MANAGER] },
      ]);
      // No row stays open; the returned ones carry the close time.
      expect(
        await db.query(
          `SELECT i.number, si.is_open, si.removed_at = s.closed_at AS returned
             FROM sprint_issues si JOIN issues i ON i.id = si.issue_id
             JOIN sprints s ON s.id = si.sprint_id
            WHERE s.id = $1 ORDER BY 1`,
          [id],
        ),
      ).toEqual([
        { number: 2, is_open: false, returned: null },
        { number: 3, is_open: false, returned: true },
        { number: 5, is_open: false, returned: true },
      ]);
    });

    it('BUG-AGL-17-01: the planned points at close are kept, apart from the committed ones, and a later estimate does not change them', async () => {
      const estimate = async (n: number, storyPoints: number) =>
        request(app.getHttpServer())
          .patch(`/api/v1/issues/${KEY}-${n}`)
          .set('Authorization', `Bearer ${token[MANAGER]}`)
          .set('If-Match', `"${(await issue(n)).version}"`)
          .send({ storyPoints })
          .expect(200);
      const { id } = await plan([1, 2]);
      await start(id); // committed 5 + 3
      await add(id, 3, 5);
      await send(MANAGER, 'delete', `/sprints/${id}/issues/${KEY}-5`).expect(
        200,
      );
      await estimate(2, 5);
      await setStatus(1, 'DONE');
      // 5 + 5 + 8; number 5 was taken out before the close.
      const figures = { committedPoints: 8, plannedPoints: 18 };
      expect(await read(id)).toMatchObject(figures);

      expect(await close(id)).toMatchObject({ ...figures, completedPoints: 5 });

      await estimate(3, 13); // back in the backlog
      await estimate(1, 1); // still in the closed sprint
      const kept = { ...figures, completedPoints: 5 };
      expect(await read(id)).toMatchObject(kept);
      const list = await send(MEMBER, 'get', `/projects/${KEY}/sprints`).expect(
        200,
      );
      expect((list.body as { items: Sprint[] }).items).toMatchObject([kept]);
    });

    it('TC-AGL-17.1-17: a Done issue still shows its sprint after the close; a returned one shows none', async () => {
      const { id } = await plan([1, 2]);
      await start(id);
      await setStatus(1, 'DONE');
      await close(id);

      const sprintOf = async (n: number) =>
        (
          (await send(MEMBER, 'get', `/issues/${KEY}-${n}`).expect(200))
            .body as { sprint: unknown }
        ).sprint;
      expect(await sprintOf(1)).toEqual({ id, name: 'Sprint 1' });
      expect(await sprintOf(2)).toBeNull();
    });

    it('TC-AGL-17.1-18: a returned issue can be planned into the next sprint', async () => {
      const first = await plan([1, 2]);
      await start(first.id);
      await close(first.id);

      expect(await plan([1, 2], 'Sprint 2')).toMatchObject({
        issueCount: 2,
        plannedPoints: 8,
      });
      expect(await read(first.id)).toMatchObject({
        issueCount: 0,
        committedPoints: 8,
        completedPoints: 0,
      });
    });

    it('TC-AGL-17.1-19: a planned sprint cannot be completed: 422 INVALID_TRANSITION', async () => {
      const { id } = await plan([1]);
      await expectRefused(
        () => send(MANAGER, 'post', `/sprints/${id}/close`),
        422,
        'INVALID_TRANSITION',
      );
    });

    it('TC-AGL-17.1-20: a completed sprint is read-only: every change is 409 SPRINT_CLOSED (BR-15)', async () => {
      const { id } = await plan([1]);
      await start(id);
      await setStatus(1, 'DONE');
      await close(id);

      for (const call of [
        () => send(MANAGER, 'post', `/sprints/${id}/start`, DATES),
        () => send(MANAGER, 'post', `/sprints/${id}/close`),
        () =>
          send(MANAGER, 'post', `/sprints/${id}/issues`, { issueKeys: k(2) }),
        () => send(MANAGER, 'delete', `/sprints/${id}/issues/${KEY}-1`),
      ]) {
        await expectRefused(call, 409, 'SPRINT_CLOSED');
      }
    });

    it('TC-AGL-17.1-21: the list gives the active sprint, planned ones, then history with its figures, paged', async () => {
      for (const [n, name] of [
        [1, 'Old'],
        [2, 'Older'],
      ] as const) {
        const { id } = await plan([n], name);
        await start(id);
        await setStatus(n, 'DONE');
        await close(id);
      }
      await plan([], 'Next');
      await plan([], 'Later');
      await start((await plan([3], 'Now')).id);

      const list = async (query = '') =>
        (
          await send(MEMBER, 'get', `/projects/${KEY}/sprints${query}`).expect(
            200,
          )
        ).body as { items: Sprint[]; total: number };

      const all = await list();
      expect(all.total).toBe(5);
      expect(all.items.map((s) => s.name)).toEqual([
        'Now',
        'Next',
        'Later',
        'Older',
        'Old',
      ]);
      expect(all.items[4]).toMatchObject({
        ...DATES,
        committedPoints: 5,
        completedPoints: 5,
        issueCount: 1,
      });
      const second = await list('?page=2&size=2');
      expect(second.items.map((s) => s.name)).toEqual(['Later', 'Older']);
      expect(second.total).toBe(5);
    });
  });

  describe('access (AGL-17, BR-03, BR-15)', () => {
    // Every write, on a sprint that would accept it.
    type Write = ['post' | 'delete', string, object?];
    const WRITES: [string, (id: string) => Write][] = [
      ['create', () => ['post', `/projects/${KEY}/sprints`, { name: 'X' }]],
      ['add', (id) => ['post', `/sprints/${id}/issues`, { issueKeys: k(2) }]],
      ['remove', (id) => ['delete', `/sprints/${id}/issues/${KEY}-1`]],
      ['start', (id) => ['post', `/sprints/${id}/start`, DATES]],
      ['close', (id) => ['post', `/sprints/${id}/close`]],
    ];
    const ready = async (write: string) => {
      const { id } = await plan([1]);
      if (write === 'close') await start(id);
      return id;
    };

    it.each(
      WRITES.flatMap(([name, call]) =>
        (
          [
            ['a team member', MEMBER, 403, 'FORBIDDEN_ROLE'],
            ['another project manager', SADIA, 403, 'FORBIDDEN_ROLE'],
            ['an admin, not the manager', ADMIN, 403, 'FORBIDDEN_ROLE'],
            ['a non-member', HASAN, 404, 'NOT_FOUND'],
            ['nobody', null, 401, 'UNAUTHENTICATED'],
          ] as const
        ).map((who) => [name, ...who, call] as const),
      ),
    )(
      'TC-AGL-17.1-22: %s as %s is refused and changes nothing',
      async (name, _who, as, status, code, call) => {
        const [method, path, body] = call(await ready(name));
        await expectRefused(() => send(as, method, path, body), status, code);
      },
    );

    it.each(WRITES)(
      "TC-AGL-17.1-23: %s works for an admin who is the project's manager",
      async (name, call) => {
        const [method, path, body] = call(await ready(name));
        const setManager = (email: string) =>
          db.query('UPDATE projects SET manager_id = $2 WHERE id = $1', [
            projects[KEY],
            ids[email],
          ]);
        await setManager(ADMIN);
        try {
          const res = await send(ADMIN, method, path, body);
          expect(res.ok, JSON.stringify(res.body)).toBe(true);
        } finally {
          await setManager(MANAGER);
        }
      },
    );

    it('TC-AGL-17.1-24: members and an admin read sprints; a non-member gets the same 404 as for an unknown sprint', async () => {
      const { id } = await plan([1]);
      const paths = [`/projects/${KEY}/sprints`, `/sprints/${id}`];

      for (const path of paths) {
        for (const as of [MANAGER, MEMBER, SADIA, ADMIN]) {
          expect((await send(as, 'get', path)).status, `${as} ${path}`).toBe(
            200,
          );
        }
        expect((await send(HASAN, 'get', path)).status).toBe(404);
        expect((await send(null, 'get', path)).status).toBe(401);
      }
      const detail = async (as: string, sprint: string) => {
        const res = await send(as, 'get', `/sprints/${sprint}`);
        return [res.status, (res.body as { detail: string }).detail];
      };
      const hidden = await detail(HASAN, id);
      expect(await detail(HASAN, '999999999999')).toEqual(hidden);
      expect(await detail(MANAGER, 'abc')).toEqual(hidden);
    });

    it('TC-AGL-17.1-25: an archived project can be read, but every change is 409 PROJECT_ARCHIVED', async () => {
      const sprint = async (status: string) =>
        (
          await db.query<{ id: string }>(
            `INSERT INTO sprints (project_id, name, status, start_date, end_date)
             VALUES ($1, 'Kept', $2::sprint_status, '2027-01-04', '2027-01-15')
             RETURNING id`,
            [projects[ARCHIVED], status],
          )
        )[0].id;
      const planned = await sprint('PLANNED');
      const active = await sprint('ACTIVE');

      for (const call of [
        () =>
          send(MANAGER, 'post', `/projects/${ARCHIVED}/sprints`, { name: 'X' }),
        () =>
          send(MANAGER, 'post', `/sprints/${planned}/issues`, {
            issueKeys: [`${ARCHIVED}-1`],
          }),
        () =>
          send(MANAGER, 'delete', `/sprints/${planned}/issues/${ARCHIVED}-1`),
        () => send(MANAGER, 'post', `/sprints/${planned}/start`, DATES),
        () => send(MANAGER, 'post', `/sprints/${active}/close`),
      ]) {
        await expectRefused(call, 409, 'PROJECT_ARCHIVED');
      }
      await send(MEMBER, 'get', `/sprints/${planned}`).expect(200);
      await send(MEMBER, 'get', `/projects/${ARCHIVED}/sprints`).expect(200);
    });
  });
});
