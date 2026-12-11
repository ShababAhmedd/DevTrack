import { INestApplication } from '@nestjs/common';
import { App } from 'supertest/types.js';
import { DatabaseService } from '../src/database/database.service.js';
import { recordIssueChanges } from '../src/issues/activity.js';
import { IssuesService } from '../src/issues/issues.service.js';
import { SEED_USERS } from './utils/auth.js';
import { testDb } from './utils/db.js';
import { createTestApp } from './utils/test-app.js';

// AGL-13.1: issue keys (FR-ISS-01, BR-05) and the activity log (FR-ACT-01,
// FR-ACT-02, BR-12), against the real database.
//
// The app login may not delete activities, so a project that has any can never
// be deleted again. These tests therefore share one project, KEYTEST, created on
// the first run and kept. Each test reads its counter first and checks numbers
// relative to it, so the tests pass on every run.
const KEY = 'KEYTEST';

describe('Issue keys and activity log (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let issues: IssuesService;
  let projectId: string;
  let rahimId: string;
  let karim: { id: string; name: string };

  const nextNumber = async () =>
    (
      await db.query<{ n: number }>(
        'SELECT next_issue_number AS n FROM projects WHERE id = $1',
        [projectId],
      )
    )[0].n;
  const activitiesOf = (issueId: string) =>
    db.query<{
      action: string;
      field: string | null;
      old_value: string | null;
      new_value: string | null;
      actor_id: string;
    }>(
      `SELECT action, field, old_value, new_value, actor_id FROM activities
        WHERE entity_type = 'ISSUE' AND entity_id = $1 ORDER BY id`,
      [issueId],
    );

  beforeAll(async () => {
    app = await createTestApp();
    db = testDb(app);
    issues = app.get(IssuesService);
    const users = await db.query<{
      id: string;
      email: string;
      full_name: string;
    }>('SELECT id, email, full_name FROM users WHERE email = ANY($1)', [
      [SEED_USERS.manager, SEED_USERS.member],
    ]);
    rahimId = users.find((u) => u.email === SEED_USERS.manager)!.id;
    const k = users.find((u) => u.email === SEED_USERS.member)!;
    karim = { id: k.id, name: k.full_name };

    await db.query(
      `INSERT INTO projects (key, name, start_date, end_date, manager_id)
       VALUES ($1, 'Issue keys test', '2026-11-02', '2027-01-22', $2)
       ON CONFLICT DO NOTHING`,
      [KEY, rahimId],
    );
    projectId = (
      await db.query<{ id: string }>('SELECT id FROM projects WHERE key = $1', [
        KEY,
      ])
    )[0].id;
    await db.query(
      `INSERT INTO project_members (project_id, user_id) VALUES ($1, $2), ($1, $3)
       ON CONFLICT DO NOTHING`,
      [projectId, rahimId, karim.id],
    );
  });
  afterAll(async () => {
    await app?.close();
  });

  it('TC-AGL-13.1-01: a new issue gets the next key, To Do, version 1 and a CREATED activity', async () => {
    const n = await nextNumber();

    const issue = await issues.create(
      projectId,
      { type: 'STORY', title: 'Customer registration' },
      rahimId,
    );

    expect(issue).toMatchObject({
      key: `${KEY}-${n}`,
      number: n,
      type: 'STORY',
      status: 'TO_DO',
      priority: 'MEDIUM',
      storyPoints: null,
      assigneeId: null,
      reporterId: rahimId,
      version: 1,
    });
    expect(await nextNumber()).toBe(n + 1);
    expect(await activitiesOf(issue.id)).toEqual([
      {
        action: 'CREATED',
        field: null,
        old_value: null,
        new_value: null,
        actor_id: rahimId,
      },
    ]);
  });

  it('TC-AGL-13.1-02: two creates in a row get consecutive keys', async () => {
    const n = await nextNumber();

    const story = await issues.create(
      projectId,
      { type: 'STORY', title: 'Customer registration' },
      rahimId,
    );
    const task = await issues.create(
      projectId,
      { type: 'TASK', title: 'Set up email templates' },
      rahimId,
    );

    expect([story.key, task.key]).toEqual([`${KEY}-${n}`, `${KEY}-${n + 1}`]);
  });

  it('TC-AGL-13.1-03: 20 issues created at the same time get 20 distinct consecutive keys', async () => {
    const n = await nextNumber();

    const created = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        issues.create(
          projectId,
          { type: 'TASK', title: `Parallel create ${i + 1}` },
          rahimId,
        ),
      ),
    );

    const numbers = created.map((c) => c.number).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 20 }, (_, i) => n + i));
    expect(await nextNumber()).toBe(n + 20);
    const createdRows = await db.query<{ count: string }>(
      `SELECT count(*) FROM activities
        WHERE entity_type = 'ISSUE' AND action = 'CREATED' AND entity_id = ANY($1::bigint[])`,
      [created.map((c) => c.id)],
    );
    expect(createdRows[0].count).toBe('20');
  });

  it.each([
    [
      { type: 'TASK' as const, title: 'Bad points', storyPoints: 4 },
      'story points 4 (BR-07)',
    ],
    [{ type: 'TASK' as const, title: '   ' }, 'a blank title'],
  ])(
    'TC-AGL-13.1-04: a failed create (%j, %s) leaves no issue, no activity and no used number',
    async (input) => {
      const n = await nextNumber();
      const issuesBefore = await db.query<{ count: string }>(
        'SELECT count(*) FROM issues WHERE project_id = $1',
        [projectId],
      );
      const activitiesBefore = await db.query<{ count: string }>(
        'SELECT count(*) FROM activities WHERE project_id = $1',
        [projectId],
      );

      await expect(issues.create(projectId, input, rahimId)).rejects.toThrow();

      expect(await nextNumber()).toBe(n);
      expect(
        await db.query('SELECT count(*) FROM issues WHERE project_id = $1', [
          projectId,
        ]),
      ).toEqual(issuesBefore);
      expect(
        await db.query(
          'SELECT count(*) FROM activities WHERE project_id = $1',
          [projectId],
        ),
      ).toEqual(activitiesBefore);
      const next = await issues.create(
        projectId,
        { type: 'TASK', title: 'After a failure' },
        rahimId,
      );
      expect(next.number).toBe(n);
    },
  );

  it('TC-AGL-13.1-05: each changed field (assignee, status, priority, points, sprint) writes its activity row', async () => {
    const issue = await issues.create(
      projectId,
      { type: 'STORY', title: 'Tracked changes' },
      rahimId,
    );
    const sprint = (
      await db.query<{ id: string; name: string }>(
        `INSERT INTO sprints (project_id, name, start_date, end_date)
         VALUES ($1, 'KEYTEST Sprint', '2026-11-08', '2026-11-21') RETURNING id, name`,
        [projectId],
      )
    )[0];

    const written = await db.transaction((query) =>
      recordIssueChanges(query, {
        projectId,
        issueId: issue.id,
        actorId: rahimId,
        before: {
          assigneeId: null,
          status: 'TO_DO',
          priority: 'MEDIUM',
          storyPoints: null,
          sprintId: null,
        },
        after: {
          assigneeId: karim.id,
          status: 'IN_PROGRESS',
          priority: 'HIGH',
          storyPoints: 5,
          sprintId: sprint.id,
        },
      }),
    );
    await db.query('DELETE FROM sprints WHERE id = $1', [sprint.id]);

    expect(written).toBe(5);
    const rows = (await activitiesOf(issue.id)).filter(
      (a) => a.action === 'FIELD_CHANGED',
    );
    expect(rows).toEqual([
      {
        action: 'FIELD_CHANGED',
        field: 'assignee',
        old_value: null,
        new_value: karim.name,
        actor_id: rahimId,
      },
      {
        action: 'FIELD_CHANGED',
        field: 'status',
        old_value: 'TO_DO',
        new_value: 'IN_PROGRESS',
        actor_id: rahimId,
      },
      {
        action: 'FIELD_CHANGED',
        field: 'priority',
        old_value: 'MEDIUM',
        new_value: 'HIGH',
        actor_id: rahimId,
      },
      {
        action: 'FIELD_CHANGED',
        field: 'story_points',
        old_value: null,
        new_value: '5',
        actor_id: rahimId,
      },
      {
        action: 'FIELD_CHANGED',
        field: 'sprint',
        old_value: null,
        new_value: 'KEYTEST Sprint',
        actor_id: rahimId,
      },
    ]);
  });

  it('TC-AGL-13.1-06: activity rows roll back with a change that fails', async () => {
    const issue = await issues.create(
      projectId,
      { type: 'TASK', title: 'Rolled back change' },
      rahimId,
    );

    await expect(
      db.transaction(async (query) => {
        await recordIssueChanges(query, {
          projectId,
          issueId: issue.id,
          actorId: rahimId,
          before: {
            assigneeId: null,
            status: 'TO_DO',
            priority: 'MEDIUM',
            storyPoints: null,
            sprintId: null,
          },
          after: {
            assigneeId: null,
            status: 'TO_DO',
            priority: 'LOW',
            storyPoints: null,
            sprintId: null,
          },
        });
        throw new Error('the change itself failed');
      }),
    ).rejects.toThrow('the change itself failed');

    expect((await activitiesOf(issue.id)).map((a) => a.action)).toEqual([
      'CREATED',
    ]);
  });

  it.each([
    [
      'UPDATE',
      `UPDATE activities SET new_value = 'tampered' WHERE project_id = $1`,
    ],
    ['DELETE', 'DELETE FROM activities WHERE project_id = $1'],
  ])(
    'TC-AGL-13.1-07: the app database user cannot %s activities (FR-ACT-02, BR-12)',
    async (_op, sql) => {
      const before = await db.query(
        'SELECT * FROM activities WHERE project_id = $1 ORDER BY id',
        [projectId],
      );

      await expect(db.query(sql, [projectId])).rejects.toThrow(
        /permission denied/,
      );

      expect(
        await db.query(
          'SELECT * FROM activities WHERE project_id = $1 ORDER BY id',
          [projectId],
        ),
      ).toEqual(before);
    },
  );

  // BR-15, FR-PRJ-02: an archived project is read-only, so it gets no new issue
  // (409 PROJECT_ARCHIVED), and a missing project is 404. Neither uses a number.
  // KEYARCH is kept like KEYTEST; it never gets an issue or an activity.
  it('TC-AGL-13.1-08: no issue in an archived project (409) or a missing one (404)', async () => {
    await db.query(
      `INSERT INTO projects (key, name, start_date, end_date, manager_id, is_archived)
       VALUES ('KEYARCH', 'Archived issue keys test', '2026-11-02', '2027-01-22', $1, TRUE)
       ON CONFLICT DO NOTHING`,
      [rahimId],
    );
    const [archived] = await db.query<{ id: string; n: number }>(
      `SELECT id, next_issue_number AS n FROM projects WHERE key = 'KEYARCH'`,
    );

    await expect(
      issues.create(archived.id, { type: 'TASK', title: 'Too late' }, rahimId),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'PROJECT_ARCHIVED' }),
    });
    await expect(
      issues.create('999999999', { type: 'TASK', title: 'Nowhere' }, rahimId),
    ).rejects.toMatchObject({
      status: 404,
      response: expect.objectContaining({ code: 'NOT_FOUND' }),
    });

    const [after] = await db.query<{ n: number }>(
      'SELECT next_issue_number AS n FROM projects WHERE id = $1',
      [archived.id],
    );
    expect(after.n).toBe(archived.n);
    expect(
      await db.query(
        'SELECT count(*)::int AS c FROM issues WHERE project_id = $1',
        [archived.id],
      ),
    ).toEqual([{ c: 0 }]);
    expect(
      await db.query(
        'SELECT count(*)::int AS c FROM activities WHERE project_id = $1',
        [archived.id],
      ),
    ).toEqual([{ c: 0 }]);
  });
});
