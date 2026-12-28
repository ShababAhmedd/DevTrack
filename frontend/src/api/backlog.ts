// Product backlog (FR-ISS-03, SRS §5.3, AGL-16.2).
// Backend (AGL-16.1): GET /projects/{key}/backlog and POST /projects/{key}/backlog/rank.
// The server decides who may read or rank (BR-03, SRS §1.3); this file only
// calls it and turns its answers into messages the page can show.

import { apiFetch } from './client.ts';
import type { IssueStatus, IssueType, PersonRef, Priority } from './issues.ts';

// One row of the backlog. Same fields as the server sends.
export interface BacklogItem {
  id: string;
  // e.g. ECOM-101
  key: string;
  type: IssueType;
  title: string;
  status: IssueStatus;
  priority: Priority;
  storyPoints: number | null;
  assignee: PersonRef | null;
  version: number;
}

export interface BacklogPage {
  items: BacklogItem[];
  total: number;
  page: number;
  size: number;
}

// Where the moved issue goes: right before or right after another issue.
export type RankTarget = { beforeKey: string } | { afterKey: string };

// not-found: 404 (unknown project or issue, or the user is not a member)
// forbidden: 403 (only the project manager or an admin ranks)
// archived: 409 PROJECT_ARCHIVED (read-only project, BR-15)
// invalid: 400 or 422 (e.g. the issue left the backlog meanwhile)
// server: anything else, or the backend cannot be reached
export type BacklogErrorKind =
  'not-found' | 'forbidden' | 'archived' | 'invalid' | 'server';

const MESSAGES: Record<BacklogErrorKind, string> = {
  'not-found': 'This project or issue was not found.',
  forbidden: 'Only the project manager or an admin can reorder the backlog.',
  archived: 'This project is archived and read-only.',
  invalid: 'The backlog has changed. It was reloaded; try again.',
  server: 'Something went wrong. Please try again.',
};

export class BacklogError extends Error {
  readonly kind: BacklogErrorKind;

  constructor(kind: BacklogErrorKind) {
    super(MESSAGES[kind]);
    this.kind = kind;
  }
}

// Sends the request and returns the response when it is a success. Every other
// outcome becomes a BacklogError.
async function call(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await apiFetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...init.headers },
    });
  } catch {
    throw new BacklogError('server'); // network down
  }
  if (res.ok) {
    return res;
  }
  const body = (await res.json().catch(() => ({}))) as { code?: string };
  if (res.status === 404) {
    throw new BacklogError('not-found');
  }
  if (res.status === 403) {
    throw new BacklogError('forbidden');
  }
  if (res.status === 409 && body.code === 'PROJECT_ARCHIVED') {
    throw new BacklogError('archived');
  }
  if (res.status === 400 || res.status === 422) {
    throw new BacklogError('invalid');
  }
  throw new BacklogError('server');
}

function backlogPath(projectKey: string): string {
  return `/projects/${encodeURIComponent(projectKey)}/backlog`;
}

// One page of the backlog, in rank order.
export async function listBacklog(
  projectKey: string,
  page: number,
  size: number,
): Promise<BacklogPage> {
  const query = new URLSearchParams({ page: String(page), size: String(size) });
  const res = await call(`${backlogPath(projectKey)}?${query.toString()}`);
  return (await res.json()) as BacklogPage;
}

// Moves one issue right before or right after another and returns it.
export async function rankIssue(
  projectKey: string,
  issueKey: string,
  target: RankTarget,
): Promise<BacklogItem> {
  const res = await call(`${backlogPath(projectKey)}/rank`, {
    method: 'POST',
    body: JSON.stringify({ issueKey, ...target }),
  });
  return (await res.json()) as BacklogItem;
}
