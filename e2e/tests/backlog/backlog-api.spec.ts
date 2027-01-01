// Product backlog API tests.
//
// API-AGL-16.1-01..11: the BA's points for AGL-16.1.
// TC-AGL-16.3-02, 03, 04, 05, 08, 12 (API part), 13, 17, 20: manual cases of
// docs/product-backlog-test-cases.md. Screen cases are in backlog-screen.spec.ts.
// Also covered here by other ids: TC-AGL-16.3-12 steps 5 and 6 by API-AGL-16.1-11.
// (FR-ISS-03, FR-PRJ-04, BR-03, BR-10, BR-15, SRS 1.3, 5.3.)
//
// Run from e2e/ (--workers=1 keeps one sign-in per user and stays under the limit):
//   AGL-16.3 only:   npm run test:local -- tests/backlog -g TC-AGL-16.3 --workers=1
//   both files:      npm run test:local -- tests/backlog --workers=1
//   one case:        npm run test:local -- tests/backlog -g "16.3-13" --workers=1
//   everything:      npm run test:local -- --workers=1
//   staging:         STAGING_URL=<url> npm run test:staging -- tests/backlog --workers=1
// Optional: E2E_PASSWORD (all users) or E2E_PASSWORD_RAHIM / _SADIA / _KARIM /
// _HASAN / _ADMIN when a password is not the seed one.
//
// Data: every run creates its own projects with random QB... keys and archives them
// at the end. Issues and projects cannot be deleted, so they stay. ECOM is only read.
// Skipped in CI: backend/test/backlog.e2e-spec.ts covers this there.
// A run can pass 10 logins a minute; the tests then wait one minute and carry on.
//
// Add a case inside a describe block:
//   test('API-AGL-16.1-NN ...', async () => {
//     const p = await newProject(4);                      // 4 issues, members added
//     const before = await order(p.key);                  // keys in backlog order
//     await ok(rank('manager', p.key, { issueKey: before[3], beforeKey: before[0] }));
//     expect(await order(p.key)).toEqual(moved(before, before[3], 'beforeKey', before[0]));
//   });
import { expect } from '@playwright/test';
import {
  anonymousGet,
  archive,
  day,
  get,
  newProject,
  ok,
  post,
  refused,
  test,
  type Project,
} from '../../utils/api.ts';
import {
  backlog,
  keys,
  moved,
  order,
  projectL,
  projectP,
  rank,
  type BacklogPage,
} from '../../utils/backlog.ts';

const SKIP_CI =
  'Covered by the backend API tests in CI; extra logins hit the limit';

