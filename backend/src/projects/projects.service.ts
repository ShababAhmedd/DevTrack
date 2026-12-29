import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { QueryResultRow } from 'pg';
import type { AuthUser } from '../auth/jwt-auth.guard.js';
import { DatabaseService } from '../database/database.service.js';
import type { AddMembersDto } from './dto/add-members.dto.js';
import type { CreateProjectDto } from './dto/create-project.dto.js';
import type { UpdateProjectDto } from './dto/update-project.dto.js';
import type { ListCandidatesDto } from './dto/list-candidates.dto.js';
import type { ListProjectsDto } from './dto/list-projects.dto.js';
import {
  assertManagerOrAdmin,
  assertProjectActive,
  projectNotFound,
  type ProjectAccess,
} from './project-access.js';

interface ProjectRow {
  id: string;
  key: string;
  name: string;
  description: string;
  objectives: string;
  start_date: string;
  end_date: string;
  manager_id: string;
  is_archived: boolean;
  created_at: Date;
}

export interface Project {
  id: string;
  key: string;
  name: string;
  description: string;
  objectives: string;
  startDate: string;
  endDate: string;
  managerId: string;
  isArchived: boolean;
  createdAt: Date;
}

// start_date and end_date are returned as YYYY-MM-DD text.
const PROJECT_COLUMNS = `p.id, p.key, p.name, p.description, p.objectives,
  to_char(p.start_date, 'YYYY-MM-DD') AS start_date,
  to_char(p.end_date, 'YYYY-MM-DD') AS end_date,
  p.manager_id, p.is_archived, p.created_at`;

// BR-03: the one place that decides who sees a project. Admin sees all; everyone
// else only projects they are a member of. $1 must be the caller's user id.
// Every read of project data goes through this, so no query skips the check.
export const VISIBLE_TO_CALLER = `(
  $2::boolean
  OR EXISTS (SELECT 1 FROM project_members m
              WHERE m.project_id = p.id AND m.user_id = $1)
)`;

@Injectable()
export class ProjectsService {
  constructor(private readonly db: DatabaseService) {}

  async create(dto: CreateProjectDto, actor: AuthUser): Promise<Project> {
    // FR-PRJ-01: "ecom" is saved as "ECOM". Anything else is 422 naming key.
    const key = normaliseKey(dto.key);

    // Fast answer for the usual case. The unique index on upper(key) still decides
    // when two requests arrive at the same moment (below).
    const taken = await this.db.query(
      `SELECT 1 FROM projects WHERE upper(key) = $1`,
      [key],
    );
    if (taken.length > 0) {
      throw keyTaken();
    }

    try {
      // One transaction: the project and its first member are saved together or not
      // at all. The creator is the manager and a member (BR-03: they can see it).
      // next_issue_number is left to its default of 1, so the first issue is KEY-1.
      return await this.db.transaction(async (query) => {
        const rows = await query<{ id: string }>(
          `INSERT INTO projects
             (key, name, description, objectives, start_date, end_date, manager_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id`,
          [
            key,
            dto.name.trim(),
            dto.description ?? '',
            dto.objectives ?? '',
            dto.startDate,
            dto.endDate,
            actor.id,
          ],
        );
        await query(
          `INSERT INTO project_members (project_id, user_id) VALUES ($1, $2)`,
          [rows[0].id, actor.id],
        );
        const created = await query<ProjectRow>(
          `SELECT ${PROJECT_COLUMNS} FROM projects p WHERE p.id = $1`,
          [rows[0].id],
        );
        return toProject(created[0]);
      });
    } catch (e) {
      // Two requests with the same key at the same moment: the second one loses.
      if ((e as { code?: string }).code === UNIQUE_VIOLATION) {
        throw keyTaken();
      }
      throw e;
    }
  }

