import { describe, expect, it } from 'vitest';
import type { BacklogItem } from '../api/backlog.ts';
import {
  appendPage,
  backlogCountLabel,
  canRank,
  moveItem,
  movedMessage,
  rankRequest,
} from './rules.ts';

const rows = (...keys: string[]) => keys.map((key) => ({ key }));

function item(key: string): BacklogItem {
  return {
    id: key,
    key,
    type: 'STORY',
    title: key,
    status: 'TO_DO',
    priority: 'MEDIUM',
    storyPoints: null,
    assignee: null,
    version: 1,
  };
}

describe('canRank (FR-ISS-03, SRS §1.3, BR-15)', () => {
  const project = { managerId: '2', isArchived: false };

  it('lets an admin and the project manager of this project rank', () => {
    expect(canRank(project, '1', 'ADMIN')).toBe(true);
    expect(canRank(project, '2', 'PROJECT_MANAGER')).toBe(true);
  });

  it('refuses a team member, and a project manager of another project', () => {
    expect(canRank(project, '4', 'TEAM_MEMBER')).toBe(false);
    expect(canRank(project, '3', 'PROJECT_MANAGER')).toBe(false);
  });

  it('refuses a team member even if recorded as the manager', () => {
    expect(canRank(project, '2', 'TEAM_MEMBER')).toBe(false);
  });

  it('refuses everyone on an archived project', () => {
    const archived = { ...project, isArchived: true };
    expect(canRank(archived, '1', 'ADMIN')).toBe(false);
    expect(canRank(archived, '2', 'PROJECT_MANAGER')).toBe(false);
  });

  it('refuses when signed out', () => {
    expect(canRank(project, null, null)).toBe(false);
  });
});

describe('rankRequest', () => {
  const list = rows('ECOM-101', 'ECOM-102', 'ECOM-120');

  it('moving up puts the issue before the row at the target', () => {
    // FR-ISS-03: ECOM-120 dragged above ECOM-101
    expect(rankRequest(list, 2, 0)).toEqual({
      issueKey: 'ECOM-120',
      target: { beforeKey: 'ECOM-101' },
    });
  });

  it('moving down puts the issue after the row at the target', () => {
    expect(rankRequest(list, 0, 1)).toEqual({
      issueKey: 'ECOM-101',
      target: { afterKey: 'ECOM-102' },
    });
  });

  it('gives null when nothing moves or an index is outside the list', () => {
    expect(rankRequest(list, 1, 1)).toBeNull();
    expect(rankRequest(list, 0, -1)).toBeNull();
    expect(rankRequest(list, 2, 3)).toBeNull();
  });
});

describe('moveItem', () => {
  it('moves one row and keeps the order of the others', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('matches what the server does for the same request', () => {
    // up: before the row at "to"; down: after the row at "to"
    const list = ['a', 'b', 'c', 'd'];
    expect(moveItem(list, 2, 1)).toEqual(['a', 'c', 'b', 'd']);
    expect(moveItem(list, 1, 2)).toEqual(['a', 'c', 'b', 'd']);
  });

  it('returns the same list when nothing moves', () => {
    const list = ['a', 'b'];
    expect(moveItem(list, 1, 1)).toBe(list);
    expect(moveItem(list, 5, 0)).toBe(list);
  });
});

describe('appendPage', () => {
  it('adds the next page and skips rows already shown', () => {
    const shown = [item('ECOM-1'), item('ECOM-2')];
    const next = [item('ECOM-2'), item('ECOM-3')];
    expect(appendPage(shown, next).map((i) => i.key)).toEqual([
      'ECOM-1',
      'ECOM-2',
      'ECOM-3',
    ]);
  });
});

describe('backlogCountLabel', () => {
  it('says how many are shown', () => {
    expect(backlogCountLabel(0, 0)).toBe('The backlog is empty');
    expect(backlogCountLabel(1, 1)).toBe('1 issue');
    expect(backlogCountLabel(30, 30)).toBe('30 issues');
    expect(backlogCountLabel(25, 30)).toBe('Showing 25 of 30 issues');
  });
});

describe('movedMessage', () => {
  it('gives the new position counted from 1', () => {
    expect(movedMessage('ECOM-120', 0, 12)).toBe(
      'ECOM-120 moved to position 1 of 12.',
    );
  });
});
