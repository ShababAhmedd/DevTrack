import { describe, expect, it } from 'vitest';
import type { Issue } from '../api/issues.ts';
import type { Member } from '../api/projects.ts';
import {
  assigneeOptions,
  canSetPoints,
  canUnassign,
  canWorkOnIssues,
  formatDateTime,
  hasChanged,
  issueChanges,
  issueFormProblems,
  projectKeyOf,
  STORY_POINTS,
  type IssueFormValues,
} from './rules.ts';

const story: IssueFormValues = {
  type: 'STORY',
  title: 'Customer registration',
  environment: '',
  stepsToReproduce: '',
  expectedResult: '',
  actualResult: '',
  severity: '',
};

const bug: IssueFormValues = {
  type: 'BUG',
  title: 'Duplicate registration allowed',
  environment: 'Staging, Chrome 130',
  stepsToReproduce: '1. Register twice',
  expectedResult: 'Refused',
  actualResult: 'Accepted',
  severity: 'MAJOR',
};

describe('issueFormProblems', () => {
  it('accepts a story with only a title', () => {
    expect(issueFormProblems(story)).toEqual({});
  });
  it('requires a title (FR-ISS-01)', () => {
    expect(issueFormProblems({ ...story, title: '   ' })).toEqual({
      title: 'Title is required.',
    });
  });
  it('limits the title to 200 characters', () => {
    expect(issueFormProblems({ ...story, title: 'a'.repeat(200) })).toEqual({});
    expect(
      issueFormProblems({ ...story, title: 'a'.repeat(201) }).title,
    ).toBeDefined();
  });
  it('does not ask a story or task for bug fields', () => {
    expect(issueFormProblems({ ...story, type: 'TASK' })).toEqual({});
  });
  it('accepts a complete bug', () => {
    expect(issueFormProblems(bug)).toEqual({});
  });
  it('requires every bug field (FR-BUG-01)', () => {
    expect(
      Object.keys(
        issueFormProblems({ ...story, type: 'BUG', title: 'Broken' }),
      ).sort(),
    ).toEqual([
      'actualResult',
      'environment',
      'expectedResult',
      'severity',
      'stepsToReproduce',
    ]);
  });
  it('limits the environment to 255 characters', () => {
    expect(
      issueFormProblems({ ...bug, environment: 'e'.repeat(256) }).environment,
    ).toBeDefined();
  });
});

describe('STORY_POINTS', () => {
  it('lists exactly the BR-07 values', () => {
    expect([...STORY_POINTS]).toEqual([1, 2, 3, 5, 8, 13, 21]);
  });
});

describe('canSetPoints', () => {
  it('is true for an admin and a project manager only (SRS §1.3)', () => {
    expect(canSetPoints('ADMIN')).toBe(true);
    expect(canSetPoints('PROJECT_MANAGER')).toBe(true);
    expect(canSetPoints('TEAM_MEMBER')).toBe(false);
    expect(canSetPoints(null)).toBe(false);
  });
});

describe('canWorkOnIssues', () => {
  it('is true in an active project and false in an archived one (BR-15)', () => {
    expect(canWorkOnIssues({ isArchived: false })).toBe(true);
    expect(canWorkOnIssues({ isArchived: true })).toBe(false);
  });
});

describe('assigneeOptions', () => {
  const members = [
    { id: '1', name: 'Rahim' },
    { id: '2', name: 'Karim' },
    { id: '3', name: 'Nila' },
  ] as Member[];

  it('offers every member to a manager or an admin', () => {
    expect(assigneeOptions(members, 'PROJECT_MANAGER', '1', null)).toEqual(
      members,
    );
    expect(assigneeOptions(members, 'ADMIN', '9', null)).toEqual(members);
  });
  it('offers a team member only themself (SRS §1.3)', () => {
    expect(
      assigneeOptions(members, 'TEAM_MEMBER', '2', null).map((m) => m.id),
    ).toEqual(['2']);
  });
  it('keeps the current assignee listed for a team member', () => {
    expect(
      assigneeOptions(members, 'TEAM_MEMBER', '2', '3').map((m) => m.id),
    ).toEqual(['2', '3']);
  });
});

describe('projectKeyOf', () => {
  it('takes the part before the last dash', () => {
    expect(projectKeyOf('ECOM-101')).toBe('ECOM');
  });
  it('returns the text itself when there is no number', () => {
    expect(projectKeyOf('ECOM')).toBe('ECOM');
  });
});

describe('formatDateTime', () => {
  it('formats a date and time', () => {
    expect(formatDateTime('2026-11-10T04:21:09Z')).toMatch(/Nov 2026/);
  });
  it('returns a value it cannot read unchanged', () => {
    expect(formatDateTime('not a date')).toBe('not a date');
  });
});

describe('canUnassign', () => {
  it('lets a manager or an admin clear any assignee', () => {
    expect(canUnassign('PROJECT_MANAGER', '1', '3')).toBe(true);
    expect(canUnassign('ADMIN', '1', '3')).toBe(true);
  });
  it('lets a team member clear only their own assignment (SRS §1.3)', () => {
    expect(canUnassign('TEAM_MEMBER', '2', '2')).toBe(true);
    expect(canUnassign('TEAM_MEMBER', '2', null)).toBe(true);
    expect(canUnassign('TEAM_MEMBER', '2', '3')).toBe(false);
  });
});

const savedBug = {
  environment: 'Staging, Chrome 130',
  stepsToReproduce: '1. Register twice',
  expectedResult: 'Refused',
  actualResult: 'Accepted',
  severity: 'MAJOR' as const,
};

const issue: Issue = {
  key: 'ECOM-125',
  type: 'BUG',
  title: 'Duplicate registration allowed',
  description: '',
  status: 'TO_DO',
  priority: 'HIGH',
  storyPoints: 3,
  assignee: { id: '14', name: 'Karim' },
  reporter: { id: '9', name: 'Hasan' },
  sprint: null,
  bug: savedBug,
  version: 7,
  createdAt: '2026-11-10T04:21:09Z',
  updatedAt: '2026-11-10T04:21:09Z',
};

const unchanged = {
  title: issue.title,
  description: issue.description,
  priority: issue.priority,
  storyPoints: issue.storyPoints,
  assigneeId: '14',
  bug: savedBug,
};

describe('issueChanges', () => {
  it('is empty when nothing changed', () => {
    expect(issueChanges(issue, unchanged)).toEqual({});
  });
  it('sends only the changed fields', () => {
    expect(
      issueChanges(issue, { ...unchanged, priority: 'LOW', title: 'New' }),
    ).toEqual({ priority: 'LOW', title: 'New' });
  });
  it('sends null when points or the assignee are cleared', () => {
    expect(
      issueChanges(issue, {
        ...unchanged,
        storyPoints: null,
        assigneeId: null,
      }),
    ).toEqual({ storyPoints: null, assigneeId: null });
  });
  it('sends only the bug fields that changed', () => {
    expect(
      issueChanges(issue, {
        ...unchanged,
        bug: { ...savedBug, severity: 'CRITICAL' },
      }),
    ).toEqual({ bug: { severity: 'CRITICAL' } });
  });
  it('sends no bug object for a story', () => {
    const story = { ...issue, type: 'STORY' as const, bug: null };
    expect(issueChanges(story, { ...unchanged, bug: null })).toEqual({});
  });
});

describe('hasChanged', () => {
  it('is true only when the version moved (SRS §5.4)', () => {
    expect(hasChanged({ version: 7 }, { version: 7 })).toBe(false);
    expect(hasChanged({ version: 7 }, { version: 8 })).toBe(true);
  });
});
