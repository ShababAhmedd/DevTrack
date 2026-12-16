// Checks and texts for the issue screens (AGL-15.1), kept out of the components
// so they are unit tested.

import type {
  BugDetails,
  Issue,
  IssueChanges,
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

// The required-field checks of the issue form (FR-ISS-01, FR-BUG-01). The bug
// fields are checked only for a Bug. Empty object = valid.
export function issueFormProblems(values: IssueFormValues): IssueFormErrors {
  const errors: IssueFormErrors = {};
  const title = values.title.trim();
  if (!title) {
    errors.title = 'Title is required.';
  } else if (title.length > ISSUE_TITLE_MAX) {
    errors.title = `Use at most ${ISSUE_TITLE_MAX} characters.`;
  }
  if (values.type !== 'BUG') {
    return errors;
  }
  const environment = values.environment.trim();
  if (!environment) {
    errors.environment = 'Environment is required.';
  } else if (environment.length > ENVIRONMENT_MAX) {
    errors.environment = `Use at most ${ENVIRONMENT_MAX} characters.`;
  }
  if (!values.stepsToReproduce.trim()) {
    errors.stepsToReproduce = 'Steps to reproduce are required.';
  }
  if (!values.expectedResult.trim()) {
    errors.expectedResult = 'Expected result is required.';
  }
  if (!values.actualResult.trim()) {
    errors.actualResult = 'Actual result is required.';
  }
  if (!values.severity) {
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

// What the edit form holds when it is saved (values already trimmed).
export interface IssueEdit {
  title: string;
  description: string;
  priority: Priority;
  storyPoints: number | null;
  assigneeId: string | null;
  // null for a Story or Task
  bug: BugDetails | null;
}

// The PATCH body for an edit: only the fields that changed, and only the bug
// fields that changed. An empty object means there is nothing to save.
export function issueChanges(issue: Issue, edit: IssueEdit): IssueChanges {
  const out: IssueChanges = {};
  if (edit.title !== issue.title) out.title = edit.title;
  if (edit.description !== issue.description) {
    out.description = edit.description;
  }
  if (edit.priority !== issue.priority) out.priority = edit.priority;
  if (edit.storyPoints !== issue.storyPoints) {
    out.storyPoints = edit.storyPoints;
  }
  if (edit.assigneeId !== (issue.assignee?.id ?? null)) {
    out.assigneeId = edit.assigneeId;
  }
  const saved = issue.bug;
  if (saved && edit.bug) {
    const bug = Object.fromEntries(
      Object.entries(edit.bug).filter(
        ([field, value]) => saved[field as keyof BugDetails] !== value,
      ),
    );
    if (Object.keys(bug).length > 0) out.bug = bug;
  }
  return out;
}

// SRS §5.4: a refreshed issue replaces the one on screen only when it changed.
export function hasChanged(
  current: Pick<Issue, 'version'>,
  next: Pick<Issue, 'version'>,
): boolean {
  return next.version !== current.version;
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

// "2026-11-10T04:21:09Z" → "10 Nov 2026, 10:21" in the viewer's time zone.
export function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