  async list(query: ListProjectsDto, actor: AuthUser) {
    const { page, size } = query;
    const isAdmin = actor.role === 'ADMIN';

    const [rows, count] = await Promise.all([
      this.db.query<ProjectRow>(
        `SELECT ${PROJECT_COLUMNS} FROM projects p
          WHERE ${VISIBLE_TO_CALLER}
          ORDER BY p.created_at DESC, p.id DESC
          LIMIT $3 OFFSET $4`,
        [actor.id, isAdmin, size, (page - 1) * size],
      ),
      this.db.query<{ total: number }>(
        `SELECT count(*)::int AS total FROM projects p WHERE ${VISIBLE_TO_CALLER}`,
        [actor.id, isAdmin],
      ),
    ]);

    return { items: rows.map(toProject), total: count[0].total, page, size };
  }

  async detail(key: string, actor: AuthUser): Promise<Project> {
    // The unique index is on upper(key), so the key is matched without case.
    // A missing project and a project the caller is not a member of give the same
    // 404, so the response never tells whether the project exists (FR-PRJ-04).
    const rows = await this.db.query<ProjectRow>(
      `SELECT ${PROJECT_COLUMNS} FROM projects p
        WHERE upper(p.key) = upper($3) AND ${VISIBLE_TO_CALLER}`,
      [actor.id, actor.role === 'ADMIN', key],
    );
    if (rows.length === 0) {
      throw projectNotFound();
    }
    return toProject(rows[0]);
  }

  // FR-PRJ-02: edit details and archive. Only the project's manager or an admin.
  // Order of answers: 404 (missing or not a member), 403 (member, not manager),
  // 422 FIELD_IMMUTABLE (key), 409 PROJECT_ARCHIVED, 400 (merged dates).
  async update(
    key: string,
    dto: UpdateProjectDto,
    actor: AuthUser,
  ): Promise<Project> {
    const isAdmin = actor.role === 'ADMIN';
    return this.db.transaction(async (query) => {
      // FOR UPDATE: two edits of one project run one after the other, so the
      // merged dates are always checked against the latest saved values.
      const rows = await query<ProjectRow>(
        `SELECT ${PROJECT_COLUMNS} FROM projects p
          WHERE upper(p.key) = upper($3) AND ${VISIBLE_TO_CALLER}
          FOR UPDATE OF p`,
        [actor.id, isAdmin, key],
      );
      if (rows.length === 0) {
        throw projectNotFound();
      }
      const current = rows[0];
      if (!isAdmin && current.manager_id !== actor.id) {
        throw new ForbiddenException({
          statusCode: 403,
          code: 'FORBIDDEN_ROLE',
          message: 'Only the project manager or an admin can edit a project.',
        });
      }

      // BR-14: the key never changes, not even to the same value.
      if (dto.key !== undefined) {
        throw new UnprocessableEntityException({
          statusCode: 422,
          code: 'FIELD_IMMUTABLE',
          field: 'key',
          message: ['key cannot be changed'],
        });
      }

      // BR-15: an archived project is read-only.
      if (current.is_archived) {
        throw projectArchived();
      }

      // The rule is checked on the merged values, not only on the fields sent.
      const startDate = dto.startDate ?? current.start_date;
      const endDate = dto.endDate ?? current.end_date;
      if (endDate < startDate) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          field: 'endDate',
          message: ['endDate must not be before startDate'],
        });
      }

