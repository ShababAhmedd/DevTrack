import { Allow } from 'class-validator';

// As with issues, the fields are only listed here so the global whitelist keeps
// them; sprint-input.ts checks them after the 404 and 403 checks.

// POST /projects/{key}/sprints (FR-SPR-01).
export class CreateSprintDto {
  @Allow() name: unknown;
  @Allow() goal: unknown;
}

// POST /sprints/{id}/issues (FR-SPR-02).
export class AddSprintIssuesDto {
  @Allow() issueKeys: unknown;
}

// POST /sprints/{id}/start (FR-SPR-03).
export class StartSprintDto {
  @Allow() startDate: unknown;
  @Allow() endDate: unknown;
}
