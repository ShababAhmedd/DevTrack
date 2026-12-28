import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthUser } from '../auth/jwt-auth.guard.js';
import { DatabaseService } from '../database/database.service.js';
import {
  assertProjectActive,
  projectNotFound,
  type ProjectAccess,
} from '../projects/project-access.js';
import type { IssueStatus, Priority, TxQuery } from './activity.js';
import { invalidMove, type BacklogMove } from './backlog-input.js';
import { issueNotFound, type IssueType } from './issues.service.js';

export interface BacklogItem {
  id: string;
  key: string;
  type: IssueType;
  title: string;
  status: IssueStatus;
  priority: Priority;
  storyPoints: number | null;
  assignee: { id: string; name: string } | null;
  version: number;
}

export interface BacklogPage {
  items: BacklogItem[];
  total: number;
  page: number;
  size: number;
}

interface BacklogRow {
  id: string;
  number: number;
  type: IssueType;
  title: string;
  status: IssueStatus;
  priority: Priority;
  story_points: number | null;
  version: number;
  assignee_id: string | null;
  assignee_name: string | null;
}

// An issue is in the backlog while it is not Done and in no planned or active
// sprint: sprint_issues.is_open is false once its sprint closes (BR-10, BR-11).
const IN_BACKLOG = `i.status <> 'DONE'
  AND NOT EXISTS (SELECT 1 FROM sprint_issues si
                   WHERE si.issue_id = i.id AND si.is_open AND si.removed_at IS NULL)`;

const ITEM_SELECT = `SELECT i.id, i.number, i.type, i.title, i.status, i.priority,
    i.story_points, i.version, a.id AS assignee_id, a.full_name AS assignee_name`;

const ITEM_FROM = `FROM issues i LEFT JOIN users a ON a.id = i.assignee_id`;

@Injectable()
export class BacklogService {
  constructor(private readonly db: DatabaseService) {}

  // GET /projects/{key}/backlog (FR-ISS-03). The guard has checked membership.
  // Rank order; equal ranks fall back to the issue number so pages are stable.
  async list(
    project: ProjectAccess,
    page: number,
    size: number,
  ): Promise<BacklogPage> {
    const rows = await this.db.query<BacklogRow & { total: string }>(
      `${ITEM_SELECT}, count(*) OVER () AS total ${ITEM_FROM}
        WHERE i.project_id = $1 AND ${IN_BACKLOG}
        ORDER BY i.backlog_rank, i.number
        LIMIT $2 OFFSET $3`,
      [project.id, size, (page - 1) * size],
    );
    let total = rows.length > 0 ? Number(rows[0].total) : 0;
    if (rows.length === 0 && page > 1) {
      // Past the last page: still report the real total.
      const counted = await this.db.query<{ n: string }>(
        `SELECT count(*) AS n FROM issues i
          WHERE i.project_id = $1 AND ${IN_BACKLOG}`,
        [project.id],
      );
      total = Number(counted[0].n);
    }
    return {
      items: rows.map((r) => toItem(project.key, r)),
      total,
      page,
      size,
    };
  }

  // POST /projects/{key}/backlog/rank (FR-ISS-03): puts one backlog issue right
  // before or after another. Ranking is not a tracked field (FR-ACT-01) and does
  // not raise the issue's version, so it never makes someone's edit stale.
  async move(project: ProjectAccess, move: BacklogMove): Promise<BacklogItem> {
    assertProjectActive(project);
    const issueNumber = numberIn(project, move.issueKey);
    const targetNumber = numberIn(project, move.targetKey);

    return this.db.transaction(async (query) => {
      // Moves and creates in one project run one after the other, and archiving
      // waits, so read the flag again under the lock (BR-15).
      const locked = await query<{ is_archived: boolean }>(
        'SELECT is_archived FROM projects WHERE id = $1 FOR NO KEY UPDATE',
        [project.id],
      );
      if (locked.length === 0) {
        throw projectNotFound();
      }
      assertProjectActive({ ...project, isArchived: locked[0].is_archived });

      const found = await query<BacklogRow & { in_backlog: boolean }>(
        `${ITEM_SELECT}, (${IN_BACKLOG}) AS in_backlog ${ITEM_FROM}
          WHERE i.project_id = $1 AND i.number = ANY($2::int[])`,
        [project.id, [issueNumber, targetNumber]],
      );
      const issue = found.find((r) => r.number === issueNumber);
      const target = found.find((r) => r.number === targetNumber);
      if (!issue || !target) {
        throw issueNotFound();
      }
      if (!issue.in_backlog) {
        throw notInBacklog('issueKey', move.issueKey);
      }
      if (!target.in_backlog) {
        throw notInBacklog(move.position, move.targetKey);
      }

      const before = move.position === 'beforeKey';
      if (!(await placeBeside(query, project.id, issue, target, before))) {
        // No free value is left between the two ranks: space the project's
        // issues out again, in the same order, and place the issue.
        await renumber(query, project.id);
        if (!(await placeBeside(query, project.id, issue, target, before))) {
          throw new Error(`No backlog rank found for issue ${issue.id}.`);
        }
      }
      return toItem(project.key, issue);
    });
  }
}