      const updated = await query<ProjectRow>(
        `UPDATE projects p
            SET name = $2, description = $3, objectives = $4,
                start_date = $5, end_date = $6, is_archived = $7
          WHERE p.id = $1
          RETURNING ${PROJECT_COLUMNS}`,
        [
          current.id,
          dto.name?.trim() ?? current.name,
          dto.description ?? current.description,
          dto.objectives ?? current.objectives,
          startDate,
          endDate,
          dto.isArchived === true,
        ],
      );
      return toProject(updated[0]);
    });
  }

  // BR-15: shared check for every write into a project (issues, sprints, edits).
  // Archived gives 409 PROJECT_ARCHIVED; an unknown key gives 404.
  async assertProjectActive(key: string): Promise<void> {
    const rows = await this.db.query<{ is_archived: boolean }>(
      `SELECT is_archived FROM projects WHERE upper(key) = upper($1)`,
      [key],
    );
    if (rows.length === 0) {
      throw projectNotFound();
    }
    if (rows[0].is_archived) {
      throw projectArchived();
    }
  }

  // FR-PRJ-03: GET /projects/{key}/members, any member (guard already checked).
  async listMembers(project: ProjectAccess) {
    const rows = await this.db.query<{
      id: string;
      full_name: string;
      email: string;
      role: string;
      added_at: Date;
    }>(
      `SELECT u.id, u.full_name, u.email, u.role, m.added_at
         FROM project_members m JOIN users u ON u.id = m.user_id
        WHERE m.project_id = $1
        ORDER BY m.added_at, u.id`,
      [project.id],
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.full_name,
      email: r.email,
      role: r.role,
      addedAt: r.added_at,
    }));
  }

  // AGL-12: users a manager can still add. Active users who are not members yet,
  // matched on part of the name or email (case-insensitive), at most 20, by name.
  // Manager or admin only, like adding itself. Never returns password data.
  async listCandidates(
    project: ProjectAccess,
    query: ListCandidatesDto,
    actor: AuthUser,
  ) {
    assertManagerOrAdmin(project, actor);
    const q = query.q?.trim() ?? '';
    // Escape LIKE wildcards so "%" and "_" are searched as text.
    const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const rows = await this.db.query<{
      id: string;
      full_name: string;
      email: string;
      role: string;
    }>(
      `SELECT u.id, u.full_name, u.email, u.role FROM users u
        WHERE u.is_active
          AND NOT EXISTS (SELECT 1 FROM project_members m
                           WHERE m.project_id = $1 AND m.user_id = u.id)
          AND (u.full_name ILIKE $2 OR u.email ILIKE $2)
        ORDER BY lower(u.full_name), u.id
        LIMIT 20`,
      [project.id, pattern],
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.full_name,
      email: r.email,
      role: r.role,
    }));
  }

  // FR-PRJ-03: adding an existing member is not an error and makes no second row,
  // even if that member has since been deactivated (re-adding changes nothing).
  // Unknown users, and inactive users who are not yet members: 400 VALIDATION_FAILED
  // naming userIds (the same status as a badly formed id), nobody added.
  async addMembers(
    project: ProjectAccess,
    dto: AddMembersDto,
    actor: AuthUser,
  ) {
    assertManagerOrAdmin(project, actor);
    assertProjectActive(project);
    const ids = [...new Set(dto.userIds)];

    await this.db.transaction(async (query) => {
      await lockActiveProject(query, project);
      const found = await query<{ id: string }>(
        `SELECT u.id FROM users u
          WHERE u.id = ANY($1::bigint[])
            AND (u.is_active
                 OR EXISTS (SELECT 1 FROM project_members m
                             WHERE m.project_id = $2 AND m.user_id = u.id))`,
        [ids, project.id],
      );
      const ok = new Set(found.map((r) => r.id));
      const bad = ids.filter((id) => !ok.has(id));
      if (bad.length > 0) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          field: 'userIds',
          message: [`Unknown or inactive users: ${bad.join(', ')}`],
        });
      }
      // One MEMBER_ADDED activity per person really added (not for repeats).
      await query(
        `WITH added AS (
           INSERT INTO project_members (project_id, user_id)
           SELECT $1::bigint, unnest($2::bigint[])
           ON CONFLICT (project_id, user_id) DO NOTHING
           RETURNING user_id)
         INSERT INTO activities
           (project_id, entity_type, entity_id, actor_id, action, field, new_value)
         SELECT $1::bigint, 'PROJECT', $1::bigint, $3::bigint,
                'MEMBER_ADDED', 'member', u.full_name
           FROM added JOIN users u ON u.id = added.user_id`,
        [project.id, ids, actor.id],
      );
    });
    return this.listMembers(project);
  }

  // FR-PRJ-03, BR-06: in one transaction, remove the membership and unassign the
  // user's issues of this project. The manager cannot be removed.
  async removeMember(
    project: ProjectAccess,
    userId: string,
    actor: AuthUser,
  ): Promise<void> {
    assertManagerOrAdmin(project, actor);
    assertProjectActive(project);
    if (userId === project.managerId) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        code: 'MANAGER_NOT_REMOVABLE',
        message: 'The project manager cannot be removed.',
      });
    }
    // Not a numeric id cannot be a member either.
    if (!/^[1-9]\d{0,17}$/.test(userId)) {
      throw memberNotFound();
    }

    await this.db.transaction(async (query) => {
      await lockActiveProject(query, project);
      const removed = await query<{ full_name: string }>(
        `WITH gone AS (
           DELETE FROM project_members WHERE project_id = $1 AND user_id = $2
           RETURNING user_id)
         SELECT u.full_name FROM gone JOIN users u ON u.id = gone.user_id`,
        [project.id, userId],
      );
      if (removed.length === 0) {
        throw memberNotFound();
      }
      // A no-op while the project has no issues assigned to the user. The version
      // goes up so an editor holding the old version gets 409 (BR-04), and each
      // issue gets the same history row a normal unassign would (FR-ISS-04).
      const unassigned = await query<{ id: string }>(
        `UPDATE issues
            SET assignee_id = NULL, version = version + 1, updated_at = now()
          WHERE project_id = $1 AND assignee_id = $2
          RETURNING id`,
        [project.id, userId],
      );
      if (unassigned.length > 0) {
        await query(
          `INSERT INTO activities
             (project_id, entity_type, entity_id, actor_id, action, field, old_value, new_value)
           SELECT $1::bigint, 'ISSUE', unnest($2::bigint[]), $3::bigint,
                  'FIELD_CHANGED', 'assignee', $4, NULL`,
          [
            project.id,
            unassigned.map((r) => r.id),
            actor.id,
            removed[0].full_name,
          ],
        );
      }
      // The person's name is kept in the history (users rows are never deleted;
      // the name is also written here so the entry reads on its own).
      await query(
        `INSERT INTO activities
           (project_id, entity_type, entity_id, actor_id, action, field, old_value)
         VALUES ($1, 'PROJECT', $1, $3, 'MEMBER_REMOVED', 'member', $2)`,
        [project.id, removed[0].full_name, actor.id],
      );
    });
  }
}

