import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { assertAssignableMember } from '../src/projects/project-access.js';
import { loginAs, SEED_USERS } from './utils/auth.js';
import { createAdminDb, testDb, type AdminDb } from './utils/db.js';
import { createTestApp } from './utils/test-app.js';

// AGL-11.3 (FR-PRJ-03, FR-PRJ-04, BR-03, BR-06): add and remove project members.
const PREFIX = 'members-e2e-';
const email = (n: string) => `${PREFIX}${n}@devtrack.test`;
const randomKey = () =>
  'MB' +
  Array.from({ length: 6 }, () =>
    String.fromCharCode(65 + Math.floor(Math.random() * 26)),
  ).join('');

describe('Project members (e2e)', () => {
  let app: INestApplication<App>;
  const ids: Record<string, string> = {};
  const tokens: Record<string, string> = {};
  let key = '';
  let key2 = '';

  const db = () => testDb(app);
  // Owner connection for clean-up only: devtrack_app cannot delete activities.
  let admin: AdminDb;
  const call = (who: string, method: 'get' | 'post' | 'delete', path: string) =>
    request(app.getHttpServer())
      [method](`/api/v1/projects${path}`)
      .set('Authorization', `Bearer ${tokens[who]}`);

  async function cleanup() {
    const mine = `(SELECT id FROM users WHERE email LIKE '${PREFIX}%')`;
    const theirs = `(SELECT id FROM projects WHERE manager_id IN ${mine})`;
    await admin.query(`DELETE FROM issues WHERE project_id IN ${theirs}`);
    await admin.query(`DELETE FROM activities WHERE project_id IN ${theirs}`);
    await admin.query(
      `DELETE FROM project_members WHERE project_id IN ${theirs}`,
    );
    await admin.query(`DELETE FROM project_members WHERE user_id IN ${mine}`);
    await admin.query(`DELETE FROM projects WHERE manager_id IN ${mine}`);
    await admin.query(`DELETE FROM refresh_tokens WHERE user_id IN ${mine}`);
    await admin.query(`DELETE FROM sessions WHERE user_id IN ${mine}`);
    await admin.query(`DELETE FROM users WHERE email LIKE '${PREFIX}%'`);
  }

  beforeAll(async () => {
    app = await createTestApp();
    admin = createAdminDb();
    await cleanup();
    const roles = {
      manager: 'PROJECT_MANAGER',
      other: 'PROJECT_MANAGER',
      karim: 'TEAM_MEMBER',
      outsider: 'TEAM_MEMBER',
      gone: 'TEAM_MEMBER',
    } as const;
    for (const [name, role] of Object.entries(roles)) {
      const rows = await db().query<{ id: string }>(
        `INSERT INTO users (full_name, email, role, password_hash, must_reset_pw, is_active)
         SELECT $1, $2, $3::system_role, password_hash, FALSE, $5
           FROM users WHERE email = $4 RETURNING id`,
        [
          `Members ${name}`,
          email(name),
          role,
          SEED_USERS.admin,
          name !== 'gone',
        ],
      );
      ids[name] = rows[0].id;
    }
    for (const name of ['manager', 'other', 'karim', 'outsider']) {
      tokens[name] = (await loginAs(app, email(name))).accessToken;
    }
    tokens.admin = (await loginAs(app, SEED_USERS.admin)).accessToken;
    key = randomKey();
    key2 = randomKey();
    for (const k of [key, key2]) {
      await request(app.getHttpServer())
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${tokens.manager}`)
        .send({
          name: 'M',
          key: k,
          startDate: '2026-11-02',
          endDate: '2027-01-22',
        })
        .expect(201);
    }
  });

  afterAll(async () => {
    if (app) {
      await cleanup();
      await app.close();
    }
    await admin?.end();
  });

  it('manager adds a member twice: no error, no duplicate row, listed once', async () => {
    await call('manager', 'post', `/${key}/members`)
      .send({ userIds: [ids.karim] })
      .expect(200);
    const again = await call('manager', 'post', `/${key}/members`)
      .send({ userIds: [ids.karim, ids.karim] })
      .expect(200);
    const rows = (again.body as { id: string }[]).filter(
      (m) => m.id === ids.karim,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'Members karim',
      email: email('karim'),
      role: 'TEAM_MEMBER',
    });
    expect(rows[0]).toHaveProperty('addedAt');
  });

  it('a member lists members; a non-member gets 404 on every members route', async () => {
    await call('karim', 'get', `/${key}/members`).expect(200);
    for (const [m, p] of [
      ['get', `/${key}/members`],
      ['post', `/${key}/members`],
      ['delete', `/${key}/members/${ids.karim}`],
      ['get', `/${key}`],
    ] as const) {
      const res = await call('outsider', m, p).send({
        userIds: [ids.outsider],
      });
      expect(res.status, `${m} ${p}`).toBe(404);
    }
  });

  it('a plain member cannot add or remove (403); another manager sees 404', async () => {
    await call('karim', 'post', `/${key}/members`)
      .send({ userIds: [ids.outsider] })
      .expect(403);
    await call('karim', 'delete', `/${key}/members/${ids.karim}`).expect(403);
    await call('other', 'post', `/${key}/members`)
      .send({ userIds: [ids.outsider] })
      .expect(404);
  });

  it('an unknown or inactive user returns 400 VALIDATION_FAILED and nobody is added', async () => {
    for (const bad of [ids.gone, '999999999']) {
      const res = await call('manager', 'post', `/${key}/members`).send({
        userIds: [ids.outsider, bad],
      });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        code: 'VALIDATION_FAILED',
        field: 'userIds',
      });
    }
    const rows = await db().query(
      `SELECT 1 FROM project_members m JOIN projects p ON p.id = m.project_id
        WHERE p.key = $1 AND m.user_id = $2`,
      [key, ids.outsider],
    );
    expect(rows).toEqual([]);
  });

  it('one person in many projects sees all of them in GET /projects', async () => {
    await call('admin', 'post', `/${key2}/members`)
      .send({ userIds: [ids.karim] })
      .expect(200);
    const res = await call('karim', 'get', '');
    const keys = (res.body as { items: { key: string }[] }).items.map(
      (p) => p.key,
    );
    expect(keys).toEqual(expect.arrayContaining([key, key2]));
  });

  it('the manager cannot be removed', async () => {
    const res = await call('admin', 'delete', `/${key}/members/${ids.manager}`);
    expect(res.status).toBe(422);
  });

  it('removal deletes the row and keeps the name in the history', async () => {
    await call('manager', 'delete', `/${key}/members/${ids.karim}`).expect(204);
    await call('karim', 'get', `/${key}`).expect(404);
    await call('manager', 'delete', `/${key}/members/${ids.karim}`).expect(404);
    const log = await db().query<{ old_value: string }>(
      `SELECT a.old_value FROM activities a JOIN projects p ON p.id = a.project_id
        WHERE p.key = $1 AND a.action = 'MEMBER_REMOVED'`,
      [key],
    );
    expect(log).toEqual([{ old_value: 'Members karim' }]);
    // Still a member of the other project.
    await call('karim', 'get', `/${key2}`).expect(200);
  });

  it('an archived project refuses member changes with 409 PROJECT_ARCHIVED', async () => {
    await db().query(`UPDATE projects SET is_archived = TRUE WHERE key = $1`, [
      key,
    ]);
    const add = await call('manager', 'post', `/${key}/members`).send({
      userIds: [ids.outsider],
    });
    expect(add.status).toBe(409);
    expect((add.body as { code: string }).code).toBe('PROJECT_ARCHIVED');
    const del = await call('manager', 'delete', `/${key}/members/${ids.karim}`);
    expect(del.status).toBe(409);
  });

  // BR-06: removal unassigns only that user's issues of that project.
  it('removal sets assignee_id to NULL on that project only, other issues stay', async () => {
    const [p1, p2] = await Promise.all(
      [key, key2].map((k) =>
        db().query<{ id: string }>('SELECT id FROM projects WHERE key = $1', [
          k,
        ]),
      ),
    );
    await db().query(
      `UPDATE projects SET is_archived = FALSE WHERE key = ANY($1)`,
      [[key, key2]],
    );
    await call('manager', 'post', `/${key}/members`)
      .send({ userIds: [ids.karim, ids.outsider] })
      .expect(200);
    await call('manager', 'post', `/${key2}/members`)
      .send({ userIds: [ids.karim] })
      .expect(200);

    const add = (project: string, n: number, assignee: string | null) =>
      db().query(
        `INSERT INTO issues (project_id, number, type, title, reporter_id, backlog_rank, assignee_id)
         VALUES ($1, $2::int, 'TASK', 'T', $3, $2::int, $4)`,
        [project, n, ids.manager, assignee],
      );
    await add(p1[0].id, 1, ids.karim); // must become unassigned
    await add(p1[0].id, 2, ids.outsider); // another person: unchanged
    await add(p1[0].id, 3, null); // already unassigned
    await add(p2[0].id, 1, ids.karim); // same person, other project: unchanged

    await call('manager', 'delete', `/${key}/members/${ids.karim}`).expect(204);

    const rows = await db().query<{
      pid: string;
      number: number;
      assignee_id: string | null;
    }>(
      `SELECT project_id AS pid, number, assignee_id FROM issues
        WHERE project_id IN ($1, $2) ORDER BY project_id, number`,
      [p1[0].id, p2[0].id],
    );
    expect(rows.map((r) => [r.pid, r.number, r.assignee_id])).toEqual([
      [p1[0].id, 1, null],
      [p1[0].id, 2, ids.outsider],
      [p1[0].id, 3, null],
      [p2[0].id, 1, ids.karim],
    ]);

    // BR-04 / FR-ISS-04: only the unassigned issue gets a new version and one
    // assignee history row that keeps the person's name.
    const history = await db().query<{
      number: number;
      version: number;
      old_value: string | null;
      new_value: string | null;
    }>(
      `SELECT i.number, i.version, a.old_value, a.new_value
         FROM issues i
         LEFT JOIN activities a
           ON a.entity_type = 'ISSUE' AND a.entity_id = i.id AND a.field = 'assignee'
        WHERE i.project_id = $1 ORDER BY i.number`,
      [p1[0].id],
    );
    expect(
      history.map((h) => [h.number, h.version, h.old_value, h.new_value]),
    ).toEqual([
      [1, 2, 'Members karim', null],
      [2, 1, null, null],
      [3, 1, null, null],
    ]);
  });

  // Contract: a body that is not a list of user ids is 400 VALIDATION_FAILED
  // (SRS 5.3). An unknown or inactive user in userIds is the same 400.
  it.each([
    ['no body', {}],
    ['not an array', { userIds: '5' }],
    ['empty array', { userIds: [] }],
    ['non-numeric id', { userIds: ['abc'] }],
    ['id with leading zero', { userIds: ['05'] }],
    ['number instead of string', { userIds: [5] }],
    [
      'more than 50 ids',
      { userIds: Array.from({ length: 51 }, (_, i) => String(i + 1)) },
    ],
  ])(
    'malformed body (%s) returns 400 VALIDATION_FAILED',
    async (_name, body) => {
      const res = await call('manager', 'post', `/${key}/members`).send(body);
      expect(res.status).toBe(400);
      expect(res.headers['content-type']).toContain('application/problem+json');
      expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect((res.body as { requestId?: string }).requestId).toBeTruthy();
    },
  );

  it('removing a non-numeric user id returns 404', async () => {
    const res = await call('manager', 'delete', `/${key}/members/abc`);
    expect(res.status).toBe(404);
  });

  // An existing member who was deactivated later: re-adding is still idempotent.
  // The repeat does not write a second MEMBER_ADDED history row.
  it('re-adding a deactivated existing member returns 200 and logs no second add', async () => {
    await db().query('UPDATE users SET is_active = FALSE WHERE id = $1', [
      ids.outsider,
    ]);
    try {
      await call('manager', 'post', `/${key}/members`)
        .send({ userIds: [ids.outsider] })
        .expect(200);
    } finally {
      await db().query('UPDATE users SET is_active = TRUE WHERE id = $1', [
        ids.outsider,
      ]);
    }
    const added = await db().query(
      `SELECT 1 FROM activities a JOIN projects p ON p.id = a.project_id
        WHERE p.key = $1 AND a.action = 'MEMBER_ADDED' AND a.new_value = 'Members outsider'`,
      [key],
    );
    expect(added).toHaveLength(1);
  });

  // BR-06: an assignment that checked membership (assertAssignableMember, FOR SHARE)
  // must not be lost when the member is removed at the same moment. The removal
  // waits for the assigning transaction, then unassigns the new issue as well.
  it('removal waits for a concurrent assignment and then unassigns it too', async () => {
    await call('manager', 'post', `/${key}/members`)
      .send({ userIds: [ids.karim] })
      .expect(200);
    const p = await db().query<{ id: string }>(
      'SELECT id FROM projects WHERE key = $1',
      [key],
    );
    const projectId = p[0].id;

    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let assigned!: () => void;
    const assignedSignal = new Promise<void>((resolve) => (assigned = resolve));

    const assigning = db().transaction(async (q) => {
      await assertAssignableMember(q, projectId, ids.karim);
      await q(
        `INSERT INTO issues (project_id, number, type, title, reporter_id, backlog_rank, assignee_id)
         VALUES ($1, 99, 'TASK', 'Race', $2, 99, $3)`,
        [projectId, ids.manager, ids.karim],
      );
      assigned();
      await gate; // keep the transaction open
    });
    await assignedSignal;

    let removalDone = false;
    const removal = call(
      'manager',
      'delete',
      `/${key}/members/${ids.karim}`,
    ).then((res) => {
      removalDone = true;
      return res;
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(removalDone).toBe(false); // blocked by the lock

    release();
    await assigning;
    const res = await removal;
    expect(res.status).toBe(204);

    const rows = await db().query<{ assignee_id: string | null }>(
      'SELECT assignee_id FROM issues WHERE project_id = $1 AND number = 99',
      [projectId],
    );
    expect(rows).toEqual([{ assignee_id: null }]);
  });
});
