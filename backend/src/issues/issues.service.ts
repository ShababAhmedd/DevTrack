import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthUser } from '../auth/jwt-auth.guard.js';
import { DatabaseService } from '../database/database.service.js';
import {
  assertAssignableMember,
  assertProjectActive,
  type ProjectAccess,
} from '../projects/project-access.js';
import {
  recordActivity,
  type IssueStatus,
  type Priority,
  type TxQuery,
} from './activity.js';

export type IssueType = 'STORY' | 'TASK' | 'BUG';
export type Severity = 'MINOR' | 'MAJOR' | 'CRITICAL' | 'BLOCKER';

// bug_details (FR-BUG-01): only for a Bug.
export interface BugDetails {
  environment: string;
  stepsToReproduce: string;
  expectedResult: string;
  actualResult: string;
  severity: Severity;
}

export interface NewIssue {
  type: IssueType;
  title: string;
  description?: string;
  priority?: Priority;
  storyPoints?: number | null;
  assigneeId?: string | null;
  bug?: BugDetails | null;
}

// What the API returns for one issue (SRS 5.3 example response).
export interface IssueView {
  id: string;
  key: string;
  type: IssueType;
  title: string;
  description: string;
  status: IssueStatus;
  priority: Priority;
  storyPoints: number | null;
  assignee: { id: string; name: string } | null;
  reporter: { id: string; name: string };
  sprint: { id: string; name: string } | null;
  bug: BugDetails | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreatedIssue {
  id: string;
  key: string;
  number: number;
  type: IssueType;
  title: string;
  description: string;
  status: IssueStatus;
  priority: Priority;
  storyPoints: number | null;
  assigneeId: string | null;
  reporterId: string;
  version: number;
  createdAt: Date;
}

interface IssueRow {
  id: string;
  number: number;
  type: IssueType;
  title: string;
  description: string;
  status: IssueStatus;
  priority: Priority;
  story_points: number | null;
  assignee_id: string | null;
  reporter_id: string;
  version: number;
  created_at: Date;
}

@Injectable()
export class IssuesService {
  constructor(private readonly db: DatabaseService) {}

