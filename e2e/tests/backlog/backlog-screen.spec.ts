// Product backlog screen tests: the screen cases of docs/product-backlog-test-cases.md
// (TC-AGL-16.3-01, 06, 07, 09, 10, 11, 12, 14, 15, 16, 18, 19). The API cases are in
// backlog-api.spec.ts, which also says how to run, and about passwords and test data.
// (FR-ISS-03, FR-PRJ-04, BR-03, BR-15, SRS 1.3 and 5.4.)
//
// Cases 06, 07, 15 and 19 expect the correct behaviour and stay red until their bug
// is fixed. They are last: a failed test restarts the worker and signs in again.
//
// Add a case:
//   test('TC-... ', async ({ openAs }) => {
//     const p = await projectP();                         // 6 issues
//     const board = new BacklogPage(await openAs('manager'));
//     await board.goto(p.key);
//     await board.expectOrder(await order(p.key));
//   });
import { expect, type Route } from '@playwright/test';
import { BacklogPage, isRank } from '../../pages/BacklogPage.ts';
import { archive, newProject, ok, refused, test } from '../../utils/api.ts';
import { moved, order, projectL, projectP, rank } from '../../utils/backlog.ts';

// Holds matching requests until release() is called.
function gate() {
  let release!: () => void;
  const opened = new Promise<void>((resolve) => (release = resolve));
  const handler = async (route: Route) => {
    await opened;
    await route.continue();
  };
  return { release, handler };
}

