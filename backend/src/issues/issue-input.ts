import { UnprocessableEntityException } from '@nestjs/common';
import type { Priority } from './activity.js';
import type {
  BugDetails,
  IssueType,
  NewIssue,
  Severity,
} from './issues.service.js';

const TYPES: IssueType[] = ['STORY', 'TASK', 'BUG'];
const PRIORITIES: Priority[] = ['LOWEST', 'LOW', 'MEDIUM', 'HIGH', 'HIGHEST'];
const SEVERITIES: Severity[] = ['MINOR', 'MAJOR', 'CRITICAL', 'BLOCKER'];
// BR-07: the only story point values.
export const STORY_POINTS = [1, 2, 3, 5, 8, 13, 21];

// Checks the body of a create request and returns a clean NewIssue.
// All field errors are collected, so one 422 names every bad field
// (FR-ISS-01 "naming title", FR-BUG-01 "naming the missing fields").
export function parseNewIssue(body: Record<string, unknown>): NewIssue {
  const errors: { field: string; message: string }[] = [];
  const bad = (field: string, message: string) =>
    errors.push({ field, message });

  const type = body.type;
  if (!TYPES.includes(type as IssueType)) {
    bad('type', 'type must be STORY, TASK or BUG');
  }

  // issues.title is VARCHAR(200) and may not be blank.
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (title.length === 0) {
    bad('title', 'title is required');
  } else if (title.length > 200) {
    bad('title', 'title must be at most 200 characters');
  }

  let description = '';
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string') {
      bad('description', 'description must be text');
    } else {
      description = body.description;
    }
  }

  let priority: Priority | undefined;
  if (body.priority !== undefined && body.priority !== null) {
    if (!PRIORITIES.includes(body.priority as Priority)) {
      bad('priority', 'priority must be LOWEST, LOW, MEDIUM, HIGH or HIGHEST');
    } else {
      priority = body.priority as Priority;
    }
  }

  // An id is a whole number; it may come as a number or as text.
  let assigneeId: string | null = null;
  if (body.assigneeId !== undefined && body.assigneeId !== null) {
    const v = body.assigneeId;
    const raw = typeof v === 'string' || typeof v === 'number' ? String(v) : '';
    if (!/^[1-9]\d{0,17}$/.test(raw)) {
      bad('assigneeId', 'assigneeId must be a user id');
    } else {
      assigneeId = raw;
    }
  }

  // FR-BUG-01: a Bug needs all five reproduction fields. They are ignored on
  // a Story or a Task.
  let bug: BugDetails | null = null;
  if (type === 'BUG') {
    const text = (field: string, max?: number): string => {
      const v =
        typeof body[field] === 'string' ? (body[field] as string).trim() : '';
      if (v.length === 0) {
        bad(field, `${field} is required for a bug`);
      } else if (max !== undefined && v.length > max) {
        bad(field, `${field} must be at most ${max} characters`);
      }
      return v;
    };
    const environment = text('environment', 255); // bug_details.environment VARCHAR(255)
    const stepsToReproduce = text('stepsToReproduce');
    const expectedResult = text('expectedResult');
    const actualResult = text('actualResult');
    const severity = body.severity as Severity;
    if (!SEVERITIES.includes(severity)) {
      bad('severity', 'severity must be MINOR, MAJOR, CRITICAL or BLOCKER');
    }
    bug = {
      environment,
      stepsToReproduce,
      expectedResult,
      actualResult,
      severity,
    };
  }

  if (errors.length > 0) {
    throw new UnprocessableEntityException({
      statusCode: 422,
      code: 'VALIDATION_FAILED',
      field: errors[0].field,
      fields: errors.map((e) => e.field),
      message: errors.map((e) => e.message),
    });
  }

  // Story points are checked last, with their own code (SRS 5.3: INVALID_POINTS).
  let storyPoints: number | null = null;
  if (body.storyPoints !== undefined && body.storyPoints !== null) {
    if (!STORY_POINTS.includes(body.storyPoints as number)) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        code: 'INVALID_POINTS',
        field: 'storyPoints',
        message: ['storyPoints must be 1, 2, 3, 5, 8, 13 or 21'],
      });
    }
    storyPoints = body.storyPoints as number;
  }

  return {
    type: type as IssueType,
    title,
    description,
    priority,
    storyPoints,
    assigneeId,
    bug,
  };
}