// FR-ISS-03, SRS 1.3: an admin, or the project manager of this project.
// A team member is refused even if they are still recorded as its manager.
export function assertMayRank(project: ProjectAccess, actor: AuthUser): void {
  const ownProject =
    actor.role === 'PROJECT_MANAGER' && project.managerId === actor.id;
  if (actor.role !== 'ADMIN' && !ownProject) {
    throw new ForbiddenException({
      statusCode: 403,
      code: 'FORBIDDEN_ROLE',
      message: 'Only the project manager or an admin ranks the backlog.',
    });
  }
}

// Gives the issue a rank between the target and the target's neighbour. The
// neighbour is taken from all the project's issues, so the issue lands directly
// beside the target. Returns false when NUMERIC(20,10) has no value in between.
async function placeBeside(
  query: TxQuery,
  projectId: string,
  issue: BacklogRow,
  target: BacklogRow,
  before: boolean,
): Promise<boolean> {
  const [compare, order] = before ? ['<', 'DESC'] : ['>', 'ASC'];
  const rows = await query(
    `WITH target AS (
       SELECT backlog_rank AS rank, number FROM issues WHERE id = $3),
     neighbour AS (
       SELECT i.backlog_rank AS rank FROM issues i, target t
        WHERE i.project_id = $1 AND i.id <> $2
          AND (i.backlog_rank, i.number) ${compare} (t.rank, t.number)
        ORDER BY i.backlog_rank ${order}, i.number ${order}
        LIMIT 1),
     placed AS (
       SELECT t.rank AS target_rank, n.rank AS neighbour_rank,
              CASE WHEN n.rank IS NULL THEN t.rank + $4::int
                   ELSE round((t.rank + n.rank) / 2, 10) END AS rank
         FROM target t LEFT JOIN neighbour n ON true)
     UPDATE issues SET backlog_rank = p.rank FROM placed p
      WHERE issues.id = $2
        AND (p.neighbour_rank IS NULL
             OR (p.rank > LEAST(p.target_rank, p.neighbour_rank)
                 AND p.rank < GREATEST(p.target_rank, p.neighbour_rank)))
      RETURNING issues.id`,
    [projectId, issue.id, target.id, before ? -1 : 1],
  );
  return rows.length > 0;
}

async function renumber(query: TxQuery, projectId: string): Promise<void> {
  await query(
    `UPDATE issues SET backlog_rank = r.n
       FROM (SELECT id, row_number() OVER (ORDER BY backlog_rank, number) AS n
               FROM issues WHERE project_id = $1) r
      WHERE issues.id = r.id`,
    [projectId],
  );
}

// "ECOM-12" in project ECOM gives 12. A bad key or another project's key gets
// the same 404 as an issue that does not exist, so nothing leaks (NFR-SEC-04).
function numberIn(project: ProjectAccess, issueKey: string): number {
  const m = /^([A-Za-z]{2,10})-([1-9]\d{0,8})$/.exec(issueKey);
  if (!m || m[1].toUpperCase() !== project.key.toUpperCase()) {
    throw issueNotFound();
  }
  return Number(m[2]);
}

function notInBacklog(field: string, issueKey: string) {
  return invalidMove(
    field,
    `${issueKey} is not in the backlog: it is Done or in a sprint`,
  );
}

function toItem(projectKey: string, row: BacklogRow): BacklogItem {
  return {
    id: row.id,
    key: `${projectKey}-${row.number}`,
    type: row.type,
    title: row.title,
    status: row.status,
    priority: row.priority,
    storyPoints: row.story_points,
    assignee: row.assignee_id
      ? { id: row.assignee_id, name: row.assignee_name ?? '' }
      : null,
    version: row.version,
  };
}