  // FR-ISS-01, BR-05: the issue gets the project's next number. Taking the
  // number, saving the issue and writing its CREATED activity happen in one
  // transaction. The UPDATE locks the project row, so creates in the same
  // project run one after the other and never get the same number. If any step
  // fails, the whole transaction rolls back and the number is not used up.
  async create(
    projectId: string,
    input: NewIssue,
    reporterId: string,
  ): Promise<CreatedIssue> {
    return this.db.transaction(async (query) => {
      const project = await takeNextNumber(query, projectId);
      // BR-06: checked in the same transaction, with the member row locked.
      if (input.assigneeId) {
        await assertAssignableMember(query, projectId, input.assigneeId);
      }
      const rows = await query<IssueRow>(
        `INSERT INTO issues
           (project_id, number, type, title, description, priority, story_points,
            reporter_id, assignee_id, backlog_rank)
         VALUES ($1, $2, $3, $4, $5, COALESCE($6::priority, 'MEDIUM'), $7, $8, $9,
                 COALESCE((SELECT max(backlog_rank) FROM issues WHERE project_id = $1), 0) + 1)
         RETURNING id, number, type, title, description, status, priority,
                   story_points, assignee_id, reporter_id, version, created_at`,
        [
          projectId,
          project.number,
          input.type,
          input.title,
          input.description ?? '',
          input.priority ?? null,
          input.storyPoints ?? null,
          reporterId,
          input.assigneeId ?? null,
        ],
      );
      const issue = rows[0];
      if (input.type === 'BUG' && input.bug) {
        await query(
          `INSERT INTO bug_details
             (issue_id, environment, steps_to_reproduce, expected_result,
              actual_result, severity)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            issue.id,
            input.bug.environment,
            input.bug.stepsToReproduce,
            input.bug.expectedResult,
            input.bug.actualResult,
            input.bug.severity,
          ],
        );
      }
      await recordActivity(query, {
        projectId,
        entityType: 'ISSUE',
        entityId: issue.id,
        actorId: reporterId,
        action: 'CREATED',
      });
      return toIssue(project.key, issue);
    });
  }

  // POST /projects/{key}/issues. The guard has already checked membership.
  // SRS 1.3: only a project manager or admin sets story points; a team member
  // may assign only themselves (default, Q4).
  async createInProject(
    project: ProjectAccess,
    input: NewIssue,
    actor: AuthUser,
  ): Promise<IssueView> {
    assertProjectActive(project);
    if (actor.role === 'TEAM_MEMBER') {
      if (input.storyPoints != null) {
        throw forbidden(
          'Only a project manager or an admin sets story points.',
        );
      }
      if (input.assigneeId && input.assigneeId !== actor.id) {
        throw forbidden(
          'A team member may assign an issue only to themselves.',
        );
      }
    }
    const created = await this.create(project.id, input, actor.id);
    return this.view(created.id);
  }

  // One issue with names, sprint and bug details (FR-ISS-07).
  async view(issueId: string): Promise<IssueView> {
    const rows = await this.db.query<ViewRow>(
      `SELECT i.id, p.key AS project_key, i.number, i.type, i.title, i.description,
              i.status, i.priority, i.story_points, i.version, i.created_at, i.updated_at,
              a.id AS assignee_id, a.full_name AS assignee_name,
              r.id AS reporter_id, r.full_name AS reporter_name,
              s.id AS sprint_id, s.name AS sprint_name,
              b.environment, b.steps_to_reproduce, b.expected_result,
              b.actual_result, b.severity
         FROM issues i
         JOIN projects p ON p.id = i.project_id
         JOIN users r ON r.id = i.reporter_id
         LEFT JOIN users a ON a.id = i.assignee_id
         LEFT JOIN bug_details b ON b.issue_id = i.id
         LEFT JOIN sprint_issues si
                ON si.issue_id = i.id AND si.is_open AND si.removed_at IS NULL
         LEFT JOIN sprints s ON s.id = si.sprint_id
        WHERE i.id = $1`,
      [issueId],
    );
    if (rows.length === 0) {
      throw new NotFoundException({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Issue not found.',
      });
    }
    return toView(rows[0]);
  }
}

interface ViewRow {
  id: string;
  project_key: string;
  number: number;
  type: IssueType;
  title: string;
  description: string;
  status: IssueStatus;
  priority: Priority;
  story_points: number | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  assignee_id: string | null;
  assignee_name: string | null;
  reporter_id: string;
  reporter_name: string;
  sprint_id: string | null;
  sprint_name: string | null;
  environment: string | null;
  steps_to_reproduce: string | null;
  expected_result: string | null;
  actual_result: string | null;
  severity: Severity | null;
}

function toView(row: ViewRow): IssueView {
  return {
    id: row.id,
    key: `${row.project_key}-${row.number}`,
    type: row.type,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    storyPoints: row.story_points,
    assignee: row.assignee_id
      ? { id: row.assignee_id, name: row.assignee_name ?? '' }
      : null,
    reporter: { id: row.reporter_id, name: row.reporter_name },
    sprint: row.sprint_id
      ? { id: row.sprint_id, name: row.sprint_name ?? '' }
      : null,
    bug: row.severity
      ? {
          environment: row.environment ?? '',
          stepsToReproduce: row.steps_to_reproduce ?? '',
          expectedResult: row.expected_result ?? '',
          actualResult: row.actual_result ?? '',
          severity: row.severity,
        }
      : null,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function forbidden(message: string): ForbiddenException {
  return new ForbiddenException({
    statusCode: 403,
    code: 'FORBIDDEN_ROLE',
    message,
  });
}

async function takeNextNumber(
  query: TxQuery,
  projectId: string,
): Promise<{ key: string; number: number }> {
  const rows = await query<{ key: string; number: number }>(
    `UPDATE projects SET next_issue_number = next_issue_number + 1
      WHERE id = $1 AND NOT is_archived
      RETURNING key, next_issue_number - 1 AS number`,
    [projectId],
  );
  if (rows.length === 0) {
    // Nothing was updated: the project is archived (read-only, BR-15) or missing.
    const found = await query<{ is_archived: boolean }>(
      'SELECT is_archived FROM projects WHERE id = $1',
      [projectId],
    );
    if (found.length > 0) {
      throw new ConflictException({
        statusCode: 409,
        code: 'PROJECT_ARCHIVED',
        message: 'This project is archived and read-only.',
      });
    }
    throw new NotFoundException({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Project not found.',
    });
  }
  return rows[0];
}

function toIssue(projectKey: string, row: IssueRow): CreatedIssue {
  return {
    id: row.id,
    key: `${projectKey}-${row.number}`,
    number: row.number,
    type: row.type,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    storyPoints: row.story_points,
    assigneeId: row.assignee_id,
    reporterId: row.reporter_id,
    version: row.version,
    createdAt: row.created_at,
  };
}
