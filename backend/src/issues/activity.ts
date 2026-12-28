import type { QueryResultRow } from 'pg';

// The query function DatabaseService.transaction() hands to its callback.
// Activity rows are always written with it, so they commit or roll back
// together with the change they describe (SRS §2.2 step 6).
export type TxQuery = <R extends QueryResultRow = any>(
  text: string,
  params?: unknown[],
) => Promise<R[]>;

export type IssueStatus = 'TO_DO' | 'IN_PROGRESS' | 'IN_REVIEW' | 'DONE';
export type Priority = 'LOWEST' | 'LOW' | 'MEDIUM' | 'HIGH' | 'HIGHEST';

export interface ActivityEntry {
  projectId: string;
  entityType: 'ISSUE' | 'SPRINT' | 'PROJECT' | 'COMMENT';
  entityId: string;
  actorId: string;
  action: string;
  field?: string | null;
  oldValue?: string | null;
  newValue?: string | null;
}

// Writes one activity row. Activities are append-only (FR-ACT-02, BR-12):
// there is no function to change or delete them.
export async function recordActivity(
  query: TxQuery,
  entry: ActivityEntry,
): Promise<void> {
  await query(
    `INSERT INTO activities
       (project_id, entity_type, entity_id, actor_id, action, field, old_value, new_value)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      entry.projectId,
      entry.entityType,
      entry.entityId,
      entry.actorId,
      entry.action,
      entry.field ?? null,
      entry.oldValue ?? null,
      entry.newValue ?? null,
    ],
  );
}

// The issue fields whose changes are recorded (FR-ACT-01). Completion is a
// status change to DONE, so it is covered by status.
export interface TrackedIssueFields {
  assigneeId: string | null;
  status: IssueStatus;
  priority: Priority;
  storyPoints: number | null;
  sprintId: string | null;
}

export interface IssueChange {
  projectId: string;
  issueId: string;
  actorId: string;
  before: TrackedIssueFields;
  after: TrackedIssueFields;
}

// Writes one FIELD_CHANGED row per tracked field that changed, in the same
// transaction as the change. Values are stored the way the seed stores them:
// the assignee's name, the sprint's name, the status or priority code and the
// points as a number. Names are copied, so the history still reads correctly
// after a person leaves the project. Returns the number of rows written.
export async function recordIssueChanges(
  query: TxQuery,
  change: IssueChange,
): Promise<number> {
  const { before, after } = change;
  const rows: Array<[string, string | null, string | null]> = [];

  if (before.assigneeId !== after.assigneeId) {
    rows.push([
      'assignee',
      await userName(query, before.assigneeId),
      await userName(query, after.assigneeId),
    ]);
  }
  if (before.status !== after.status) {
    rows.push(['status', before.status, after.status]);
  }
  if (before.priority !== after.priority) {
    rows.push(['priority', before.priority, after.priority]);
  }
  if (before.storyPoints !== after.storyPoints) {
    rows.push([
      'story_points',
      pointsText(before.storyPoints),
      pointsText(after.storyPoints),
    ]);
  }
  if (before.sprintId !== after.sprintId) {
    rows.push([
      'sprint',
      await sprintName(query, before.sprintId),
      await sprintName(query, after.sprintId),
    ]);
  }

  for (const [field, oldValue, newValue] of rows) {
    await recordActivity(query, {
      projectId: change.projectId,
      entityType: 'ISSUE',
      entityId: change.issueId,
      actorId: change.actorId,
      action: 'FIELD_CHANGED',
      field,
      oldValue,
      newValue,
    });
  }
  return rows.length;
}

// Writes the 'sprint' row of recordIssueChanges for many issues at once, when they
// all go into (or out of) the same sprint. from and to are sprint names.
export async function recordSprintMoves(
  query: TxQuery,
  move: {
    projectId: string;
    actorId: string;
    issueIds: string[];
    from: string | null;
    to: string | null;
  },
): Promise<void> {
  await query(
    `INSERT INTO activities
       (project_id, entity_type, entity_id, actor_id, action, field, old_value, new_value)
     SELECT $1::bigint, 'ISSUE', unnest($2::bigint[]), $3::bigint,
            'FIELD_CHANGED', 'sprint', $4, $5`,
    [move.projectId, move.issueIds, move.actorId, move.from, move.to],
  );
}

function pointsText(points: number | null): string | null {
  return points === null ? null : String(points);
}

async function userName(
  query: TxQuery,
  id: string | null,
): Promise<string | null> {
  if (id === null) return null;
  const rows = await query<{ full_name: string }>(
    'SELECT full_name FROM users WHERE id = $1',
    [id],
  );
  if (rows.length === 0) throw new Error(`User ${id} does not exist.`);
  return rows[0].full_name;
}

async function sprintName(
  query: TxQuery,
  id: string | null,
): Promise<string | null> {
  if (id === null) return null;
  const rows = await query<{ name: string }>(
    'SELECT name FROM sprints WHERE id = $1',
    [id],
  );
  if (rows.length === 0) throw new Error(`Sprint ${id} does not exist.`);
  return rows[0].name;
}
