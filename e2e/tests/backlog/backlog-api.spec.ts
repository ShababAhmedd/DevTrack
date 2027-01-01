// AGL-16.1: product backlog API (FR-ISS-03, FR-PRJ-04, BR-03, BR-10, BR-15, SRS 1.3 and 5.3).
//
// Run from e2e/ :
//   local:   npm run test:local -- tests/backlog
//   staging: STAGING_URL=<url> npm run test:staging -- tests/backlog
// Optional: E2E_PASSWORD (all users) or E2E_PASSWORD_RAHIM / _SADIA / _KARIM / _HASAN
// when a password is not the seed one.
//
// Data: every run creates its own projects with random QB... keys and archives them at the
// end. Issues and projects cannot be deleted, so they stay. ECOM is only read.
// Skipped in CI: backend/test/backlog.e2e-spec.ts covers this there.
// Run it on its own, as above: with the whole suite the logins can pass 10 per minute.
//
// Add a case inside the describe block:
//   test('API-AGL-16.1-NN ...', async () => {
//     const p = await newProject(4);                      // 4 issues, members added
//     const before = await order(p.key);                  // keys in backlog order
//     await ok(rank('manager', p.key, { issueKey: before[3], beforeKey: before[0] }));
//     expect(await order(p.key)).toEqual(moved(before, before[3], 'beforeKey', before[0]));
//   });
import {
  expect,
  test,
  type APIRequestContext,
  type APIResponse,
} from '@playwright/test';
import { PASSWORD } from '../../utils/users.ts';

const USERS = {
  manager: 'rahim@devtrack.local', // Project Manager, creates and manages the test projects
  otherPm: 'sadia@devtrack.local', // Project Manager, member, not the manager
  member: 'karim@devtrack.local', // Team Member, member
  outsider: 'hasan@devtrack.local', // Team Member, never added to the test projects
};
type Who = keyof typeof USERS;

// The only hosts this may create data on. frontend/vercel.json sends every other
// host to the production API.
const ALLOWED_HOSTS = [
  'localhost',
  '127.0.0.1',
  'devtrack4-staging.vercel.app',
  'devtrack-web-git-master-devtrack4.vercel.app',
];

type Position = 'beforeKey' | 'afterKey';

interface BacklogPage {
  items: { key: string; status: string }[];
  total: number;
  page: number;
  size: number;
}

// No traces: they would keep the passwords and tokens.
test.use({ trace: 'off' });

