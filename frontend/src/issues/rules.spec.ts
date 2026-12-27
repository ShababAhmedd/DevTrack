import { describe, expect, it } from 'vitest';
import type { Member } from '../api/projects.ts';
import {
  assigneeOptions,
  canSetPoints,
  canUnassign,
  canWorkOnIssues,
  isNewer,
  issueFormProblems,
  projectKeyOf,
  STORY_POINTS,
  textProblem,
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

describe('textProblem', () => {
  it('requires a value, spaces do not count', () => {
    expect(textProblem('stepsToReproduce', '  ')).toBe(
      'Steps to reproduce are required.',
    );
    expect(textProblem('actualResult', 'Accepted')).toBeUndefined();
  });
  it('limits title and environment only', () => {
    expect(textProblem('title', 'a'.repeat(201))).toBeDefined();
    expect(textProblem('environment', 'e'.repeat(256))).toBeDefined();
    expect(textProblem('expectedResult', 'x'.repeat(5000))).toBeUndefined();
  });
});

describe('isNewer', () => {
  it('is true only for a higher version (SRS §5.4)', () => {
    expect(isNewer({ version: 7 }, { version: 7 })).toBe(false);
    expect(isNewer({ version: 7 }, { version: 8 })).toBe(true);
    expect(isNewer({ version: 8 }, { version: 7 })).toBe(false);
  });
});