function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    objectives: row.objectives,
    startDate: row.start_date,
    endDate: row.end_date,
    managerId: row.manager_id,
    isArchived: row.is_archived,
    createdAt: row.created_at,
  };
}

// PostgreSQL error code for a unique constraint.
const UNIQUE_VIOLATION = '23505';

// 2–10 letters A–Z, in any case; saved in uppercase. Only ASCII letters count.
// The letters are checked BEFORE uppercasing: toUpperCase() turns "ß" into "SS",
// so "straße" would otherwise pass as "STRASSE" (BR-14).
function normaliseKey(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!/^[A-Za-z]{2,10}$/.test(raw)) {
    throw new UnprocessableEntityException({
      statusCode: 422,
      code: 'VALIDATION_FAILED',
      field: 'key',
      message: ['key must be 2 to 10 letters A-Z'],
    });
  }
  return raw.toUpperCase();
}

// The guard read is_archived before this transaction began, so the project could
// have been archived since (BR-15). Lock the row (FOR SHARE: archiving needs a
// conflicting write lock, so it waits for us) and check again.
async function lockActiveProject(
  query: <R extends QueryResultRow = any>(
    text: string,
    params?: unknown[],
  ) => Promise<R[]>,
  project: ProjectAccess,
): Promise<void> {
  const rows = await query<{ is_archived: boolean }>(
    `SELECT is_archived FROM projects WHERE id = $1 FOR SHARE`,
    [project.id],
  );
  if (rows.length === 0) {
    throw projectNotFound();
  }
  assertProjectActive({ ...project, isArchived: rows[0].is_archived });
}

function projectArchived(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    code: 'PROJECT_ARCHIVED',
    message: 'This project is archived and read-only.',
  });
}

function memberNotFound(): NotFoundException {
  return new NotFoundException({
    statusCode: 404,
    code: 'NOT_FOUND',
    message: 'Member not found.',
  });
}

function keyTaken(): ConflictException {
  return new ConflictException({
    statusCode: 409,
    code: 'PROJECT_KEY_TAKEN',
    message: 'A project with this key already exists.',
  });
}
