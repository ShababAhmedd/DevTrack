import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/jwt-auth.guard.js';
import { DatabaseService } from '../database/database.service.js';
import {
  recordActivity,
  recordSprintMoves,
  type IssueStatus,
  type TxQuery,
} from '../issues/activity.js';
import {
  IN_BACKLOG,
  ITEM_FROM,
  ITEM_SELECT,
  moveToTop,
  numberIn,
  toItem,
  type BacklogItem,
  type BacklogRow,
} from '../issues/backlog.service.js';
import { issueNotFound } from '../issues/issues.service.js';
import { lockProject, type ProjectAccess } from '../projects/project-access.js';
import { VISIBLE_TO_CALLER } from '../projects/projects.service.js';
import type { NewSprint, SprintDates } from './sprint-input.js';

export type SprintStatus = 'PLANNED' | 'ACTIVE' | 'CLOSED';

export interface SprintView {
  id: string;
  name: string;
  goal: string;
  status: SprintStatus;
  startDate: string | null;
  endDate: string | null;
  // The issues in the sprint now. After closing: the Done issues that stayed.
  issueCount: number;
  // How many of them have no points (FR-SPR-02 "1 issue not estimated").
  unestimatedCount: number;
  // The sum of the issues' points, frozen at close with the unfinished ones.
  plannedPoints: number;
  committedPoints: number | null; // frozen at start (BR-09)
  completedPoints: number | null; // frozen at close
  startedAt: Date | null;
  closedAt: Date | null;
}

export interface SprintIssue extends BacklogItem {
  addedAfterStart: boolean; // FR-SPR-06
}

export interface SprintDetail extends SprintView {
  projectKey: string;
  issues: SprintIssue[];
}

export interface SprintPage {
  items: SprintView[];
  total: number;
  page: number;
  size: number;
}

// A sprint the caller may see, with its project.
export interface SprintRef {
  id: string;
  project: ProjectAccess;
}

interface SprintRow {
  id: string;
  name: string;
  goal: string;
  status: SprintStatus;
  start_date: string | null;
  end_date: string | null;
  committed_points: number | null;
  planned_points: number | null; // empty until the sprint closes
  completed_points: number | null;
  started_at: Date | null;
  closed_at: Date | null;
  issue_count: number;
  unestimated_count: number;
  points: number;
}

// removed_at is set when an issue leaves a started sprint: taken out by the
// manager, or returned to the backlog at close (then it equals closed_at).
const SPRINT_SELECT = `SELECT s.id, s.name, s.goal, s.status,
    to_char(s.start_date, 'YYYY-MM-DD') AS start_date,
    to_char(s.end_date, 'YYYY-MM-DD') AS end_date,
    s.committed_points, s.planned_points, s.completed_points,
    s.started_at, s.closed_at,
    t.issue_count, t.unestimated_count, t.points
  FROM sprints s
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS issue_count,
           (count(*) FILTER (WHERE i.story_points IS NULL))::int AS unestimated_count,
           COALESCE(sum(i.story_points), 0)::int AS points
      FROM sprint_issues si JOIN issues i ON i.id = si.issue_id
     WHERE si.sprint_id = s.id AND si.removed_at IS NULL) t`;

@Injectable()
export class SprintsService {
  constructor(private readonly db: DatabaseService) {}

