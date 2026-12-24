import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { DatabaseService } from '../src/database/database.service.js';
import { loginAs, SEED_USERS } from './utils/auth.js';
import { testDb } from './utils/db.js';
import { createTestApp } from './utils/test-app.js';

// AGL-14.3: PATCH /issues/{key} (FR-ISS-02, 04, 05, FR-BUG-01, FR-ACT-01,
// BR-03, BR-04, BR-06, BR-07, BR-15, SRS 1.3 and 2.2).
// Uses its own kept projects: ISSEDIT (Rahim manages; Karim and Nila are
// members) and ISSEDARCH (archived after its issue is made).
const KEY = 'ISSEDIT';
const ARCHIVED = 'ISSEDARCH';
const NILA = 'nila@devtrack.local'; // team member of ISSEDIT
const HASAN = 'hasan@devtrack.local'; // not a member

interface Issue {
  id: string;
  key: string;
  version: number;
}

describe('Edit issue API (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  const ids: Record<string, string> = {};
  const token: Record<string, string> = {};

  const api = () => request(app.getHttpServer());
  const patch = (as: string, key: string, body: object, ifMatch?: string) => {
    const req = api()
      .patch(`/api/v1/issues/${key}`)
      .set('Authorization', `Bearer ${token[as]}`);
    if (ifMatch !== undefined) req.set('If-Match', ifMatch);
    return req.send(body);
  };
  const create = async (body: object, project = KEY): Promise<Issue> =>
    (
      await api()
        .post(`/api/v1/projects/${project}/issues`)
        .set('Authorization', `Bearer ${token[SEED_USERS.manager]}`)
        .send(body)
        .expect(201)
    ).body as Issue;
  const row = async (id: string) =>
    (
      await db.query<{
        title: string;
        priority: string;
        story_points: number | null;
        assignee_id: string | null;
        version: number;
      }>(
        'SELECT title, priority, story_points, assignee_id, version FROM issues WHERE id = $1',
        [id],
      )
    )[0];
  const history = (id: string) =>
    db.query<{
      field: string;
      old_value: string | null;
      new_value: string | null;
      actor_id: string;
    }>(
      `SELECT field, old_value, new_value, actor_id FROM activities
        WHERE entity_type = 'ISSUE' AND entity_id = $1 AND action = 'FIELD_CHANGED'
        ORDER BY id`,
      [id],
    );

  beforeAll(async () => {
    app = await createTestApp();
    db = testDb(app);
    const users = await db.query<{ id: string; email: string }>(
      'SELECT id, email FROM users WHERE email = ANY($1)',
      [[SEED_USERS.admin, SEED_USERS.manager, SEED_USERS.member, NILA, HASAN]],
    );
    for (const u of users) ids[u.email] = u.id;
    for (const key of [KEY, ARCHIVED]) {
      await db.query(
        `INSERT INTO projects (key, name, start_date, end_date, manager_id)
         VALUES ($1, 'Issue edit test', '2026-11-02', '2027-01-22', $2)
         ON CONFLICT DO NOTHING`,
        [key, ids[SEED_USERS.manager]],
      );
      // Open again, so an issue can be made in it on every run.
      await db.query('UPDATE projects SET is_archived = false WHERE key = $1', [
        key,
      ]);
      await db.query(
        `INSERT INTO project_members (project_id, user_id)
         SELECT p.id, u FROM projects p, unnest($2::bigint[]) AS u
          WHERE p.key = $1 ON CONFLICT DO NOTHING`,
        [key, [ids[SEED_USERS.manager], ids[SEED_USERS.member], ids[NILA]]],
      );
    }
    for (const email of [
      SEED_USERS.admin,
      SEED_USERS.manager,
      SEED_USERS.member,
      NILA,
      HASAN,
    ]) {
      token[email] = (await loginAs(app, email)).accessToken;
    }
  });
  afterAll(async () => {
    await app?.close();
  });

  it('TC-AGL-14.3-01: a manager edits title, priority and points with If-Match; the version goes up and each tracked change is in the history', async () => {
    const issue = await create({ type: 'STORY', title: 'Edit me' });

    const res = await patch(
      SEED_USERS.manager,
      issue.key,
      { title: 'Edited', priority: 'HIGH', storyPoints: 5 },
      `"${issue.version}"`,
    );

    expect(res.status).toBe(200);
    expect(res.headers.etag).toBe(`"${issue.version + 1}"`);
    expect(res.body).toMatchObject({
      key: issue.key,
      title: 'Edited',
      priority: 'HIGH',
      storyPoints: 5,
      version: issue.version + 1,
    });
    expect(await row(issue.id)).toMatchObject({
      title: 'Edited',
      priority: 'HIGH',
      story_points: 5,
      version: issue.version + 1,
    });
    expect(await history(issue.id)).toEqual([
      expect.objectContaining({
        field: 'priority',
        old_value: 'MEDIUM',
        new_value: 'HIGH',
        actor_id: ids[SEED_USERS.manager],
      }),
      expect.objectContaining({
        field: 'story_points',
        old_value: null,
        new_value: '5',
      }),
    ]);
  });

  it('TC-AGL-14.3-02: an edit without If-Match gets 428 PRECONDITION_REQUIRED and changes nothing', async () => {
    const issue = await create({ type: 'TASK', title: 'No header' });

    const res = await patch(SEED_USERS.manager, issue.key, {
      priority: 'HIGH',
    });

    expect(res.status).toBe(428);
    expect(res.body).toMatchObject({
      code: 'PRECONDITION_REQUIRED',
      status: 428,
      title: 'Precondition Required',
    });
    expect(await row(issue.id)).toMatchObject({
      priority: 'MEDIUM',
      version: issue.version,
    });
  });

  it('TC-AGL-14.3-03: a stale version gets 409 VERSION_CONFLICT with the current issue; after reapplying on the new version both changes stay', async () => {
    const issue = await create({ type: 'STORY', title: 'Two editors' });
    const v = `"${issue.version}"`;

    // Rahim sets priority High; Karim, on the same version, sets a new title.
    await patch(SEED_USERS.manager, issue.key, { priority: 'HIGH' }, v).expect(
      200,
    );
    const stale = await patch(
      SEED_USERS.member,
      issue.key,
      { title: 'Karim title' },
      v,
    );

    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({
      code: 'VERSION_CONFLICT',
      detail: `${issue.key} is now at version ${issue.version + 1}; you sent version ${issue.version}.`,
      current: {
        key: issue.key,
        version: issue.version + 1,
        priority: 'HIGH',
        title: 'Two editors',
      },
      changedSince: [
        {
          field: 'priority',
          from: 'MEDIUM',
          to: 'HIGH',
          by: { id: ids[SEED_USERS.manager] },
        },
      ],
    });
    expect((await row(issue.id)).title).toBe('Two editors');

    const again = await patch(
      SEED_USERS.member,
      issue.key,
      { title: 'Karim title' },
      `"${issue.version + 1}"`,
    );
    expect(again.status).toBe(200);
    expect(await row(issue.id)).toMatchObject({
      title: 'Karim title',
      priority: 'HIGH',
      version: issue.version + 2,
    });
  });

  it('TC-AGL-14.3-04: two edits sent at the same moment on one version: one is saved, the other gets 409', async () => {
    const issue = await create({ type: 'TASK', title: 'Race' });
    const v = `"${issue.version}"`;

    const results = await Promise.all([
      patch(SEED_USERS.manager, issue.key, { priority: 'HIGH' }, v),
      patch(SEED_USERS.member, issue.key, { priority: 'LOW' }, v),
    ]);

    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    const saved = results.find((r) => r.status === 200)!.body as {
      priority: string;
    };
    expect(await row(issue.id)).toMatchObject({
      priority: saved.priority,
      version: issue.version + 1,
    });
    expect(await history(issue.id)).toHaveLength(1);
  });

  it('TC-AGL-14.3-05: a manager reassigns Karim → Nila; Nila is the only assignee and the history names both and the manager', async () => {
    const issue = await create({
      type: 'STORY',
      title: 'Reassign',
      assigneeId: ids[SEED_USERS.member],
    });

    const res = await patch(
      SEED_USERS.manager,
      issue.key,
      { assigneeId: ids[NILA] },
      `"${issue.version}"`,
    );

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ assignee: { id: ids[NILA] } });
    expect((await row(issue.id)).assignee_id).toBe(ids[NILA]);
    const names = await db.query<{ full_name: string; email: string }>(
      'SELECT full_name, email FROM users WHERE email = ANY($1)',
      [[SEED_USERS.member, NILA]],
    );
    const name = (email: string) =>
      names.find((n) => n.email === email)!.full_name;
    expect(await history(issue.id)).toEqual([
      expect.objectContaining({
        field: 'assignee',
        old_value: name(SEED_USERS.member),
        new_value: name(NILA),
        actor_id: ids[SEED_USERS.manager],
      }),
    ]);
  });

  it('TC-AGL-14.3-06: assigning a user who is not a member gets 422 ASSIGNEE_NOT_MEMBER and changes nothing', async () => {
    const issue = await create({ type: 'TASK', title: 'Outsider' });

    const res = await patch(
      SEED_USERS.manager,
      issue.key,
      { assigneeId: ids[HASAN] },
      `"${issue.version}"`,
    );

    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: 'ASSIGNEE_NOT_MEMBER' });
    expect(await row(issue.id)).toMatchObject({
      assignee_id: null,
      version: issue.version,
    });
  });

  it('TC-AGL-14.3-07: points 4 and 0 get 422 INVALID_POINTS; 21 is saved; null clears them', async () => {
    const issue = await create({ type: 'STORY', title: 'Points' });

    for (const points of [4, 0]) {
      const bad = await patch(
        SEED_USERS.manager,
        issue.key,
        { storyPoints: points },
        `"${issue.version}"`,
      );
      expect(bad.status).toBe(422);
      expect(bad.body).toMatchObject({
        code: 'INVALID_POINTS',
        field: 'storyPoints',
      });
    }
    await patch(
      SEED_USERS.manager,
      issue.key,
      { storyPoints: 21 },
      `"${issue.version}"`,
    ).expect(200);
    expect((await row(issue.id)).story_points).toBe(21);

    await patch(
      SEED_USERS.manager,
      issue.key,
      { storyPoints: null },
      `"${issue.version + 1}"`,
    ).expect(200);
    expect((await row(issue.id)).story_points).toBeNull();
  });

  it('TC-AGL-14.3-08: a team member may edit fields and assign only themselves, but may not set points or assign someone else (403)', async () => {
    const issue = await create({ type: 'TASK', title: 'Team member' });
    let version = issue.version;
    const asKarim = (body: object) =>
      patch(SEED_USERS.member, issue.key, body, `"${version}"`);

    const points = await asKarim({ storyPoints: 3 });
    expect(points.status).toBe(403);
    expect(points.body).toMatchObject({ code: 'FORBIDDEN_ROLE' });

    const other = await asKarim({ assigneeId: ids[NILA] });
    expect(other.status).toBe(403);
    expect((await row(issue.id)).version).toBe(version);

    for (const body of [
      { assigneeId: ids[SEED_USERS.member] },
      { title: 'Karim edited' },
      { assigneeId: null },
    ]) {
      const res = await asKarim(body);
      expect(res.status).toBe(200);
      version += 1;
    }
    expect(await row(issue.id)).toMatchObject({
      title: 'Karim edited',
      assignee_id: null,
      version,
    });
  });

  it('TC-AGL-14.3-09: a Bug edits its reproduction fields; a Story refuses bug fields and a blank field is refused (422)', async () => {
    const bug = await create({
      type: 'BUG',
      title: 'Bug to edit',
      environment: 'Staging',
      stepsToReproduce: 'Step 1',
      expectedResult: 'Works',
      actualResult: 'Fails',
      severity: 'MINOR',
    });
    const res = await patch(
      SEED_USERS.manager,
      bug.key,
      { severity: 'MAJOR', stepsToReproduce: 'Step 1, then step 2' },
      `"${bug.version}"`,
    );
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      version: bug.version + 1,
      bug: {
        environment: 'Staging',
        stepsToReproduce: 'Step 1, then step 2',
        severity: 'MAJOR',
      },
    });

    const blank = await patch(
      SEED_USERS.manager,
      bug.key,
      { actualResult: '  ' },
      `"${bug.version + 1}"`,
    );
    expect(blank.status).toBe(422);
    expect(blank.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      field: 'actualResult',
    });

    const story = await create({ type: 'STORY', title: 'Not a bug' });
    const onStory = await patch(
      SEED_USERS.manager,
      story.key,
      { severity: 'MAJOR' },
      `"${story.version}"`,
    );
    expect(onStory.status).toBe(422);
    expect(onStory.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      field: 'severity',
    });
    expect((await row(story.id)).version).toBe(story.version);
  });

  it('TC-AGL-14.3-10: type and status cannot be changed here, an empty body or blank title is refused, and a bad If-Match gets 400', async () => {
    const issue = await create({ type: 'STORY', title: 'Rules' });
    const v = `"${issue.version}"`;

    for (const [body, field] of [
      [{ type: 'BUG' }, 'type'],
      [{ status: 'DONE' }, 'status'],
      [{}, 'body'],
      [{ title: ' ' }, 'title'],
    ] as const) {
      const res = await patch(SEED_USERS.manager, issue.key, body, v);
      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED', field });
    }
    for (const bad of ['abc', '*', '"0"']) {
      const res = await patch(
        SEED_USERS.manager,
        issue.key,
        { priority: 'LOW' },
        bad,
      );
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ field: 'If-Match' });
    }
    expect((await row(issue.id)).version).toBe(issue.version);

    // A weak tag is read the same way.
    await patch(
      SEED_USERS.manager,
      issue.key,
      { priority: 'LOW' },
      `W/"${issue.version}"`,
    ).expect(200);
  });

  it('TC-AGL-14.3-11: a non-member gets 404 like a missing issue, even without If-Match; an admin who is not a member can edit', async () => {
    const issue = await create({ type: 'TASK', title: 'Access' });

    for (const res of [
      await patch(HASAN, issue.key, { priority: 'HIGH' }, `"${issue.version}"`),
      await patch(HASAN, issue.key, { priority: 'HIGH' }),
      await patch(
        SEED_USERS.manager,
        `${KEY}-999999`,
        { priority: 'HIGH' },
        '"1"',
      ),
      await patch(SEED_USERS.manager, 'not-a-key', { priority: 'HIGH' }, '"1"'),
    ]) {
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'NOT_FOUND' });
    }
    expect((await row(issue.id)).priority).toBe('MEDIUM');

    await patch(
      SEED_USERS.admin,
      issue.key,
      { priority: 'HIGH' },
      `"${issue.version}"`,
    ).expect(200);
  });

  it('TC-AGL-14.3-12: an issue in an archived project cannot be edited (409 PROJECT_ARCHIVED)', async () => {
    const issue = await create({ type: 'TASK', title: 'Archived' }, ARCHIVED);
    await db.query('UPDATE projects SET is_archived = true WHERE key = $1', [
      ARCHIVED,
    ]);

    const res = await patch(
      SEED_USERS.manager,
      issue.key,
      { title: 'Changed' },
      `"${issue.version}"`,
    );

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'PROJECT_ARCHIVED' });
    expect(await row(issue.id)).toMatchObject({
      title: 'Archived',
      version: issue.version,
    });
  });

  it('TC-AGL-14.3-13: sending the values the issue already has saves nothing: same version, no history', async () => {
    const issue = await create({
      type: 'STORY',
      title: 'Same',
      priority: 'LOW',
    });

    const res = await patch(
      SEED_USERS.manager,
      issue.key,
      { title: 'Same', priority: 'LOW' },
      `"${issue.version}"`,
    );

    expect(res.status).toBe(200);
    expect(res.headers.etag).toBe(`"${issue.version}"`);
    expect((await row(issue.id)).version).toBe(issue.version);
    expect(await history(issue.id)).toHaveLength(0);
  });

  it('TC-AGL-14.3-14: an edit without a login gets 401', async () => {
    const issue = await create({ type: 'TASK', title: 'No login' });

    const res = await api()
      .patch(`/api/v1/issues/${issue.key}`)
      .set('If-Match', `"${issue.version}"`)
      .send({ priority: 'HIGH' });

    expect(res.status).toBe(401);
  });
});
