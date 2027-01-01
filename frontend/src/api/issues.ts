// Issues (FR-ISS-01, FR-ISS-04, FR-ISS-05, FR-ISS-07, FR-BUG-01, SRS §5.3, AGL-15.1).
// Backend (AGL-14.1 to 14.3): POST /projects/{key}/issues, GET and PATCH /issues/{key}.
// The server decides who may see or change what (BR-03); this file only calls it
// and turns its answers into messages the screens can show.

import { apiFetch } from './client.ts';

export type IssueType = 'STORY' | 'TASK' | 'BUG';
export type IssueStatus = 'TO_DO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'DONE';
export type Priority = 'LOWEST' | 'LOW' | 'MEDIUM' | 'HIGH' | 'HIGHEST';
export type Severity = 'MINOR' | 'MAJOR' | 'CRITICAL' | 'BLOCKER';

export interface PersonRef {
  id: string;
  name: string;
}

// The bug-only fields (FR-BUG-01). Only a Bug has them.
export interface BugDetails {
  environment: string;
  stepsToReproduce: string;
  expectedResult: string;
  actualResult: string;
  severity: Severity;
}

export interface Issue {
  // e.g. ECOM-101
  key: string;
  type: IssueType;
  title: string;
  description: string;
  status: IssueStatus;
  priority: Priority;
  storyPoints: number | null;
  assignee: PersonRef | null;
  reporter: PersonRef;
  sprint: { id: string; name: string } | null;
  bug: BugDetails | null;
  // raised by the server on every change; the page uses it to see a change,
  // and an edit sends it back in If-Match (SRS §2.2)
  version: number;
  createdAt: string;
  updatedAt: string;
}

// What the create form sends. bug is required for a Bug and left out otherwise.
export interface NewIssue {
  type: IssueType;
  title: string;
  description: string;
  priority: Priority;
  // left out when empty: a team member may not set points (SRS §1.3)
  storyPoints?: number;
  assigneeId: string | null;
  bug?: BugDetails;
}

// What the edit form sends: only the fields that changed. The type is not here:
// it is fixed once the issue exists.
export interface IssueChanges {
  title?: string;
  description?: string;
  priority?: Priority;
  storyPoints?: number | null;
  assigneeId?: string | null;
  bug?: Partial<BugDetails>;
}

// not-found: 404 (missing issue or project, or the user is not a member: the
//   server says the same for all, so nothing leaks)
// forbidden: 403 (the role may not do this, e.g. a team member setting points)
// archived: 409 PROJECT_ARCHIVED (read-only project, BR-15)
// conflict: 409 VERSION_CONFLICT (someone else saved first, SRS §2.2)
// assignee: 422 ASSIGNEE_NOT_MEMBER (BR-06)
// points: 422 INVALID_POINTS (BR-07)
// invalid: 400 or 422 VALIDATION_FAILED (a value the server refused)
// server: anything else, or the backend cannot be reached
export type IssuesErrorKind =
  | 'not-found'
  | 'forbidden'
  | 'archived'
  | 'conflict'
  | 'assignee'
  | 'points'
  | 'invalid'
  | 'server';

const MESSAGES: Record<IssuesErrorKind, string> = {
  'not-found': 'This issue or its project was not found.',
  forbidden: 'You are not allowed to do this.',
  archived: 'This project is archived and read-only.',
  conflict: 'Someone else changed this issue; try again.',
  assignee: 'The assignee must be a member of the project.',
  points: 'Story points must be 1, 2, 3, 5, 8, 13 or 21.',
  invalid: 'Some values are not valid. Check them and try again.',
  server: 'Something went wrong. Please try again.',
};

export class IssuesError extends Error {
  readonly kind: IssuesErrorKind;
  // On a conflict: the issue as it is saved now, so the next try can use it.
  readonly current?: Issue;

  constructor(kind: IssuesErrorKind, current?: Issue) {
    super(MESSAGES[kind]);
    this.kind = kind;
    this.current = current;
  }
}

// Sends the request and returns the response when it is a success. Every other
// outcome becomes an IssuesError.
async function call(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await apiFetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init.headers },
    });
  } catch {
    throw new IssuesError('server'); // network down
  }
  if (res.ok) {
    return res;
  }
  const body = (await res.json().catch(() => ({}))) as {
    code?: string;
    current?: Issue;
  };
  if (res.status === 404) {
    throw new IssuesError('not-found');
  }
  if (res.status === 403) {
    throw new IssuesError('forbidden');
  }
  if (res.status === 409 && body.code === 'PROJECT_ARCHIVED') {
    throw new IssuesError('archived');
  }
  if (res.status === 409 && body.code === 'VERSION_CONFLICT') {
    throw new IssuesError('conflict', body.current);
  }
  if (res.status === 422 && body.code === 'ASSIGNEE_NOT_MEMBER') {
    throw new IssuesError('assignee');
  }
  if (res.status === 422 && body.code === 'INVALID_POINTS') {
    throw new IssuesError('points');
  }
  if (res.status === 400 || res.status === 422) {
    throw new IssuesError('invalid');
  }
  throw new IssuesError('server');
}

// Keys go into a URL path, so they are encoded.
function issuePath(key: string): string {
  return `/issues/${encodeURIComponent(key)}`;
}

// Creates a Story, Task or Bug; the server gives it the next key (BR-05).
// The server takes the bug fields at the top level, not inside `bug`.
export async function createIssue(
  projectKey: string,
  issue: NewIssue,
): Promise<Issue> {
  const { bug, ...fields } = issue;
  const res = await call(`/projects/${encodeURIComponent(projectKey)}/issues`, {
    method: 'POST',
    body: JSON.stringify({ ...fields, ...bug }),
  });
  return (await res.json()) as Issue;
}

export async function getIssue(key: string): Promise<Issue> {
  const res = await call(issuePath(key));
  return (await res.json()) as Issue;
}

// Sends only the fields that changed, with the version they were made on, and
// returns the saved issue. Like create, the bug fields go at the top level.
export async function updateIssue(
  key: string,
  version: number,
  changes: IssueChanges,
): Promise<Issue> {
  const { bug, ...fields } = changes;
  const res = await call(issuePath(key), {
    method: 'PATCH',
    headers: { 'If-Match': `"${version}"` },
    body: JSON.stringify({ ...fields, ...bug }),
  });
  return (await res.json()) as Issue;
}