test.describe('Backlog API', { tag: '@regression' }, () => {
  test.skip(
    !!process.env.CI,
    'Covered by the backend API tests in CI; extra logins hit the limit',
  );

  let http: APIRequestContext;
  const token = {} as Record<Who, string>;
  const userId = {} as Record<Who, string>;
  const created: string[] = [];
  let main: { key: string; issues: string[] };

  test.beforeAll(async ({ playwright, baseURL }, testInfo) => {
    testInfo.setTimeout(180_000); // may have to wait out the login limit
    const host = new URL(baseURL!).hostname;
    if (!ALLOWED_HOSTS.includes(host))
      throw new Error(`Refusing to create test data on ${host}`);
    http = await playwright.request.newContext({ baseURL });
    for (const who of Object.keys(USERS) as Who[]) {
      let res = await login(who);
      if (res.status() === 429 && (await res.json()).code === 'RATE_LIMITED') {
        await new Promise((r) => setTimeout(r, 61_000));
        res = await login(who);
      }
      // No other retry: wrong passwords count towards the account lockout.
      // Not an expect message: those are kept in the report, with the token.
      if (res.status() !== 200)
        throw new Error(
          `login ${USERS[who]}: ${res.status()} ${await res.text()}`,
        );
      const body = await res.json();
      token[who] = body.accessToken;
      userId[who] = String(body.user.id);
    }
    main = await newProject(6);
  });

  test.afterAll(async ({}, testInfo) => {
    testInfo.setTimeout(120_000);
    const failed: string[] = [];
    for (const key of created) {
      try {
        const sprints = await (
          await get('manager', `/projects/${key}/sprints`)
        ).json();
        for (const s of sprints.items ?? []) {
          if (s.status === 'ACTIVE')
            await post('manager', `/sprints/${s.id}/close`);
        }
        const res = await archive(key);
        // 409: the test already archived it.
        if (![200, 409].includes(res.status()))
          failed.push(`${key} (${res.status()})`);
      } catch (error) {
        failed.push(`${key} (${error})`);
      }
    }
    await http?.dispose();
    expect(failed, 'test projects that could not be archived').toEqual([]);
  });

  // ---- helpers ----

  function login(who: Who) {
    const password =
      process.env[`E2E_PASSWORD_${USERS[who].split('@')[0].toUpperCase()}`] ||
      process.env.E2E_PASSWORD ||
      PASSWORD;
    return http.post('/api/v1/auth/login', {
      data: { email: USERS[who], password },
    });
  }

  const auth = (who: Who) => ({ Authorization: `Bearer ${token[who]}` });
  const get = (who: Who, url: string) =>
    http.get(`/api/v1${url}`, { headers: auth(who) });
  const post = (who: Who, url: string, data?: object) =>
    http.post(`/api/v1${url}`, { headers: auth(who), data });
  const archive = (key: string) =>
    http.patch(`/api/v1/projects/${key}`, {
      headers: auth('manager'),
      data: { isArchived: true },
    });

  // Checks the status, then returns the body.
  async function ok(response: Promise<APIResponse>, status = 200) {
    const res = await response;
    if (res.status() !== status)
      throw new Error(
        `${res.url()}: expected ${status}, got ${res.status()} ${await res.text()}`,
      );
    return res.json();
  }

  async function refused(
    response: Promise<APIResponse>,
    status: number,
    code: string,
  ) {
    const body = await ok(response, status);
    expect(body.code).toBe(code);
    expect(body.items, 'a refusal must not carry data').toBeUndefined();
  }

  const backlog = (who: Who, key: string, query = ''): Promise<BacklogPage> =>
    ok(get(who, `/projects/${key}/backlog${query}`));
  const keys = (page: BacklogPage) => page.items.map((i) => i.key);
  const order = async (key: string, who: Who = 'manager') =>
    keys(await backlog(who, key, '?size=100'));
  const rank = (
    who: Who,
    key: string,
    body: { issueKey: string } & Partial<Record<Position, string>>,
  ) => post(who, `/projects/${key}/backlog/rank`, body);

  // The order expected after a move.
  function moved(
    list: string[],
    issue: string,
    position: Position,
    target: string,
  ) {
    const rest = list.filter((k) => k !== issue);
    rest.splice(
      rest.indexOf(target) + (position === 'afterKey' ? 1 : 0),
      0,
      issue,
    );
    return rest;
  }

  // A new project of the manager, with `member` and `otherPm` added and `count` Tasks.
  async function newProject(count: number) {
    let key = '';
    for (let attempt = 1; !key; attempt++) {
      const random = Array.from({ length: 8 }, () =>
        String.fromCharCode(65 + Math.floor(Math.random() * 26)),
      ).join('');
      const candidate = `QB${random}`;
      const res = await post('manager', '/projects', {
        key: candidate,
        name: `QA backlog API test ${candidate}`,
        startDate: day(0),
        endDate: day(30),
      });
      if (res.status() === 409 && attempt < 5) continue; // key taken, try another
      expect(res.status(), await res.text()).toBe(201);
      key = candidate;
    }
    created.push(key);
    await ok(
      post('manager', `/projects/${key}/members`, {
        userIds: [userId.member, userId.otherPm],
      }),
    );
    const issues: string[] = [];
    for (let n = 1; n <= count; n++) {
      const issue = await ok(
        post('manager', `/projects/${key}/issues`, {
          type: 'TASK',
          title: `Backlog item ${n}`,
        }),
        201,
      );
      issues.push(issue.key);
    }
    return { key, issues };
  }

  function day(offset: number) {
    return new Date(Date.now() + offset * 86_400_000)
      .toISOString()
      .slice(0, 10);
  }

  // ---- BA point 1: reading the backlog ----

  test('API-AGL-16.1-01 a member reads the backlog in rank order', async () => {
    const before = await order(main.key);
    expect([...before].sort()).toEqual([...main.issues].sort());

    // Move the last one to the top, so rank order is not creation order.
    await ok(
      rank('manager', main.key, { issueKey: before[5], beforeKey: before[0] }),
    );

    const page = await backlog('member', main.key);
    expect(keys(page)).toEqual(
      moved(before, before[5], 'beforeKey', before[0]),
    );
    expect(page).toMatchObject({ total: 6, page: 1, size: 25 });
  });

  test('API-AGL-16.1-02 page and size split the backlog without gaps or repeats', async () => {
    const all = await order(main.key);

    for (const [page, expected] of [
      [1, all.slice(0, 4)],
      [2, all.slice(4)],
      [3, []], // past the end
    ] as const) {
      const result = await backlog('member', main.key, `?page=${page}&size=4`);
      expect(keys(result), `page ${page}`).toEqual(expected);
      expect(result).toMatchObject({ total: 6, page, size: 4 });
    }

    const oneByOne: string[] = [];
    for (let page = 1; page <= all.length; page++) {
      oneByOne.push(
        ...keys(await backlog('member', main.key, `?page=${page}&size=1`)),
      );
    }
    expect(oneByOne).toEqual(all);
  });

  test('API-AGL-16.1-03 page and size outside the limits are refused', async () => {
    for (const query of ['size=0', 'size=101', 'page=0']) {
      await refused(
        get('member', `/projects/${main.key}/backlog?${query}`),
        400,
        'VALIDATION_FAILED',
      );
    }
  });

  test('API-AGL-16.1-04 issues in a planned or active sprint are not listed', async () => {
    const p = await newProject(5);
    const before = await order(p.key);
    const without = (...gone: string[]) =>
      before.filter((k) => !gone.includes(k));
    const newSprint = (name: string) =>
      ok(post('manager', `/projects/${p.key}/sprints`, { name }), 201);

    const first = await newSprint('Sprint 1');
    await ok(
      post('manager', `/sprints/${first.id}/issues`, {
        issueKeys: [before[1]],
      }),
    );
    expect(await order(p.key, 'member'), 'planned sprint').toEqual(
      without(before[1]),
    );

    const started = await ok(
      post('manager', `/sprints/${first.id}/start`, {
        startDate: day(0),
        endDate: day(13),
      }),
    );
    expect(started.status).toBe('ACTIVE');
    const second = await newSprint('Sprint 2');
    await ok(
      post('manager', `/sprints/${second.id}/issues`, {
        issueKeys: [before[3]],
      }),
    );

    const page = await backlog('member', p.key);
    expect(keys(page), 'active and planned sprint').toEqual(
      without(before[1], before[3]),
    );
    expect(page.total).toBe(3);
  });

  test('API-AGL-16.1-05 Done issues are not listed (read-only, ECOM)', async () => {
    // No API can set Done yet. A Done issue of a closed sprint is in no open sprint,
    // so Done is the only reason for it to be missing from the backlog.
    const res = await get('member', '/projects/ECOM/sprints?size=100');
    test.skip(
      res.status() === 404,
      'ECOM is not there, or the member cannot see it',
    );
    const done: string[] = [];
    for (const s of (await ok(Promise.resolve(res))).items) {
      if (s.status !== 'CLOSED') continue;
      const sprint = await ok(get('member', `/sprints/${s.id}`));
      for (const issue of sprint.issues)
        if (issue.status === 'DONE') done.push(issue.key);
    }
    test.skip(done.length === 0, 'No Done issue found in a closed ECOM sprint');

    const items: BacklogPage['items'] = [];
    for (let page = 1; ; page++) {
      const result = await backlog('member', 'ECOM', `?page=${page}&size=100`);
      items.push(...result.items);
      if (result.items.length === 0 || items.length >= result.total) {
        // The whole list was read, and it is not empty.
        expect(items.length).toBe(result.total);
        expect(items.length).toBeGreaterThan(0);
        break;
      }
    }
    const listed = items.map((i) => i.key);
    expect(done.filter((k) => listed.includes(k))).toEqual([]);
    expect(items.filter((i) => i.status === 'DONE')).toEqual([]);
  });

  // ---- BA point 2: the manager moves issues ----

  for (const [id, position, from, to] of [
    ['06', 'beforeKey', 4, 1],
    ['07', 'afterKey', 0, 3],
  ] as const) {
    const word = position === 'beforeKey' ? 'before' : 'after';
    test(`API-AGL-16.1-${id} the manager moves an issue ${word} another and all members see it`, async () => {
      const before = await order(main.key);
      const [issue, target] = [before[from], before[to]];
      const expected = moved(before, issue, position, target);

      await ok(
        rank('manager', main.key, { issueKey: issue, [position]: target }),
      );

      for (const who of ['manager', 'member', 'otherPm'] as const) {
        expect(await order(main.key, who), `read by ${who}`).toEqual(expected);
      }
    });
  }

  // ---- BA point 3: who may not move ----

  for (const [id, who, label] of [
    ['08', 'member', 'a Team Member'],
    ['09', 'otherPm', 'a Project Manager who does not manage the project'],
  ] as const) {
    test(`API-AGL-16.1-${id} ${label} cannot move an issue`, async () => {
      const before = await order(main.key);

      await refused(
        rank(who, main.key, { issueKey: before[5], beforeKey: before[0] }),
        403,
        'FORBIDDEN_ROLE',
      );

      expect(await order(main.key)).toEqual(before);
    });
  }

  // ---- BA point 4: non-member and archived project ----

  test('API-AGL-16.1-10 a non-member gets 404 on both routes', async () => {
    const before = await order(main.key);

    await refused(
      get('outsider', `/projects/${main.key}/backlog`),
      404,
      'NOT_FOUND',
    );
    await refused(
      rank('outsider', main.key, { issueKey: before[5], beforeKey: before[0] }),
      404,
      'NOT_FOUND',
    );

    expect(await order(main.key)).toEqual(before);
  });

  test('API-AGL-16.1-11 an archived project can be read but not reordered', async () => {
    const p = await newProject(3);
    const before = await order(p.key);
    await ok(archive(p.key));

    expect(await order(p.key, 'member')).toEqual(before);
    await refused(
      rank('manager', p.key, { issueKey: before[2], beforeKey: before[0] }),
      409,
      'PROJECT_ARCHIVED',
    );

    expect(await order(p.key)).toEqual(before);
  });
});