  // GET /projects/{key}/sprints (FR-SPR-05): the active sprint, then the planned
  // ones in the order they were made, then closed ones with the latest first.
  async list(
    project: ProjectAccess,
    page: number,
    size: number,
  ): Promise<SprintPage> {
    const [rows, counted] = await Promise.all([
      this.db.query<SprintRow>(
        `${SPRINT_SELECT}
          WHERE s.project_id = $1
          ORDER BY array_position(ARRAY['ACTIVE','PLANNED','CLOSED'], s.status::text),
                   s.closed_at DESC, s.id
          LIMIT $2 OFFSET $3`,
        [project.id, size, (page - 1) * size],
      ),
      this.db.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM sprints WHERE project_id = $1',
        [project.id],
      ),
    ]);
    return { items: rows.map(toView), total: counted[0].n, page, size };
  }

  // BR-03: finds a sprint by id for the caller. A bad id, an unknown sprint and
  // a sprint of a project the caller is not in all give the same 404.
  async findAccessible(sprintId: string, actor: AuthUser): Promise<SprintRef> {
    if (!/^[1-9]\d{0,17}$/.test(sprintId)) {
      throw sprintNotFound();
    }
    const rows = await this.db.query<{
      id: string;
      project_id: string;
      key: string;
      manager_id: string;
      is_archived: boolean;
    }>(
      `SELECT s.id, p.id AS project_id, p.key, p.manager_id, p.is_archived
         FROM sprints s JOIN projects p ON p.id = s.project_id
        WHERE s.id = $3 AND ${VISIBLE_TO_CALLER}`,
      [actor.id, actor.role === 'ADMIN', sprintId],
    );
    if (rows.length === 0) {
      throw sprintNotFound();
    }
    const row = rows[0];
    return {
      id: row.id,
      project: {
        id: row.project_id,
        key: row.key,
        managerId: row.manager_id,
        isArchived: row.is_archived,
      },
    };
  }

  // GET /sprints/{id}: the sprint with its issues, in backlog order.
  async detail({ id, project }: SprintRef): Promise<SprintDetail> {
    const [sprints, issues] = await Promise.all([
      this.db.query<SprintRow>(`${SPRINT_SELECT} WHERE s.id = $1`, [id]),
      this.db.query<BacklogRow & { added_after_start: boolean }>(
        `${ITEM_SELECT}, si.added_after_start ${ITEM_FROM}
           JOIN sprint_issues si ON si.issue_id = i.id
          WHERE si.sprint_id = $1 AND si.removed_at IS NULL
          ORDER BY i.backlog_rank, i.number`,
        [id],
      ),
    ]);
    if (sprints.length === 0) {
      throw sprintNotFound();
    }
    return {
      ...toView(sprints[0]),
      projectKey: project.key,
      issues: issues.map((r) => ({
        ...toItem(project.key, r),
        addedAfterStart: r.added_after_start,
      })),
    };
  }

  // POST /projects/{key}/sprints (FR-SPR-01): a PLANNED sprint. AGL-17: it has
  // no dates yet; they are given at start.
  async create(
    project: ProjectAccess,
    input: NewSprint,
    actor: AuthUser,
  ): Promise<SprintDetail> {
    const id = await this.db.transaction(async (query) => {
      await lockProject(query, project);
      const rows = await query<{ id: string }>(
        `INSERT INTO sprints (project_id, name, goal) VALUES ($1, $2, $3)
         RETURNING id`,
        [project.id, input.name, input.goal],
      );
      await recordSprint(query, project, rows[0].id, actor, 'CREATED');
      return rows[0].id;
    });
    return this.detail({ id, project });
  }

  // POST /sprints/{id}/issues (FR-SPR-02, FR-SPR-06): moves backlog issues into
  // the sprint, all of them or none. In an active sprint they are marked as added
  // after start and the committed points stay as they are (BR-09).
  async addIssues(
    { id, project }: SprintRef,
    issueKeys: string[],
    actor: AuthUser,
  ): Promise<SprintDetail> {
    const numbers = issueKeys.map((key) => numberIn(project, key));
    await this.db.transaction(async (query) => {
      await lockProject(query, project);
      const sprint = await openSprint(query, id);
      const found = await query<{
        id: string;
        number: number;
        in_backlog: boolean;
      }>(
        `SELECT i.id, i.number, (${IN_BACKLOG}) AS in_backlog
           FROM issues i
          WHERE i.project_id = $1 AND i.number = ANY($2::int[])
          ORDER BY i.id FOR UPDATE OF i`,
        [project.id, numbers],
      );
      if (found.length < numbers.length) {
        throw issueNotFound();
      }
      const taken = found.filter((i) => !i.in_backlog);
      if (taken.length > 0) {
        throw new UnprocessableEntityException({
          statusCode: 422,
          code: 'VALIDATION_FAILED',
          field: 'issueKeys',
          fields: ['issueKeys'],
          message: taken.map(
            (i) =>
              `${project.key}-${i.number} is not in the backlog: it is Done or in a sprint`,
          ),
        });
      }
      const issueIds = found.map((i) => i.id);
      // An issue put back into the active sprint it was taken out of keeps its
      // first added_after_start, so committed work is not counted as added.
      await query(
        `INSERT INTO sprint_issues (sprint_id, issue_id, added_after_start)
         SELECT $1, unnest($2::bigint[]), $3
         ON CONFLICT (sprint_id, issue_id)
         DO UPDATE SET removed_at = NULL`,
        [id, issueIds, sprint.status === 'ACTIVE'],
      );
      await issuesMoved(query, project, actor, issueIds, null, sprint.name);
    });
    return this.detail({ id, project });
  }

  // DELETE /sprints/{id}/issues/{key} (FR-SPR-02, FR-SPR-06): the issue goes back
  // to its place in the backlog. A started sprint keeps the row with removed_at,
  // so reports can show the change; a planned one has no history to keep.
  async removeIssue(
    { id, project }: SprintRef,
    issueKey: string,
    actor: AuthUser,
  ): Promise<SprintDetail> {
    const number = numberIn(project, issueKey);
    await this.db.transaction(async (query) => {
      await lockProject(query, project);
      const sprint = await openSprint(query, id);
      const issue = (await lockSprintIssues(query, id)).find(
        (i) => i.number === number,
      );
      if (!issue) {
        throw issueNotFound();
      }
      const active = sprint.status === 'ACTIVE';
      // FR-SPR-04: finished work stays. The backlog holds no Done issues, so it
      // would be in neither place and its points would be lost.
      if (active && issue.status === 'DONE') {
        throw new UnprocessableEntityException({
          statusCode: 422,
          code: 'VALIDATION_FAILED',
          field: 'key',
          fields: ['key'],
          message: [
            `${project.key}-${number} is Done, so it stays in the active sprint`,
          ],
        });
      }
      await query(
        active
          ? 'UPDATE sprint_issues SET removed_at = now() WHERE sprint_id = $1 AND issue_id = $2'
          : 'DELETE FROM sprint_issues WHERE sprint_id = $1 AND issue_id = $2',
        [id, issue.id],
      );
      await issuesMoved(query, project, actor, [issue.id], sprint.name, null);
    });
    return this.detail({ id, project });
  }

  // POST /sprints/{id}/start (FR-SPR-03). The project lock makes two starts in
  // one project run one after the other, so the second sees the first (BR-01);
  // the one_active_sprint index stands behind it.
  async start(
    { id, project }: SprintRef,
    dates: SprintDates,
    actor: AuthUser,
  ): Promise<SprintDetail> {
    await this.db.transaction(async (query) => {
      await lockProject(query, project);
      // Locked before the points are read, so a points change that is being saved
      // is either in the committed points or comes after the start (BR-09).
      await lockSprintIssues(query, id);
      const sprint = await openSprint(query, id);
      const active = await query<{ name: string }>(
        `SELECT name FROM sprints WHERE project_id = $1 AND status = 'ACTIVE'`,
        [project.id],
      );
      if (active.length > 0) {
        throw new ConflictException({
          statusCode: 409,
          code: 'ACTIVE_SPRINT_EXISTS',
          message: `${active[0].name} is already active. Complete it first.`,
        });
      }
      if (sprint.issue_count === 0) {
        throw new UnprocessableEntityException({
          statusCode: 422,
          code: 'SPRINT_EMPTY',
          message: 'Add at least one issue before starting the sprint.',
        });
      }
      await query(
        `UPDATE sprints
            SET status = 'ACTIVE', start_date = $2, end_date = $3,
                committed_points = $4, started_at = now()
          WHERE id = $1`,
        [id, dates.startDate, dates.endDate, sprint.points],
      );
      await recordSprint(query, project, id, actor, 'SPRINT_STARTED');
    });
    return this.detail({ id, project });
  }

  // POST /sprints/{id}/close (FR-SPR-04, BR-10): the planned points are kept as
  // history (AGL-17). Done issues stay and give the completed points; the others
  // go to the top of the backlog in the order they had, keeping their status.
  async close(
    { id, project }: SprintRef,
    actor: AuthUser,
  ): Promise<SprintDetail> {
    await this.db.transaction(async (query) => {
      await lockProject(query, project);
      const sprint = await openSprint(query, id);
      if (sprint.status !== 'ACTIVE') {
        throw new UnprocessableEntityException({
          statusCode: 422,
          code: 'INVALID_TRANSITION',
          message: 'Only an active sprint can be completed.',
        });
      }
      const issues = await lockSprintIssues(query, id);
      const planned = sumPoints(issues);
      const completed = sumPoints(issues.filter((i) => i.status === 'DONE'));
      const unfinished = issues
        .filter((i) => i.status !== 'DONE')
        .map((i) => i.id);

      await query(
        `UPDATE sprints
            SET status = 'CLOSED', planned_points = $2, completed_points = $3,
                closed_at = now()
          WHERE id = $1`,
        [id, planned, completed],
      );
      // now() is the same for the whole transaction: removed_at = closed_at.
      await query(
        `UPDATE sprint_issues
            SET is_open = FALSE,
                removed_at = CASE WHEN issue_id = ANY($2::bigint[]) THEN now()
                                  ELSE removed_at END
          WHERE sprint_id = $1`,
        [id, unfinished],
      );
      if (unfinished.length > 0) {
        await moveToTop(query, project.id, unfinished);
        await issuesMoved(query, project, actor, unfinished, sprint.name, null);
      }
      await recordSprint(query, project, id, actor, 'SPRINT_CLOSED');
    });
    return this.detail({ id, project });
  }
}

