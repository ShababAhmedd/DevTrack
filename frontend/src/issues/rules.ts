// Checks and texts for the issue screens (AGL-15.1), kept out of the components
// so they are unit tested.

import type {
  Issue,
  IssueStatus,
  IssueType,
  Priority,
  Severity,
} from '../api/issues.ts';
import type { Member, Project } from '../api/projects.ts';
import type { Role } from '../auth/roles.ts';

export const TYPE_LABELS: Record<IssueType, string> = {
  STORY: 'Story',
  TASK: 'Task',
  BUG: 'Bug',
};

export const STATUS_LABELS: Record<IssueStatus, string> = {
  TO_DO: 'To Do',
  IN_PROGRESS: 'In Progress',
  IN_REVIEW: 'In Review',
  DONE: 'Done',
};

// Lowest first, as the select shows them.
export const PRIORITY_LABELS: Record<Priority, string> = {
  LOWEST: 'Lowest',
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  HIGHEST: 'Highest',
};

export const SEVERITY_LABELS: Record<Severity, string> = {
  MINOR: 'Minor',
  MAJOR: 'Major',
  CRITICAL: 'Critical',
  BLOCKER: 'Blocker',
};

// BR-07: story points are one of these, or empty.
export const STORY_POINTS = [1, 2, 3, 5, 8, 13, 21] as const;

// issues.title is VARCHAR(200), bug_details.environment VARCHAR(255).
export const ISSUE_TITLE_MAX = 200;
export const ENVIRONMENT_MAX = 255;

// SRS §5.4 (Q8): the issue page looks for changes every 5 seconds.
export const ISSUE_REFRESH_MS = 5000;

export interface IssueFormValues {
  type: IssueType;
  title: string;
  environment: string;
  stepsToReproduce: string;
  expectedResult: string;
  actualResult: string;
  severity: Severity | '';
}

export type IssueFormErrors = Partial<
  Record<Exclude<keyof IssueFormValues, 'type'>, string>
>;

// The text fields that must not be empty (FR-ISS-01, FR-BUG-01).
export type TextField =
  | 'title'
  | 'environment'
  | 'stepsToReproduce'
  | 'expectedResult'
  | 'actualResult';

const REQUIRED: Record<TextField, string> = {
  title: 'Title is required.',
  environment: 'Environment is required.',
  stepsToReproduce: 'Steps to reproduce are required.',
  expectedResult: 'Expected result is required.',
  actualResult: 'Actual result is required.',
};

const MAX: Partial<Record<TextField, number>> = {
  title: ISSUE_TITLE_MAX,
  environment: ENVIRONMENT_MAX,
};

// The check of one text field, used by the create form and by editing a field
// in place on the issue page. undefined = valid.
export function textProblem(
  field: TextField,
  value: string,
): string | undefined {
  const text = value.trim();
  if (!text) {
    return REQUIRED[field];
  }
  const max = MAX[field];
  if (max !== undefined && text.length > max) {
    return `Use at most ${max} characters.`;
  }
  return undefined;
}

// The required-field checks of the create form. The bug fields are checked
// only for a Bug. Empty object = valid.
export function issueFormProblems(values: IssueFormValues): IssueFormErrors {
  const fields: TextField[] =
    values.type === 'BUG'
      ? [
          'title',
          'environment',
          'stepsToReproduce',
          'expectedResult',
          'actualResult',
        ]
      : ['title'];
  const errors: IssueFormErrors = {};
  for (const field of fields) {
    const problem = textProblem(field, values[field]);
    if (problem) {
      errors[field] = problem;
    }
  }
  if (values.type === 'BUG' && !values.severity) {
    errors.severity = 'Severity is required.';
  }
  return errors;
}

// SRS §1.3: only an admin or a project manager sets story points. The server
// checks again; this only locks the field.
export function canSetPoints(role: Role | null): boolean {
  return role === 'ADMIN' || role === 'PROJECT_MANAGER';
}

// The people the assignee field offers (SRS §1.3, BR-06). Everyone is a project
// member. A team member may assign only to themself, so they get just that
// option; the current assignee stays listed so the field still shows them.
export function assigneeOptions(
  members: Member[],
  role: Role | null,
  userId: string | null,
  currentAssigneeId: string | null,
): Member[] {
  if (canSetPoints(role)) {
    return members;
  }
  return members.filter((m) => m.id === userId || m.id === currentAssigneeId);
}

// Whether the assignee can be cleared. A team member may assign only to
// themself (SRS §1.3), so they cannot take an issue away from someone else.
export function canUnassign(
  role: Role | null,
  userId: string | null,
  currentAssigneeId: string | null,
): boolean {
  return (
    canSetPoints(role) ||
    currentAssigneeId === null ||
    currentAssigneeId === userId
  );
}

// SRS §5.4: a refreshed issue replaces the one on screen only when it is newer.
// An older answer (a check sent before a save finished) is ignored.
export function isNewer(
  current: Pick<Issue, 'version'>,
  next: Pick<Issue, 'version'>,
): boolean {
  return next.version > current.version;
}

// Whether issues can be created or edited in the project. Every member may
// (SRS §1.3), but an archived project is read-only (BR-15). The server checks
// again (409).
export function canWorkOnIssues(project: Pick<Project, 'isArchived'>): boolean {
  return !project.isArchived;
}

// "ECOM-101" → "ECOM". Issue keys are the project key, a dash and a number.
export function projectKeyOf(issueKey: string): string {
  const dash = issueKey.lastIndexOf('-');
  return dash > 0 ? issueKey.slice(0, dash) : issueKey;
}