test.describe('Backlog API', { tag: '@regression' }, () => {
  test.skip(!!process.env.CI, SKIP_CI);

  let main: Project;

  test.beforeAll(async ({}, testInfo) => {
    testInfo.setTimeout(180_000); // may have to wait out the login limit
    main = await newProject(6);
  });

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

test.describe('Backlog test cases (API)', { tag: '@regression' }, () => {
  test.skip(!!process.env.CI, SKIP_CI);
  // Room for staging latency.
  test.describe.configure({ timeout: 120_000 });

  // Statuses the manual cases leave open: 400 or 422 (BA question, SRS 5.3).
  async function invalid(response: ReturnType<typeof rank>) {
    const res = await response;
    const body = await res.json();
    expect([400, 422], JSON.stringify(body)).toContain(res.status());
    expect(body.code).toBe('VALIDATION_FAILED');
    return body;
  }

  test('TC-AGL-16.3-02 only an Admin or the project manager can move an issue', async () => {
    const p = await projectP();
    const before = await order(p.key);
    const move = { issueKey: before.at(-1)!, beforeKey: before[0] };

    for (const who of ['member', 'otherPm'] as const) {
      await refused(rank(who, p.key, move), 403, 'FORBIDDEN_ROLE');
    }
    expect(await order(p.key)).toEqual(before);

    await ok(rank('admin', p.key, move));
    expect((await order(p.key, 'member'))[0]).toBe(move.issueKey);
  });

  test('TC-AGL-16.3-03 a non-member gets the same 404 as for an unknown project, no token gets 401', async () => {
    const p = await projectP();
    const before = await order(p.key);

    const answers = [];
    for (const response of [
      get('outsider', `/projects/${p.key}/backlog`),
      rank('outsider', p.key, { issueKey: before[5], beforeKey: before[0] }),
      get('outsider', '/projects/NOSUCHKEY/backlog'),
    ]) {
      const body = await ok(response, 404);
      expect(body.code).toBe('NOT_FOUND');
      // Everything but these two must match: nothing tells the project exists.
      delete body.requestId;
      delete body.instance;
      answers.push(body);
    }
    expect(answers[0]).toEqual(answers[2]);
    expect(answers[1]).toEqual(answers[2]);

    const noToken = await anonymousGet(`/projects/${p.key}/backlog`);
    expect(noToken.status).toBe(401);
    expect(noToken.body.code).toBe('UNAUTHENTICATED');
    expect(noToken.body.items).toBeUndefined();

    expect(await order(p.key)).toEqual(before);
  });

  test('TC-AGL-16.3-04 moves are kept for every member, change nothing else, and a new issue goes last', async () => {
    const p = await newProject(6);
    const before = await order(p.key);
    const issue = before[3];
    const version = (await ok(get('manager', `/issues/${issue}`))).version;
    const history = (await ok(get('manager', `/issues/${issue}/activity`)))
      .items;

    await ok(
      rank('manager', p.key, { issueKey: before[3], beforeKey: before[1] }),
    );
    await ok(
      rank('manager', p.key, { issueKey: before[0], afterKey: before[4] }),
    );
    const expected = moved(
      moved(before, before[3], 'beforeKey', before[1]),
      before[0],
      'afterKey',
      before[4],
    );
    for (const who of ['manager', 'member', 'otherPm'] as const) {
      expect(await order(p.key, who), `read by ${who}`).toEqual(expected);
    }

    // (inferred) a move changes neither the version nor the history.
    expect((await ok(get('manager', `/issues/${issue}`))).version).toBe(
      version,
    );
    expect(
      (await ok(get('manager', `/issues/${issue}/activity`))).items,
    ).toEqual(history);

    const added = await ok(
      post('manager', `/projects/${p.key}/issues`, {
        type: 'TASK',
        title: 'Added after the moves',
        priority: 'HIGHEST',
      }),
      201,
    );
    // (inferred) it appears once, at the bottom; priority does not sort the list.
    expect(await order(p.key)).toEqual([...expected, added.key]);
  });

  // Reads only. Leaving out Done issues follows the ticket; the BA has not confirmed.
  test('TC-AGL-16.3-05 the backlog holds exactly the issues not Done and in no sprint (ECOM)', async () => {
    const first = await get('admin', '/issues/ECOM-1');
    test.skip(first.status() === 404, 'ECOM is not there');

    const expected: string[] = [];
    let done = 0;
    let inSprint = 0;
    for (let n = 1; ; n++) {
      const res = await get('admin', `/issues/ECOM-${n}`);
      if (res.status() === 404) break; // numbers have no gaps: issues are not deleted
      const issue = await ok(Promise.resolve(res));
      // sprint: the planned or active sprint, or the closed one a Done issue stayed in.
      if (issue.status === 'DONE') done++;
      else if (issue.sprint !== null) inSprint++;
      else expected.push(issue.key);
    }
    // Without both kinds there is nothing to leave out, so the case proves nothing.
    test.skip(
      done === 0 || inSprint === 0,
      `ECOM needs Done and sprint issues (Done: ${done}, in a sprint: ${inSprint})`,
    );
    expect(expected.length).toBeGreaterThan(0);

    const listed: string[] = [];
    let total = 0;
    for (let page = 1; ; page++) {
      const result = await backlog('admin', 'ECOM', `?page=${page}&size=100`);
      total = result.total;
      listed.push(...keys(result));
      if (result.items.length === 0 || listed.length >= total) break;
    }
    expect(listed.length).toBe(total);
    expect([...listed].sort()).toEqual([...expected].sort());
  });

  // No requirement for moves at the same moment: every expectation is (inferred).
  test('TC-AGL-16.3-08 two users moving at the same moment leave a complete, correct order', async () => {
    test.setTimeout(240_000);
    const p = await projectP();
    const all = [...p.issues].sort();
    const complete = async () => {
      const now = await order(p.key);
      expect([...now].sort(), 'every issue exactly once').toEqual(all);
      return now;
    };

    for (let round = 1; round <= 10; round++) {
      const before = await order(p.key);
      // X, Y, Z: all different, none of them first.
      const [x, y, z] = before
        .slice(1)
        .map((k) => ({ k, r: Math.random() }))
        .sort((a, b) => a.r - b.r)
        .map((i) => i.k);
      await Promise.all([
        ok(rank('manager', p.key, { issueKey: x, beforeKey: before[0] })),
        ok(rank('admin', p.key, { issueKey: y, afterKey: z })),
      ]);
      const now = await complete();
      expect(now[0], `round ${round}: X first`).toBe(x);
      expect(now[now.indexOf(z) + 1], `round ${round}: Y after Z`).toBe(y);
    }

    // The same issue to two places at once.
    const before = await order(p.key);
    const issue = before[2];
    const answers = await Promise.all([
      rank('manager', p.key, { issueKey: issue, beforeKey: before[0] }),
      rank('admin', p.key, { issueKey: issue, afterKey: before[4] }),
    ]);
    for (const res of answers) expect(res.status()).toBeLessThan(500);
    await complete();
    expect([
      moved(before, issue, 'beforeKey', before[0]),
      moved(before, issue, 'afterKey', before[4]),
    ]).toContainEqual(await order(p.key));
  });

  test('TC-AGL-16.3-12 an archived project backlog is not reordered by the API', async () => {
    const p = await newProject(3);
    const before = await order(p.key);
    await ok(archive(p.key));

    await refused(
      rank('manager', p.key, { issueKey: before[2], beforeKey: before[0] }),
      409,
      'PROJECT_ARCHIVED',
    );
    expect(await order(p.key)).toEqual(before);
  });

  test('TC-AGL-16.3-13 page and size cut the list correctly and bad values are refused', async () => {
    const p = await projectL();
    const page = (query: string) => backlog('member', p.key, query);

    const one = await page('');
    expect(one).toMatchObject({ page: 1, size: 25, total: 30 });
    expect(one.items).toHaveLength(25);
    const two = await page('?page=2');
    expect(two.items).toHaveLength(5);
    expect(new Set([...keys(one), ...keys(two)]).size).toBe(30);
    const three = await page('?page=3');
    expect(three.items).toEqual([]);
    expect(three.total).toBe(30);
    expect((await page('?size=1')).items).toHaveLength(1);
    expect((await page('?size=100')).items).toHaveLength(30);

    for (const query of ['size=0', 'size=101', 'page=0', 'page=abc']) {
      await refused(
        get('member', `/projects/${p.key}/backlog?${query}`),
        400,
        'VALIDATION_FAILED',
      );
    }
  });

  test('TC-AGL-16.3-17 a move that makes no sense is refused and changes nothing', async () => {
    const p = await projectP();
    const l = await projectL();
    const before = await order(p.key);
    const beforeL = await order(l.key);
    const [x, y] = before;

    for (const body of [
      { issueKey: x, beforeKey: x },
      { issueKey: x, beforeKey: y, afterKey: y },
      { issueKey: x },
      { beforeKey: y } as unknown as { issueKey: string },
    ]) {
      await invalid(rank('manager', p.key, body));
    }
    for (const body of [
      { issueKey: `${p.key}-999`, beforeKey: y },
      { issueKey: x, beforeKey: beforeL[0] },
    ]) {
      await refused(rank('manager', p.key, body), 404, 'NOT_FOUND');
    }

    expect(await order(p.key)).toEqual(before);
    expect(await order(l.key)).toEqual(beforeL);
  });

  // The manual case uses ECOM; this makes its own sprints, so no seed data is touched.
  test('TC-AGL-16.3-20 an issue in a planned or active sprint cannot be moved or used as a target', async () => {
    const p = await newProject(4);
    const newSprint = async (name: string, issue: string) => {
      const sprint = await ok(
        post('manager', `/projects/${p.key}/sprints`, { name }),
        201,
      );
      await ok(
        post('manager', `/sprints/${sprint.id}/issues`, { issueKeys: [issue] }),
      );
      return sprint.id as string;
    };
    const [t, s] = [p.issues[1], p.issues[2]];
    const active = await newSprint('Active', t);
    await ok(
      post('manager', `/sprints/${active}/start`, {
        startDate: day(0),
        endDate: day(13),
      }),
    );
    await newSprint('Planned', s);
    const before = await order(p.key);
    const b = before[0];

    // (inferred) the field named in each refusal.
    for (const [body, field] of [
      [{ issueKey: s, beforeKey: b }, 'issueKey'],
      [{ issueKey: t, beforeKey: b }, 'issueKey'],
      [{ issueKey: b, beforeKey: s }, 'beforeKey'],
      [{ issueKey: b, afterKey: t }, 'afterKey'],
    ] as const) {
      expect((await invalid(rank('admin', p.key, body))).field).toBe(field);
      expect(await order(p.key)).toEqual(before);
    }
  });
});
