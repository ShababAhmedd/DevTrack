import { BadRequestException } from '@nestjs/common';
import { isRealDate } from '../projects/dto/create-project.dto.js';

export interface NewSprint {
  name: string;
  goal: string;
}

export interface SprintDates {
  startDate: string;
  endDate: string;
}

type FieldError = { field: string; message: string };

// The most issues one request may add (the largest page size, SRS 5.3).
const MAX_ISSUES = 100;

// Body of POST /projects/{key}/sprints: { name, goal? }.
export function parseNewSprint(body: Record<string, unknown>): NewSprint {
  const errors: FieldError[] = [];
  const bad = (field: string, message: string) =>
    errors.push({ field, message });

  // sprints.name is VARCHAR(80) and sprints.goal VARCHAR(255).
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length === 0) {
    bad('name', 'name is required');
  } else if (name.length > 80) {
    bad('name', 'name must be at most 80 characters');
  }

  let goal = '';
  if (body.goal !== undefined && body.goal !== null) {
    if (typeof body.goal !== 'string') {
      bad('goal', 'goal must be text');
    } else {
      goal = body.goal.trim();
      if (goal.length > 255) {
        bad('goal', 'goal must be at most 255 characters');
      }
    }
  }

  if (errors.length > 0) {
    throw validationFailed(errors);
  }
  return { name, goal };
}

// Body of POST /sprints/{id}/issues: { issueKeys: ["ECOM-101", …] }. The same
// key twice counts once.
export function parseIssueKeys(body: Record<string, unknown>): string[] {
  const keys = body.issueKeys;
  if (
    !Array.isArray(keys) ||
    keys.length === 0 ||
    keys.length > MAX_ISSUES ||
    !keys.every((k) => typeof k === 'string' && k.trim().length > 0)
  ) {
    throw validationFailed([
      {
        field: 'issueKeys',
        message: `issueKeys must be a list of 1 to ${MAX_ISSUES} issue keys`,
      },
    ]);
  }
  return [...new Set(keys.map((key: string) => key.trim().toUpperCase()))];
}

// Body of POST /sprints/{id}/start: a start date and a later end date.
export function parseSprintDates(body: Record<string, unknown>): SprintDates {
  const { startDate, endDate } = body;
  const errors: FieldError[] = [];
  const bad = (field: string, message: string) =>
    errors.push({ field, message });

  if (!isRealDate(startDate)) {
    bad('startDate', 'startDate must be a real date as YYYY-MM-DD');
  }
  if (!isRealDate(endDate)) {
    bad('endDate', 'endDate must be a real date as YYYY-MM-DD');
  }
  // Dates are YYYY-MM-DD, so comparing the text compares the days.
  if (isRealDate(startDate) && isRealDate(endDate)) {
    if (endDate > startDate) {
      return { startDate, endDate };
    }
    bad('endDate', 'endDate must be after startDate');
  }
  throw validationFailed(errors);
}

// SRS 5.3: 400 VALIDATION_FAILED, naming every bad field.
function validationFailed(errors: FieldError[]): BadRequestException {
  return new BadRequestException({
    statusCode: 400,
    code: 'VALIDATION_FAILED',
    field: errors[0].field,
    fields: errors.map((e) => e.field),
    message: errors.map((e) => e.message),
  });
}