// AGL-17: only the manager of this project plans, starts and completes sprints.
// This is stricter than SRS 1.3, which also lets in every admin. An admin who
// created the project is its manager. Someone made a team member is refused even
// while they are recorded as the manager.
export function assertMayManageSprints(
  project: ProjectAccess,
  actor: AuthUser,
): void {
  if (project.managerId !== actor.id || actor.role === 'TEAM_MEMBER') {
    throw new ForbiddenException({
      statusCode: 403,
      code: 'FORBIDDEN_ROLE',
      message: 'Only the project manager manages sprints.',
    });
  }
}

// The sprint as it is under the project lock. A closed sprint is read-only (BR-15).
async function openSprint(query: TxQuery, id: string): Promise<SprintRow> {
  const rows = await query<SprintRow>(`${SPRINT_SELECT} WHERE s.id = $1`, [id]);
  if (rows.length === 0) {
    throw sprintNotFound();
  }
  if (rows[0].status === 'CLOSED') {
    throw new ConflictException({
      statusCode: 409,
      code: 'SPRINT_CLOSED',
      message: 'This sprint is completed and read-only.',
    });
  }
  return rows[0];
}

// The issues in the sprint, locked so that no status or points change slips in
// while the sprint changes.
function lockSprintIssues(
  query: TxQuery,
  sprintId: string,
): Promise<
  {
    id: string;
    number: number;
    status: IssueStatus;
    story_points: number | null;
  }[]
