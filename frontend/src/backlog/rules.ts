// Checks and helpers for the backlog page (AGL-16.2), kept out of the component
// so they are unit tested.

import type { BacklogItem, RankTarget } from '../api/backlog.ts';
import type { Project } from '../api/projects.ts';
import type { Role } from '../auth/roles.ts';

// Rows asked for per "Load more" (SRS §5.3: size 1–100).
export const BACKLOG_PAGE_SIZE = 25;

// Whether the reorder controls are shown. Same rule as the server (FR-ISS-03,
// SRS §1.3): an admin, or a project manager who manages this project; never on
// an archived project (BR-15). The server checks again (403, 409).
export function canRank(
  project: Pick<Project, 'managerId' | 'isArchived'>,
  userId: string | null,
  role: Role | null,
): boolean {
  if (project.isArchived) {
    return false;
  }
  if (role === 'ADMIN') {
    return true;
  }
  return (
    role === 'PROJECT_MANAGER' &&
    userId !== null &&
    project.managerId === userId
  );
}

// The request for moving the row at index "from" to index "to".
// Moving up: put it right before the row now at "to".
// Moving down: put it right after the row now at "to".
// null when nothing moves or an index is outside the list.
export function rankRequest(
  items: Pick<BacklogItem, 'key'>[],
  from: number,
  to: number,
): { issueKey: string; target: RankTarget } | null {
  if (from === to || !items[from] || !items[to]) {
    return null;
  }
  const issueKey = items[from].key;
  const other = items[to].key;
  return {
    issueKey,
    target: to < from ? { beforeKey: other } : { afterKey: other },
  };
}

// The list after moving one row; the other rows keep their order.
export function moveItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length) {
    return items;
  }
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(Math.min(to, next.length), 0, moved);
  return next;
}

// Adds a later page to the rows already shown. A row that is already there is
// not added twice (the backlog can change between two requests).
export function appendPage(
  shown: BacklogItem[],
  next: BacklogItem[],
): BacklogItem[] {
  const seen = new Set(shown.map((i) => i.key));
  return [...shown, ...next.filter((i) => !seen.has(i.key))];
}

// The text under the table.
export function backlogCountLabel(shown: number, total: number): string {
  if (total === 0) {
    return 'The backlog is empty';
  }
  if (shown >= total) {
    return `${total} ${total === 1 ? 'issue' : 'issues'}`;
  }
  return `Showing ${shown} of ${total} issues`;
}

// Read out after a move, for screen reader users (WCAG 2.1 AA, SRS §5.4).
export function movedMessage(
  key: string,
  index: number,
  total: number,
): string {
  return `${key} moved to position ${index + 1} of ${total}.`;
}
