import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { DatabaseService } from '../database/database.service.js';
import type { ProjectAccess } from '../projects/project-access.js';
import { parseBacklogMove } from './backlog-input.js';
import { assertMayRank, BacklogService } from './backlog.service.js';

const project: ProjectAccess = {
  id: '1',
  key: 'ECOM',
  managerId: '7',
  isArchived: false,
};
const pm = { id: '7', role: 'PROJECT_MANAGER' };

const row = (number: number) => ({
  id: String(number),
  number,
  type: 'TASK',
  title: `Issue ${number}`,
  status: 'TO_DO',
  priority: 'MEDIUM',
  story_points: null,
  version: 1,
  assignee_id: null,
  assignee_name: null,
  in_backlog: true,
});

// The transaction answers by statement; `placed` says, call by call, whether
// a rank could be found between the neighbours.
function make(opts: { placed?: boolean[]; archived?: boolean } = {}) {
  const placed = [...(opts.placed ?? [true])];
  const sent: string[] = [];
  const query = vi.fn((sql: string) => {
    sent.push(sql);
    if (sql.includes('FOR NO KEY UPDATE')) {
      return Promise.resolve([{ is_archived: opts.archived ?? false }]);
    }
    if (sql.includes('WITH target')) {
      return Promise.resolve(placed.shift() ? [{ id: '2' }] : []);
    }
    if (sql.includes('row_number()')) return Promise.resolve([]);
    return Promise.resolve([row(1), row(2)]);
  });
  const transaction = vi.fn(async (fn: (q: typeof query) => unknown) =>
    fn(query),
  );
  const db = { query: vi.fn(), transaction } as unknown as DatabaseService;
  return { service: new BacklogService(db), sent, transaction };
}

const move = {
  issueKey: 'ECOM-2',
  position: 'beforeKey' as const,
  targetKey: 'ecom-1',
};
const renumbered = (sent: string[]) =>
  sent.filter((s) => s.includes('row_number()')).length;

describe('parseBacklogMove', () => {
  it('reads beforeKey or afterKey; null counts as not sent', () => {
    expect(
      parseBacklogMove({ issueKey: ' ECOM-2 ', beforeKey: 'ECOM-1' }),
    ).toEqual({
      issueKey: 'ECOM-2',
      position: 'beforeKey',
      targetKey: 'ECOM-1',
    });
    expect(
      parseBacklogMove({
        issueKey: 'ECOM-2',
        beforeKey: null,
        afterKey: 'ECOM-3',
      }),
    ).toMatchObject({ position: 'afterKey', targetKey: 'ECOM-3' });
  });

  it.each([
    [{ beforeKey: 'ECOM-1' }, 'issueKey'],
    [{ issueKey: 5, beforeKey: 'ECOM-1' }, 'issueKey'],
    [{ issueKey: 'ECOM-2' }, 'beforeKey'],
    [
      { issueKey: 'ECOM-2', beforeKey: 'ECOM-1', afterKey: 'ECOM-3' },
      'beforeKey',
    ],
    [{ issueKey: 'ECOM-2', afterKey: '  ' }, 'afterKey'],
    [{ issueKey: 'ECOM-2', afterKey: 'ecom-2' }, 'afterKey'],
  ])('%j is 422 naming %s', (body, field) => {
    let error: unknown;
    try {
      parseBacklogMove(body);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as UnprocessableEntityException).getResponse()).toMatchObject(
      { code: 'VALIDATION_FAILED', field },
    );
  });
});

describe('assertMayRank', () => {
  it("lets the project's manager and any admin rank", () => {
    expect(() => assertMayRank(project, pm)).not.toThrow();
    expect(() =>
      assertMayRank(project, { id: '1', role: 'ADMIN' }),
    ).not.toThrow();
  });

  it.each([
    ['a team member', { id: '9', role: 'TEAM_MEMBER' }],
    ['another project manager', { id: '8', role: 'PROJECT_MANAGER' }],
    ['a manager demoted to team member', { id: '7', role: 'TEAM_MEMBER' }],
  ])('refuses %s with 403', (_who, actor) => {
    expect(() => assertMayRank(project, actor)).toThrow(ForbiddenException);
  });
});

describe('BacklogService.move', () => {
  it('places the issue once when there is room between the ranks', async () => {
    const { service, sent } = make();
    await expect(service.move(project, move)).resolves.toMatchObject({
      key: 'ECOM-2',
    });
    expect(renumbered(sent)).toBe(0);
  });

  it('spaces the ranks out and tries again when there is no room', async () => {
    const { service, sent } = make({ placed: [false, true] });
    await service.move(project, move);
    expect(renumbered(sent)).toBe(1);
  });

  it.each(['HRMS-1', 'ECOM-0', 'nonsense'])(
    'refuses %s before starting a transaction',
    async (targetKey) => {
      const { service, transaction } = make();
      await expect(
        service.move(project, { ...move, targetKey }),
      ).rejects.toThrow(NotFoundException);
      expect(transaction).not.toHaveBeenCalled();
    },
  );

  it('refuses a project archived after the guard read it', async () => {
    const { service, sent } = make({ archived: true });
    await expect(service.move(project, move)).rejects.toThrow(
      ConflictException,
    );
    expect(sent).toHaveLength(1);
  });
});