test.describe('Backlog test cases (screen)', { tag: '@regression' }, () => {
  test.skip(
    !!process.env.CI,
    'Run by hand against local or staging; extra logins hit the limit in CI',
  );
  // Room for staging latency and the 30 issue project.
  test.describe.configure({ timeout: 90_000 });

  test("TC-AGL-16.3-01 a manager's drag is kept after reload and seen by another member", async ({
    openAs,
  }) => {
    const p = await projectP();
    const before = await order(p.key);
    const last = before.at(-1)!;
    const expected = moved(before, last, 'beforeKey', before[0]);

    const board = new BacklogPage(await openAs('manager'));
    await board.goto(p.key);
    await board.expectOrder(before);
    const res = await board.saved(() => board.drag(last, before[0]));
    expect(res.status()).toBe(200);
    await board.expectOrder(expected);
    await board.reload();
    await board.expectOrder(expected);

    const other = new BacklogPage(await openAs('member'));
    await other.goto(p.key);
    await other.expectOrder(expected);
  });

  test("TC-AGL-16.3-09 a move from an out-of-date page keeps the other user's move", async ({
    openAs,
  }) => {
    const p = await projectP();
    const before = await order(p.key);
    const manager = new BacklogPage(await openAs('manager'));
    const admin = new BacklogPage(await openAs('admin'));
    await manager.goto(p.key);
    await admin.goto(p.key);
    await manager.expectOrder(before);
    await admin.expectOrder(before);

    const last = before.at(-1)!;
    expect(
      (await admin.saved(() => admin.drag(last, before[0]))).status(),
    ).toBe(200);
    // Not reloaded. TBD: whether the admin's move shows here is not checked.
    const [issue, next] = [before[2], before[3]];
    expect(
      (await manager.saved(() => manager.moveDown(issue).click())).status(),
    ).toBe(200);
    await expect(manager.error).toHaveCount(0);

    // (inferred) both moves are kept.
    const expected = moved(
      moved(before, last, 'beforeKey', before[0]),
      issue,
      'afterKey',
      next,
    );
    for (const board of [manager, admin]) {
      await board.reload();
      await board.expectOrder(expected);
    }
  });

  test('TC-AGL-16.3-10 a Team Member sees the backlog read-only, an Admin can reorder it', async ({
    openAs,
  }) => {
    const p = await projectP();
    const before = await order(p.key);

    // Karim, and Sadia: a Project Manager who does not manage this project.
    for (const who of ['member', 'otherPm'] as const) {
      const board = new BacklogPage(await openAs(who));
      await board.goto(p.key);
      await board.expectOrder(before);
      await expect(board.moveButtons).toHaveCount(0);
      expect(
        await board.sendsRank(() => board.drag(before[2], before[0])),
        `${who}: a move request was sent`,
      ).toBe(false);
      await board.expectOrder(before);
    }
    expect(await order(p.key)).toEqual(before);

    const admin = new BacklogPage(await openAs('admin'));
    await admin.goto(p.key);
    await expect(admin.moveButtons).toHaveCount(before.length * 2);
    // The same drag does send a request here, so the check above can see one.
    const sent = await admin.sendsRank(() =>
      admin.saved(() => admin.drag(before[2], before[0])).then(() => {}),
    );
    expect(sent).toBe(true);
    await admin.reload();
    await admin.expectOrder(moved(before, before[2], 'beforeKey', before[0]));
  });

  test('TC-AGL-16.3-11 a manager can reorder with the keyboard only', async ({
    openAs,
  }) => {
    const p = await projectP();
    const before = await order(p.key);
    const issue = before[2];
    const page = await openAs('manager');
    const board = new BacklogPage(page);
    await board.goto(p.key);
    await board.expectOrder(before);

    const up = board.moveUp(issue);
    const down = board.moveDown(issue);
    const focused = page.locator(':focus');
    // The focus ring must be drawn (SRS 5.4, WCAG 2.1 AA).
    const expectVisibleFocus = async () =>
      expect(
        await focused.evaluate((el) => {
          const s = getComputedStyle(el);
          return s.outlineStyle !== 'none' || s.boxShadow !== 'none';
        }),
        'focus is visible',
      ).toBe(true);

    for (let tab = 0; tab < 60; tab++) {
      await page.keyboard.press('Tab');
      if (await up.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(up).toBeFocused();
    await board.saved(() => page.keyboard.press('Enter'));
    await expect(up).toBeFocused();
    await board.saved(() => page.keyboard.press('Enter'));
    await board.expectOrder(moved(before, issue, 'beforeKey', before[0]));
    // (inferred) at the top, focus stays on that row.
    await expect(board.row(issue).locator(':focus')).toHaveCount(1);
    await expectVisibleFocus();

    await page.keyboard.press('Tab');
    await expectVisibleFocus();
    await page.keyboard.press('Shift+Tab');
    await expectVisibleFocus();

    await expect(down).toBeFocused();
    await board.saved(() => page.keyboard.press('Space'));
    await expect(down).toBeFocused();
    await board.saved(() => page.keyboard.press('Space'));
    await board.expectOrder(before);
    await board.reload();
    await board.expectOrder(before);
  });

  test("TC-AGL-16.3-12 an archived project's backlog can be read but not reordered", async ({
    openAs,
  }) => {
    const p = await newProject(3);
    const before = await order(p.key);
    const board = new BacklogPage(await openAs('manager'));
    await board.goto(p.key);
    await board.expectOrder(before);

    await ok(archive(p.key)); // "in another tab"
    const res = await board.saved(() => board.moveUp(before[2]).click());
    expect(res.status()).toBe(409);
    await expect(board.archivedNotice).toBeVisible();
    await board.expectOrder(before);
    await expect(board.moveButtons).toHaveCount(0);

    await board.reload();
    await board.expectOrder(before);
    await expect(board.archivedNotice).toBeVisible(); // (inferred)
    await expect(board.moveButtons).toHaveCount(0);

    await refused(
      rank('manager', p.key, { issueKey: before[2], beforeKey: before[0] }),
      409,
      'PROJECT_ARCHIVED',
    );
    expect(await order(p.key)).toEqual(before);
  });

  test('TC-AGL-16.3-14 a long backlog loads completely and a move across the pages is kept', async ({
    openAs,
  }) => {
    const p = await projectL();
    const before = await order(p.key);
    const board = new BacklogPage(await openAs('manager'));
    await board.goto(p.key);
    // (inferred) 25 rows a page, the default of SRS 5.3.
    await board.expectOrder(before.slice(0, 25));
    await expect(board.loadMoreButton).toBeVisible();
    await board.loadMore();
    await board.expectOrder(before);
    await expect(board.loadMoreButton).toHaveCount(0);

    const issue = before[25];
    const expected = moved(before, issue, 'beforeKey', before[24]);
    expect(
      (await board.saved(() => board.moveUp(issue).click())).status(),
    ).toBe(200);
    await board.expectOrder(expected);
    await board.reload();
    await expect(board.rows).toHaveCount(25);
    await board.loadMore();
    await board.expectOrder(expected);
  });

  test('TC-AGL-16.3-16 a non-member sees "not found" with no project data', async ({
    openAs,
  }) => {
    const p = await projectP();
    // Records if project data is in the page at any moment.
    const watch = async (who: 'manager' | 'outsider') => {
      const page = await openAs(who);
      await page.addInitScript(
        (marks) => {
          new MutationObserver(() => {
            const text = document.body?.textContent ?? '';
            if (marks.some((m) => text.includes(m)))
              sessionStorage.setItem('seen-project-data', 'yes');
          }).observe(document, {
            subtree: true,
            childList: true,
            characterData: true,
          });
        },
        [p.key, 'Backlog item'],
      );
      return page;
    };
    const seen = () => sessionStorage.getItem('seen-project-data');

    // The watch does see the data for someone who may.
    const allowed = await watch('manager');
    await new BacklogPage(allowed).goto(p.key);
    await expect.poll(() => allowed.evaluate(seen)).toBe('yes');

    const page = await watch('outsider');
    const texts: string[] = [];
    for (const key of [p.key, 'NOSUCHKEY']) {
      await page.goto(`/projects/${key}/backlog`);
      await expect(
        page.getByRole('heading', { name: 'Project not found' }),
      ).toBeVisible();
      texts.push(await page.getByRole('main').innerText());
    }
    expect(texts[0]).toBe(texts[1]);
    expect(await page.evaluate(seen), 'project data was shown').toBeNull();
  });

  test('TC-AGL-16.3-18 the backlog is reached from the project page and shows the listed fields', async ({
    openAs,
  }) => {
    const p = await projectP();
    const [b1, b2] = p.issues;
    const page = await openAs('member');
    const board = new BacklogPage(page);
    await page.goto(`/projects/${p.key}`);
    await page.getByRole('link', { name: 'Backlog' }).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${p.key}/backlog$`));

    const headers = page.getByRole('columnheader');
    await expect(headers).toHaveText([
      'Key',
      'Title',
      'Type',
      'Status',
      'Priority',
      'Points',
      'Assignee',
    ]);
    await expect(board.row(b1).getByRole('cell')).toHaveText([
      b1,
      'Backlog item B1',
      'Bug',
      'To Do',
      'High',
      '5',
      /Karim/,
    ]);
    // (inferred) empty points and assignee are clearly empty.
    await expect(board.row(b2).getByRole('cell')).toHaveText([
      b2,
      'Backlog item B2',
      'Task',
      'To Do',
      'Medium',
      '–',
      'Unassigned',
    ]);

    // SRS 5.4: 768 to 1920 px. Every column can be brought into view.
    for (const width of [768, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      for (const cell of [
        ...(await headers.all()),
        ...(await board.row(b1).getByRole('cell').all()),
      ]) {
        await cell.scrollIntoViewIfNeeded();
        await expect(cell, `at ${width} px`).toBeInViewport();
      }
      // A table wider than its box must be scrollable, not cut off.
      expect(
        await board.table.evaluate((table) => {
          const box = table.parentElement!;
          return (
            box.scrollWidth <= box.clientWidth ||
            ['auto', 'scroll'].includes(getComputedStyle(box).overflowX)
          );
        }),
        `table can be scrolled at ${width} px`,
      ).toBe(true);
    }

    // (inferred) the key opens the issue.
    await board.row(b1).getByRole('link').click();
    await expect(page).toHaveURL(new RegExp(`/issues/${b1}$`));
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      'Backlog item B1',
    );
  });

  // ---- known bugs: red until fixed ----

  test(
    'TC-AGL-16.3-06 a move while "Load more" is loading is not undone on screen (BUG-AGL-16.2-03)',
    { annotation: { type: 'bug', description: 'BUG-AGL-16.2-03' } },
    async ({ openAs }) => {
      const p = await projectL();
      const before = await order(p.key);
      const page = await openAs('manager');
      const board = new BacklogPage(page);
      await board.goto(p.key);
      await board.expectOrder(before.slice(0, 25));

      // Page 2 answers first, then the move.
      const page2 = gate();
      const move = gate();
      const isPage2 = (url: URL) =>
        url.pathname.endsWith('/backlog') &&
        url.searchParams.get('page') === '2';
      await page.route(isPage2, page2.handler);
      await page.route('**/backlog/rank', move.handler);
      const asked = page.waitForRequest((r) => isPage2(new URL(r.url())));
      await board.loadMoreButton.click();
      await asked;
      await expect(board.loadingButton).toBeVisible();

      // Blocked while loading is also a pass (inferred), so do not wait for it.
      const button = board.moveUp(before[2]);
      const allowed = await button.isEnabled();
      const answered = allowed
        ? page.waitForResponse((r) => isRank(r.request()))
        : undefined;
      if (allowed) {
        const sent = page.waitForRequest(isRank);
        await button.click();
        await sent;
      }
      page2.release();
      await expect(board.rows).toHaveCount(30);
      move.release();
      await answered;
      await expect(board.table).toHaveAttribute('aria-busy', 'false');

      const server = await order(p.key);
      expect(new Set(server).size).toBe(30);
      await board.expectOrder(
        server,
        'BUG-AGL-16.2-03: the screen differs from the saved order',
      );
    },
  );

  test(
    'TC-AGL-16.3-07 a move that cannot be saved is not left on screen (BUG-AGL-16.2-04)',
    { annotation: { type: 'bug', description: 'BUG-AGL-16.2-04' } },
    async ({ openAs }) => {
      const p = await projectP();
      const before = await order(p.key);
      const page = await openAs('manager');
      const board = new BacklogPage(page);
      await board.goto(p.key);
      await board.expectOrder(before);

      // "Offline": the save and the reload after it both fail.
      const backlogApi = /\/api\/v1\/projects\/[^/]+\/backlog/;
      await page.route(backlogApi, (route) =>
        route.abort('internetdisconnected'),
      );
      await board.moveUp(before.at(-1)!).click();
      // (inferred) an error is shown and the saved order comes back.
      await expect(board.error).toBeVisible();
      await board.expectOrder(
        before,
        'BUG-AGL-16.2-04: the unsaved order stays on screen',
      );

      await page.unroute(backlogApi);
      await board.reload();
      await board.expectOrder(before);
    },
  );

  test(
    'TC-AGL-16.3-15 "Load more" skips no issue after another user moved one to the top (BUG-AGL-16.2-02)',
    { annotation: { type: 'bug', description: 'BUG-AGL-16.2-02' } },
    async ({ openAs }) => {
      const p = await projectL();
      const before = await order(p.key);
      const viewer = new BacklogPage(await openAs('member'));
      await viewer.goto(p.key);
      await viewer.expectOrder(before.slice(0, 25));

      const page = await openAs('admin');
      await page.setViewportSize({ width: 1280, height: 2400 }); // all 30 rows
      const admin = new BacklogPage(page);
      await admin.goto(p.key);
      await admin.loadMore();
      await admin.expectOrder(before);
      const last = before.at(-1)!;
      expect(
        (await admin.saved(() => admin.drag(last, before[0]))).status(),
      ).toBe(200);
      const server = await order(p.key);
      expect(server[0]).toBe(last);

      await viewer.loadMore();
      if (await viewer.loadMoreButton.isVisible()) await viewer.loadMore();
      // (inferred) all 30, each once, and "Load more" goes away.
      await expect(
        viewer.rows,
        'BUG-AGL-16.2-02: an issue is missing',
      ).toHaveCount(30);
      const shown = await viewer.keyLinks.allInnerTexts();
      expect([...shown].sort()).toEqual([...server].sort());
      await expect(viewer.loadMoreButton).toHaveCount(0);

      await viewer.reload();
      await viewer.loadMore();
      await viewer.expectOrder(server);
    },
  );

  test(
    'TC-AGL-16.3-19 a user who may not reorder cannot move a row by its key link (BUG-AGL-16.2-01)',
    { annotation: { type: 'bug', description: 'BUG-AGL-16.2-01' } },
    async ({ openAs }) => {
      const p = await projectP();
      const a = await newProject(3);
      await ok(archive(a.key));

      // Control: this drag does send a request for someone who may reorder.
      const start = await order(p.key);
      const control = new BacklogPage(await openAs('manager'));
      await control.goto(p.key);
      await control.expectOrder(start);
      expect(
        await control.sendsRank(() =>
          control
            .saved(() => control.drag(start[2], start[0], 'key'))
            .then(() => {}),
        ),
      ).toBe(true);

      const sent: string[] = [];
      const errors: string[] = [];
      for (const [who, project] of [
        ['member', p],
        ['member', a],
        ['manager', a],
        ['admin', a],
      ] as const) {
        const label = `${who} on ${project === a ? 'archived A' : 'P'}`;
        const before = await order(project.key);
        const board = new BacklogPage(await openAs(who));
        await board.goto(project.key);
        await board.expectOrder(before);
        const answer = board.page
          .waitForResponse((r) => isRank(r.request()), { timeout: 20_000 })
          .catch(() => null);
        if (
          await board.sendsRank(() => board.drag(before[2], before[0], 'key'))
        ) {
          sent.push(label);
          // An error shows only once the server has refused the move.
          await answer;
          await expect(board.table).toHaveAttribute('aria-busy', 'false');
        }
        await board.expectOrder(before, `${label}: the row moved on screen`);
        if (await board.error.count()) errors.push(label);
        await board.reload();
        await board.expectOrder(before);
        expect(await order(project.key)).toEqual(before);
      }
      // (inferred) no request and no error.
      expect(sent, 'BUG-AGL-16.2-01: read-only drags sent a move').toEqual([]);
      expect(errors, 'read-only drags showed an error').toEqual([]);
    },
  );
});
