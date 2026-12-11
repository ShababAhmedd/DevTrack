import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import {
  recordActivity,
  type IssueStatus,
  type Priority,
  type TxQuery,
} from './activity.js';

export type IssueType = 'STORY' | 'TASK' | 'BUG';

export interface NewIssue {
  type: IssueType;
  title: string;
  description?: string;
  priority?: Priority;
  storyPoints?: number | null;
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
      const rows = await query<IssueRow>(
        `INSERT INTO issues
           (project_id, number, type, title, description, priority, story_points,
            reporter_id, backlog_rank)
         VALUES ($1, $2, $3, $4, $5, COALESCE($6::priority, 'MEDIUM'), $7, $8,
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
        ],
      );
      const issue = rows[0];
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
