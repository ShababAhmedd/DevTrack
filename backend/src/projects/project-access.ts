import {
  CanActivate,
  ConflictException,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { QueryResultRow } from 'pg';
import type { AuthUser } from '../auth/jwt-auth.guard.js';
import { DatabaseService } from '../database/database.service.js';

// The project a route works on, loaded once by ProjectMemberGuard.
export interface ProjectAccess {
  id: string;
  key: string;
  managerId: string;
  isArchived: boolean;
}

export type ProjectRequest = Request & {
  user: AuthUser;
  project: ProjectAccess;
};

export function projectNotFound(): NotFoundException {
  return new NotFoundException({
    statusCode: 404,
    code: 'NOT_FOUND',
    message: 'Project not found.',
  });
}

// BR-03 / FR-PRJ-04: reusable membership guard. Put it on any route with a :key
// parameter. Admin passes; everyone else must be a member. A missing project and a
// project the caller is not a member of give the same 404, so nothing leaks.
// It runs after the global JWT and role guards, so req.user is already set.
@Injectable()
export class ProjectMemberGuard implements CanActivate {
  constructor(private readonly db: DatabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<ProjectRequest>();
    const key = (req.params as Record<string, string | undefined>).key;
    const rows = await this.db.query<{
      id: string;
      key: string;
      manager_id: string;
      is_archived: boolean;
    }>(
      `SELECT p.id, p.key, p.manager_id, p.is_archived FROM projects p
        WHERE upper(p.key) = upper($3)
          AND ($2::boolean OR EXISTS (SELECT 1 FROM project_members m
                                       WHERE m.project_id = p.id AND m.user_id = $1))`,
      [req.user.id, req.user.role === 'ADMIN', key ?? ''],
    );
    if (rows.length === 0) {
      throw projectNotFound();
    }
    req.project = {
      id: rows[0].id,
      key: rows[0].key,
      managerId: rows[0].manager_id,
      isArchived: rows[0].is_archived,
    };
    return true;
  }
}

// Only the project's manager or an admin (other members get 403).
export function assertManagerOrAdmin(
  project: ProjectAccess,
  actor: AuthUser,
): void {
  if (actor.role !== 'ADMIN' && project.managerId !== actor.id) {
    throw new ForbiddenException({
      statusCode: 403,
      code: 'FORBIDDEN_ROLE',
      message: 'Only the project manager or an admin may do this.',
    });
  }
}

// Like assertManagerOrAdmin, but the manager must also still have the project
// manager role (SRS 1.3): someone made a team member is refused even while they
// are recorded as this project's manager.
export function assertCurrentManagerOrAdmin(
  project: ProjectAccess,
  actor: AuthUser,
  message: string,
): void {
  const ownProject =
    actor.role === 'PROJECT_MANAGER' && project.managerId === actor.id;
  if (actor.role !== 'ADMIN' && !ownProject) {
    throw new ForbiddenException({
      statusCode: 403,
      code: 'FORBIDDEN_ROLE',
      message,
    });
  }
}

// An archived project is read-only (BR-15). Reused by issue and sprint modules.
export function assertProjectActive(project: ProjectAccess): void {
  if (project.isArchived) {
    throw new ConflictException({
      statusCode: 409,
      code: 'PROJECT_ARCHIVED',
      message: 'This project is archived and read-only.',
    });
  }
}

// Sprint changes, backlog moves and new issues in one project run one after the
// other. Archiving waits too, so the flag is read again under the lock (BR-15).
export async function lockProject(
  query: <R extends QueryResultRow = any>(
    text: string,
    params?: unknown[],
  ) => Promise<R[]>,
  project: ProjectAccess,
): Promise<void> {
  const rows = await query<{ is_archived: boolean }>(
    'SELECT is_archived FROM projects WHERE id = $1 FOR NO KEY UPDATE',
    [project.id],
  );
  if (rows.length === 0) {
    throw projectNotFound();
  }
  assertProjectActive({ ...project, isArchived: rows[0].is_archived });
}

// BR-06: an assignee must be a project member. The issue module calls this inside
// the transaction that sets assignee_id. FOR SHARE locks the membership row until
// that transaction ends, so removeMember (which deletes the row) waits for it and
// then unassigns the new assignment too. Without the lock a member could be removed
// between the check and the write and stay assigned.
export async function assertAssignableMember(
  query: <R extends QueryResultRow = any>(
    text: string,
    params?: unknown[],
  ) => Promise<R[]>,
  projectId: string,
  userId: string,
): Promise<void> {
  const rows = await query(
    `SELECT 1 FROM project_members
      WHERE project_id = $1 AND user_id = $2 FOR SHARE`,
    [projectId, userId],
  );
  if (rows.length === 0) {
    throw new UnprocessableEntityException({
      statusCode: 422,
      code: 'ASSIGNEE_NOT_MEMBER',
      message: 'The assignee must be a member of the project.',
    });
  }
}