> {
  return query(
    `SELECT i.id, i.number, i.status, i.story_points
       FROM issues i JOIN sprint_issues si ON si.issue_id = i.id
      WHERE si.sprint_id = $1 AND si.removed_at IS NULL
      ORDER BY i.id FOR UPDATE OF i`,
    [sprintId],
  );
}

function sumPoints(issues: { story_points: number | null }[]): number {
  return issues.reduce((sum, i) => sum + (i.story_points ?? 0), 0);
}

// FR-ACT-01, BR-04: the sprint is a tracked issue field, so a move raises the
// issue's version and writes a history row.
async function issuesMoved(
  query: TxQuery,
  project: ProjectAccess,
  actor: AuthUser,
  issueIds: string[],
  from: string | null,
  to: string | null,
): Promise<void> {
  await query(
    `UPDATE issues SET version = version + 1, updated_at = now()
      WHERE id = ANY($1::bigint[])`,
    [issueIds],
  );
  await recordSprintMoves(query, {
    projectId: project.id,
    actorId: actor.id,
    issueIds,
    from,
    to,
  });
}

function recordSprint(
  query: TxQuery,
  project: ProjectAccess,
  sprintId: string,
  actor: AuthUser,
  action: 'CREATED' | 'SPRINT_STARTED' | 'SPRINT_CLOSED',
): Promise<void> {
  return recordActivity(query, {
    projectId: project.id,
    entityType: 'SPRINT',
    entityId: sprintId,
    actorId: actor.id,
    action,
  });
}

function sprintNotFound(): NotFoundException {
  return new NotFoundException({
    statusCode: 404,
    code: 'NOT_FOUND',
    message: 'Sprint not found.',
  });
}

function toView(row: SprintRow): SprintView {
  return {
    id: row.id,
    name: row.name,
    goal: row.goal,
    status: row.status,
    startDate: row.start_date,
    endDate: row.end_date,
    issueCount: row.issue_count,
    unestimatedCount: row.unestimated_count,
    plannedPoints:
      row.status === 'CLOSED'
        ? (row.planned_points ?? row.committed_points ?? 0)
        : row.points,
    committedPoints: row.committed_points,
    completedPoints: row.completed_points,
    startedAt: row.started_at,
    closedAt: row.closed_at,
  };
}
