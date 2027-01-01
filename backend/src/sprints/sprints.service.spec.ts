import {
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { DatabaseService } from '../database/database.service.js';
import type { ProjectAccess } from '../projects/project-access.js';
import {
  assertMayManageSprints,
  SprintsService,
  type SprintStatus,
} from './sprints.service.js';

// The rules of each step, with the database answering by statement. What the
// SQL really does is tested in test/sprints.e2e-spec.ts.
const project: ProjectAccess = {
  id: '1',
  key: 'ECOM',
  managerId: '7',
  isArchived: false,
};
const pm = { id: '7', role: 'PROJECT_MANAGER' };
const ref = { id: '3', project };
const DATES = { startDate: '2027-01-04', endDate: '2027-01-15' };

interface Issue {
  id: string;
  number: number;
  status: string;
  story_points: number | null;
}
const issue = (
  number: number,
  status = 'TO_DO',
  story_points: number | null = 5,
): Issue => ({ id: `10${number}`, number, status, story_points });

function make(
  opts: {
    status?: SprintStatus;
    issues?: Issue[]; // in the sprint
    backlog?: { id: string; number: number; in_backlog: boolean }[];
    active?: string; // another active sprint
    archived?: boolean;
    missing?: boolean;
    planned?: number; // saved when the sprint closed
  } = {},
) {
  const issues = opts.issues ?? [];
  const sprint = {
    id: '3',
    name: 'Sprint 1',
    goal: '',
    status: opts.status ?? 'PLANNED',
    start_date: null,
    end_date: null,
    committed_points: opts.status === 'CLOSED' ? 21 : null,
    planned_points: opts.planned ?? null,
    completed_points: null,
    started_at: null,
    closed_at: null,
    issue_count: issues.length,
    unestimated_count: issues.filter((i) => i.story_points === null).length,
    points: issues.reduce((sum, i) => sum + (i.story_points ?? 0), 0),
  };
  const sent: { sql: string; params: unknown[] }[] = [];
  const query = vi.fn((sql: string, params: unknown[] = []) => {
    sent.push({ sql, params });
    const answer = (): unknown[] => {
      if (sql.includes('FOR NO KEY UPDATE')) {
        return [{ is_archived: opts.archived ?? false }];
      }
      if (sql.includes('AS in_backlog')) return opts.backlog ?? [];
      if (sql.includes('FOR UPDATE OF i')) return issues;
      if (sql.includes('INSERT INTO sprints')) return [{ id: '3' }];
      if (sql.includes('count(*)::int AS n')) return [{ n: 1 }];
      if (sql.includes("status = 'ACTIVE'") && sql.startsWith('SELECT name')) {
        return opts.active ? [{ name: opts.active }] : [];
      }
      if (sql.includes('JOIN projects p')) {
        return opts.missing
          ? []
          : [
              {
                id: '3',
                project_id: '1',
                key: 'ECOM',
                manager_id: '7',
                is_archived: false,
              },
            ];
      }
      if (sql.includes('CROSS JOIN LATERAL')) {
        return opts.missing ? [] : [sprint];
      }
      if (sql.includes('si.added_after_start')) {
        return issues.map((i) => ({ ...i, added_after_start: false }));
      }
      return [];
    };
    return Promise.resolve(answer());
  });
  const db = {
    query,
    transaction: (fn: (q: typeof query) => unknown) => fn(query),
  } as unknown as DatabaseService;
  return {
    service: new SprintsService(db),
    // The parameters of the statement that contains the text, if it was sent.
    paramsOf: (text: string) => sent.find((s) => s.sql.includes(text))?.params,
    writes: () => sent.filter((s) => /^\s*(INSERT|UPDATE|DELETE)/.test(s.sql)),
  };
}

// Runs a refused call: checks the answer and that nothing was written.
async function refused(
  made: ReturnType<typeof make>,
  call: Promise<unknown>,
): Promise<{ status: number; code: string }> {
  const e = await call.then(
    () => undefined,
    (error: unknown) => error,
  );
  expect(e).toBeInstanceOf(HttpException);
  expect(made.writes()).toEqual([]);
  const http = e as HttpException;
  return {
    status: http.getStatus(),
    code: (http.getResponse() as { code: string }).code,
  };
}

describe('SprintsService', () => {
  it('creates a planned sprint and records it', async () => {
    const m = make();
    await m.service.create(project, { name: 'Sprint 1', goal: 'G' }, pm);

    expect(m.paramsOf('INSERT INTO sprints')).toEqual(['1', 'Sprint 1', 'G']);
    expect(m.paramsOf('INSERT INTO activities')).toEqual(
      expect.arrayContaining(['SPRINT', '3', '7', 'CREATED']),
    );
  });

  it.each([
    ['PLANNED', false],
    ['ACTIVE', true],
  ] as const)(
    'adds backlog issues to a %s sprint with added_after_start %s',
    async (status, addedAfterStart) => {
      const m = make({
        status,
        backlog: [{ id: '102', number: 2, in_backlog: true }],
      });
      await m.service.addIssues(ref, ['ECOM-2'], pm);

      expect(m.paramsOf('INSERT INTO sprint_issues')).toEqual([
        '3',
        ['102'],
        addedAfterStart,
      ]);
    },
  );

  it('adds none of the issues when one is unknown or not in the backlog', async () => {
    const backlog = [
      { id: '101', number: 1, in_backlog: true },
      { id: '102', number: 2, in_backlog: false },
    ];
    let m = make({ backlog });
    expect(
      await refused(m, m.service.addIssues(ref, ['ECOM-1', 'ECOM-2'], pm)),
    ).toEqual({ status: 422, code: 'VALIDATION_FAILED' });

    m = make({ backlog: backlog.slice(0, 1) });
    expect(
      await refused(m, m.service.addIssues(ref, ['ECOM-1', 'ECOM-9'], pm)),
    ).toEqual({ status: 404, code: 'NOT_FOUND' });
  });

  it('forgets an issue taken out of a planned sprint, but keeps the row of an active one', async () => {
    const planned = make({ issues: [issue(1)] });
    await planned.service.removeIssue(ref, 'ECOM-1', pm);
    expect(planned.paramsOf('DELETE FROM sprint_issues')).toEqual(['3', '101']);

    const active = make({ status: 'ACTIVE', issues: [issue(1)] });
    await active.service.removeIssue(ref, 'ECOM-1', pm);
    expect(active.paramsOf('SET removed_at = now()')).toEqual(['3', '101']);
    expect(active.paramsOf('DELETE FROM sprint_issues')).toBeUndefined();
  });

  it('refuses to take out an issue that is not in the sprint, or is Done in an active one', async () => {
    const m = make({ status: 'ACTIVE', issues: [issue(1, 'DONE')] });
    expect(await refused(m, m.service.removeIssue(ref, 'ECOM-2', pm))).toEqual({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(await refused(m, m.service.removeIssue(ref, 'ECOM-1', pm))).toEqual({
      status: 422,
      code: 'VALIDATION_FAILED',
    });
  });

  it('start saves the dates and the sum of the points; no points count as 0', async () => {
    const m = make({ issues: [issue(1), issue(2, 'TO_DO', null), issue(3)] });
    await m.service.start(ref, DATES, pm);

    expect(m.paramsOf("SET status = 'ACTIVE'")).toEqual([
      '3',
      DATES.startDate,
      DATES.endDate,
      10,
    ]);
  });

  it('start is refused for an empty sprint and while another sprint is active', async () => {
    let m = make();
    expect(await refused(m, m.service.start(ref, DATES, pm))).toEqual({
      status: 422,
      code: 'SPRINT_EMPTY',
    });
    m = make({ issues: [issue(1)], active: 'Sprint 0' });
    expect(await refused(m, m.service.start(ref, DATES, pm))).toEqual({
      status: 409,
      code: 'ACTIVE_SPRINT_EXISTS',
    });
  });

  it('close saves the points of all issues as planned and of Done ones as completed, and returns the others to the backlog', async () => {
    const m = make({
      status: 'ACTIVE',
      issues: [
        issue(1, 'DONE', 5),
        issue(2, 'DONE', null),
        issue(3, 'IN_REVIEW', 8),
      ],
    });
    await m.service.close(ref, pm);

    expect(m.paramsOf("SET status = 'CLOSED'")).toEqual(['3', 13, 5]);
    expect(m.paramsOf('SET is_open = FALSE')).toEqual(['3', ['103']]);
    expect(m.paramsOf('SET backlog_rank')).toEqual(['1', ['103']]);
  });

  it('close moves nothing when every issue is Done', async () => {
    const m = make({ status: 'ACTIVE', issues: [issue(1, 'DONE')] });
    await m.service.close(ref, pm);

    expect(m.paramsOf("SET status = 'CLOSED'")).toEqual(['3', 5, 5]);
    expect(m.paramsOf('SET backlog_rank')).toBeUndefined();
  });

  it('close is refused for a planned sprint', async () => {
    const m = make({ issues: [issue(1)] });
    expect(await refused(m, m.service.close(ref, pm))).toEqual({
      status: 422,
      code: 'INVALID_TRANSITION',
    });
  });

  it.each([
    [{ status: 'CLOSED' as const }, 'SPRINT_CLOSED'],
    [{ archived: true }, 'PROJECT_ARCHIVED'],
  ])('every change with %j is 409 %s (BR-15)', async (opts, code) => {
    const m = make({ issues: [issue(1)], ...opts });
    for (const call of [
      m.service.addIssues(ref, ['ECOM-2'], pm),
      m.service.removeIssue(ref, 'ECOM-1', pm),
      m.service.start(ref, DATES, pm),
      m.service.close(ref, pm),
    ]) {
      expect(await refused(m, call)).toEqual({ status: 409, code });
    }
  });

  it('create is refused for an archived project', async () => {
    const m = make({ archived: true });
    await expect(
      m.service.create(project, { name: 'S', goal: '' }, pm),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(m.writes()).toEqual([]);
  });

  it('shows the planned points saved at close once the sprint is closed', async () => {
    const issues = [issue(1, 'DONE', 5)];
    const open = await make({ status: 'ACTIVE', issues }).service.detail(ref);
    expect(open).toMatchObject({ plannedPoints: 5, projectKey: 'ECOM' });
    expect(open.issues).toMatchObject([{ key: 'ECOM-1', storyPoints: 5 }]);

    const closed = await make({
      status: 'CLOSED',
      issues,
      planned: 24,
    }).service.list(project, 2, 10);
    expect(closed).toMatchObject({
      items: [{ plannedPoints: 24, committedPoints: 21, issueCount: 1 }],
      total: 1,
      page: 2,
      size: 10,
    });

    // Closed without a saved total, by the version before BUG-AGL-17-01.
    const old = await make({ status: 'CLOSED', issues }).service.detail(ref);
    expect(old).toMatchObject({ plannedPoints: 21 });
  });

  it('gives the same 404 for a bad id and for a sprint the caller may not see', async () => {
    const { service } = make({ missing: true });
    for (const id of ['abc', '0', '3']) {
      await expect(service.findAccessible(id, pm)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    }
    await expect(service.detail(ref)).rejects.toBeInstanceOf(NotFoundException);
    expect(await make().service.findAccessible('3', pm)).toEqual(ref);
  });
});

describe('assertMayManageSprints', () => {
  it('lets in the manager of this project, also when that is an admin', () => {
    expect(() => assertMayManageSprints(project, pm)).not.toThrow();
    expect(() =>
      assertMayManageSprints(project, { id: '7', role: 'ADMIN' }),
    ).not.toThrow();
  });

  it.each([
    ['an admin who is not the manager', { id: '1', role: 'ADMIN' }],
    ['another project manager', { id: '8', role: 'PROJECT_MANAGER' }],
    ['a team member', { id: '9', role: 'TEAM_MEMBER' }],
    ['a manager who was made a team member', { id: '7', role: 'TEAM_MEMBER' }],
  ])('refuses %s', (_who, actor) => {
    expect(() => assertMayManageSprints(project, actor)).toThrow(
      ForbiddenException,
    );
  });
});
