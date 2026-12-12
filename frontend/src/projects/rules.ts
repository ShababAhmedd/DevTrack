// Checks and texts for the Projects screens (AGL-12), kept out of the components
// so they are unit tested.

import type { Project } from '../api/projects.ts';
import type { Role } from '../auth/roles.ts';

// Whether the member controls (add, remove) are shown. The server decides again
// on every request (403), so this only hides buttons: the project's own manager
// or an admin, and never on an archived project (read-only, BR-15).
export function canManageMembers(
  project: Pick<Project, 'managerId' | 'isArchived'>,
  userId: string | null,
  role: Role | null,
): boolean {
  if (project.isArchived) {
    return false;
  }
  return role === 'ADMIN' || (userId !== null && project.managerId === userId);
}

// The text under the project table. total is null until the first list arrives.
export function projectsPagerLabel(
  total: number | null,
  loading: boolean,
  page: number,
  size: number,
): string {
  if (total === null) {
    return loading ? 'Loading...' : '';
  }
  if (total === 0) {
    return 'No projects';
  }
  const first = (page - 1) * size + 1;
  const last = Math.min(page * size, total);
  return `Showing ${first}–${last} of ${total}`;
}

// "2026-11-02" → "2 Nov 2026". Dates come as plain days, so they are formatted
// in UTC: the viewer's time zone must not move the day.
export function formatDate(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return day;
  }
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

// projects.name is VARCHAR(120).
export const PROJECT_NAME_MAX = 120;

// Same as the server (BR-14): 2 to 10 letters A-Z, in any case.
const KEY_PATTERN = /^[A-Za-z]{2,10}$/;
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function projectNameProblem(name: string): string | undefined {
  const value = name.trim();
  if (!value) {
    return 'Project name is required.';
  }
  if (value.length > PROJECT_NAME_MAX) {
    return `Use at most ${PROJECT_NAME_MAX} characters.`;
  }
  return undefined;
}

export function projectKeyProblem(key: string): string | undefined {
  const value = key.trim();
  if (!value) {
    return 'Project key is required.';
  }
  if (!KEY_PATTERN.test(value)) {
    return 'Use 2 to 10 letters A-Z.';
  }
  return undefined;
}

// A real calendar day as YYYY-MM-DD ("2026-02-31" has the shape but is not a day).
function isRealDay(value: string): boolean {
  const m = DAY_PATTERN.exec(value);
  if (!m) {
    return false;
  }
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return (
    y >= 1 &&
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d
  );
}

export function startDateProblem(start: string): string | undefined {
  if (!start) {
    return 'Start date is required.';
  }
  return isRealDay(start) ? undefined : 'Enter a valid date.';
}

// end is compared with start only when both are real days; a bad start date is
// reported on its own field. YYYY-MM-DD text compares in day order.
export function endDateProblem(start: string, end: string): string | undefined {
  if (!end) {
    return 'End date is required.';
  }
  if (!isRealDay(end)) {
    return 'Enter a valid date.';
  }
  if (isRealDay(start) && end < start) {
    return 'End date must not be before the start date.';
  }
  return undefined;
}

export interface ProjectFormValues {
  name: string;
  key: string;
  startDate: string;
  endDate: string;
}

export type ProjectFormErrors = Partial<
  Record<keyof ProjectFormValues, string>
>;

// All required-field checks of the project form. The key is checked only when
// creating: it never changes afterwards (BR-14). Empty object = valid.
export function projectFormProblems(
  values: ProjectFormValues,
  creating: boolean,
): ProjectFormErrors {
  const errors: ProjectFormErrors = {
    name: projectNameProblem(values.name),
    key: creating ? projectKeyProblem(values.key) : undefined,
    startDate: startDateProblem(values.startDate),
    endDate: endDateProblem(values.startDate, values.endDate),
  };
  for (const field of Object.keys(errors) as (keyof ProjectFormValues)[]) {
    if (!errors[field]) {
      delete errors[field];
    }
  }
  return errors;
}

// Admin and project manager roles may create projects (the server checks too).
export function canCreateProject(role: Role | null): boolean {
  return role === 'ADMIN' || role === 'PROJECT_MANAGER';
}
