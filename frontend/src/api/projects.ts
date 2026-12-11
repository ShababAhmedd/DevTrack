// Projects and their members (FR-PRJ-01..04, SRS §5.3, AGL-12).
// Backend: GET /projects, GET /projects/{key}, GET and POST /projects/{key}/members,
// DELETE /projects/{key}/members/{userId}, GET /projects/{key}/member-candidates.
// The server decides who may see or change what (BR-03); this file only calls it
// and turns its answers into messages the screens can show.

import type { Role } from '../auth/roles.ts';
import { apiFetch } from './client.ts';

export interface Project {
  id: string;
  key: string;
  name: string;
  description: string;
  objectives: string;
  // YYYY-MM-DD
  startDate: string;
  endDate: string;
  // user id of the project's manager
  managerId: string;
  isArchived: boolean;
  createdAt: string;
}

export interface ProjectPage {
  items: Project[];
  total: number;
  page: number;
  size: number;
}

export interface Member {
  id: string;
  name: string;
  email: string;
  role: Role;
  addedAt: string;
}

// A user who can still be added to the project (no addedAt: not a member yet).
export type Candidate = Omit<Member, 'addedAt'>;

// not-found: 404 (missing project, or the user is not a member: the server says
//   the same for both, so nothing leaks)
// forbidden: 403 (a member who is not the manager)
// archived: 409 PROJECT_ARCHIVED (read-only project)
// manager: 422 MANAGER_NOT_REMOVABLE
// key-taken: 409 PROJECT_KEY_TAKEN (creating a project)
// invalid: 400 or 422 VALIDATION_FAILED (a value the server refused)
// server: anything else, or the backend cannot be reached
export type ProjectsErrorKind =
  | 'not-found'
  | 'forbidden'
  | 'archived'
  | 'manager'
  | 'key-taken'
  | 'invalid'
  | 'server';

const MESSAGES: Record<ProjectsErrorKind, string> = {
  'not-found': 'This project or member was not found.',
  forbidden: 'Only the project manager or an admin can do this.',
  archived: 'This project is archived and read-only.',
  manager: 'The project manager cannot be removed.',
  'key-taken': 'A project with this key already exists.',
  invalid: 'Some values are not valid. Check them and try again.',
  server: 'Something went wrong. Please try again.',
};

export class ProjectsError extends Error {
  readonly kind: ProjectsErrorKind;

  constructor(kind: ProjectsErrorKind) {
    super(MESSAGES[kind]);
    this.kind = kind;
  }
}

// Sends the request and returns the response when it is a success. Every other
// outcome becomes a ProjectsError. A 204 has no body, so callers read it themselves.
async function call(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await apiFetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init.headers },
    });
  } catch {
    throw new ProjectsError('server'); // network down
  }
  if (res.ok) {
    return res;
  }
  const body = (await res.json().catch(() => ({}))) as { code?: string };
  if (res.status === 404) {
    throw new ProjectsError('not-found');
  }
  if (res.status === 403) {
    throw new ProjectsError('forbidden');
  }
  if (res.status === 409 && body.code === 'PROJECT_ARCHIVED') {
    throw new ProjectsError('archived');
  }
  if (res.status === 422 && body.code === 'MANAGER_NOT_REMOVABLE') {
    throw new ProjectsError('manager');
  }
  if (res.status === 409 && body.code === 'PROJECT_KEY_TAKEN') {
    throw new ProjectsError('key-taken');
  }
  if (res.status === 400 || res.status === 422) {
    throw new ProjectsError('invalid');
  }
  throw new ProjectsError('server');
}

// A project key goes into a URL path, so it is encoded.
function projectPath(key: string): string {
  return `/projects/${encodeURIComponent(key)}`;
}

// One page of the caller's projects. The server filters by membership (BR-03),
// so this is never "all projects" unless the caller is an admin.
export async function listProjects(params: {
  page: number;
  size: number;
}): Promise<ProjectPage> {
  const query = new URLSearchParams({
    page: String(params.page),
    size: String(params.size),
  });
  const res = await call(`/projects?${query.toString()}`);
  return (await res.json()) as ProjectPage;
}

export async function getProject(key: string): Promise<Project> {
  const res = await call(projectPath(key));
  return (await res.json()) as Project;
}

export async function listMembers(key: string): Promise<Member[]> {
  const res = await call(`${projectPath(key)}/members`);
  return (await res.json()) as Member[];
}

// Users the manager can still add; q is part of a name or email.
export async function listCandidates(
  key: string,
  q: string,
): Promise<Candidate[]> {
  const query = new URLSearchParams();
  const text = q.trim();
  if (text) {
    query.set('q', text);
  }
  const res = await call(
    `${projectPath(key)}/member-candidates?${query.toString()}`,
  );
  return (await res.json()) as Candidate[];
}

// Adds the users and returns the new full member list. Adding someone who is
// already a member is not an error.
export async function addMembers(
  key: string,
  userIds: string[],
): Promise<Member[]> {
  const res = await call(`${projectPath(key)}/members`, {
    method: 'POST',
    body: JSON.stringify({ userIds }),
  });
  return (await res.json()) as Member[];
}

// Removes one member. Their issues in this project become unassigned (BR-06).
export async function removeMember(key: string, userId: string): Promise<void> {
  await call(`${projectPath(key)}/members/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
}

// What the project form sends (FR-PRJ-01). Dates are YYYY-MM-DD.
export interface NewProject {
  name: string;
  key: string;
  startDate: string;
  endDate: string;
  description: string;
  objectives: string;
}

// The key is not here: it never changes (BR-14). isArchived true archives.
export interface ProjectChanges {
  name?: string;
  startDate?: string;
  endDate?: string;
  description?: string;
  objectives?: string;
  isArchived?: boolean;
}

// The server saves the key in uppercase. Only manager or admin may call this.
export async function createProject(project: NewProject): Promise<Project> {
  const res = await call('/projects', {
    method: 'POST',
    body: JSON.stringify(project),
  });
  return (await res.json()) as Project;
}

// Sends only the fields that changed (FR-PRJ-02).
export async function updateProject(
  key: string,
  changes: ProjectChanges,
): Promise<Project> {
  const res = await call(projectPath(key), {
    method: 'PATCH',
    body: JSON.stringify(changes),
  });
  return (await res.json()) as Project;
}

// "Delete" a project: the server has no hard delete, it archives (BR-15). The
// project and its issues stay as read-only history and there is no way back
// through the API.
export function archiveProject(key: string): Promise<Project> {
  return updateProject(key, { isArchived: true });
}
