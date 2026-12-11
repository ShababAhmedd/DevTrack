import { describe, expect, it } from 'vitest';
import {
  canCreateProject,
  canManageMembers,
  endDateProblem,
  formatDate,
  projectFormProblems,
  projectKeyProblem,
  projectNameProblem,
  projectsPagerLabel,
  startDateProblem,
} from './rules.ts';

const project = { managerId: '7', isArchived: false };

describe('canManageMembers', () => {
  it('is true for the project manager', () => {
    expect(canManageMembers(project, '7', 'PROJECT_MANAGER')).toBe(true);
  });
  it('is true for an admin who is not the manager', () => {
    expect(canManageMembers(project, '1', 'ADMIN')).toBe(true);
  });
  it('is false for a team member', () => {
    expect(canManageMembers(project, '9', 'TEAM_MEMBER')).toBe(false);
  });
  it('is false for a project manager of another project', () => {
    expect(canManageMembers(project, '8', 'PROJECT_MANAGER')).toBe(false);
  });
  it('is false when the user is not known', () => {
    expect(canManageMembers(project, null, null)).toBe(false);
  });
  it('is false on an archived project, even for the manager and admin', () => {
    const archived = { ...project, isArchived: true };
    expect(canManageMembers(archived, '7', 'PROJECT_MANAGER')).toBe(false);
    expect(canManageMembers(archived, '1', 'ADMIN')).toBe(false);
  });
});

describe('projectsPagerLabel', () => {
  it('shows Loading... before the first list', () => {
    expect(projectsPagerLabel(null, true, 1, 25)).toBe('Loading...');
    expect(projectsPagerLabel(null, false, 1, 25)).toBe('');
  });
  it('says No projects for an empty list', () => {
    expect(projectsPagerLabel(0, false, 1, 25)).toBe('No projects');
  });
  it('shows the range of the page', () => {
    expect(projectsPagerLabel(60, false, 2, 25)).toBe('Showing 26–50 of 60');
    expect(projectsPagerLabel(60, false, 3, 25)).toBe('Showing 51–60 of 60');
  });
});

describe('formatDate', () => {
  it('formats a plain day without moving it', () => {
    expect(formatDate('2026-11-02')).toBe('2 Nov 2026');
    expect(formatDate('2027-01-01')).toBe('1 Jan 2027');
  });
  it('returns text that is not a day as it is', () => {
    expect(formatDate('soon')).toBe('soon');
  });
});

describe('project form validation', () => {
  const ok = {
    name: 'Shop',
    key: 'ecom',
    startDate: '2026-11-02',
    endDate: '2027-01-22',
  };

  it('accepts a complete form', () => {
    expect(projectFormProblems(ok, true)).toEqual({});
  });
  it('requires every field when creating', () => {
    const errors = projectFormProblems(
      { name: ' ', key: '', startDate: '', endDate: '' },
      true,
    );
    expect(Object.keys(errors).sort()).toEqual([
      'endDate',
      'key',
      'name',
      'startDate',
    ]);
    expect(errors.name).toBe('Project name is required.');
    expect(errors.key).toBe('Project key is required.');
  });
  it('does not check the key when editing', () => {
    expect(projectFormProblems({ ...ok, key: '' }, false)).toEqual({});
  });
  it('refuses a key that is not 2 to 10 letters', () => {
    for (const key of ['a', 'abcdefghijk', 'EC0M', 'EC OM', 'straße']) {
      expect(projectKeyProblem(key)).toBe('Use 2 to 10 letters A-Z.');
    }
    expect(projectKeyProblem(' Ecom ')).toBeUndefined();
  });
  it('refuses a name over 120 characters', () => {
    expect(projectNameProblem('a'.repeat(121))).toBe(
      'Use at most 120 characters.',
    );
    expect(projectNameProblem('a'.repeat(120))).toBeUndefined();
  });
  it('refuses an end date before the start date, accepts the same day', () => {
    expect(endDateProblem('2026-11-02', '2026-11-01')).toBe(
      'End date must not be before the start date.',
    );
    expect(endDateProblem('2026-11-02', '2026-11-02')).toBeUndefined();
  });
  it('refuses a day that does not exist', () => {
    expect(startDateProblem('2026-02-31')).toBe('Enter a valid date.');
    expect(endDateProblem('2026-01-01', '2026-13-01')).toBe(
      'Enter a valid date.',
    );
  });
});

describe('canCreateProject', () => {
  it('is true for admin and project manager only', () => {
    expect(canCreateProject('ADMIN')).toBe(true);
    expect(canCreateProject('PROJECT_MANAGER')).toBe(true);
    expect(canCreateProject('TEAM_MEMBER')).toBe(false);
    expect(canCreateProject(null)).toBe(false);
  });
});
