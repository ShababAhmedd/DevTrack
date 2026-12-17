import { Allow } from 'class-validator';

// POST /projects/{key}/issues (FR-ISS-01, FR-BUG-01).
// Every field is only listed here so the global whitelist keeps it. The checks
// are in issue-input.ts, because the SRS wants 422 naming the field, not the
// 400 that the validation pipe would give.
export class CreateIssueDto {
  @Allow() type: unknown;
  @Allow() title: unknown;
  @Allow() description: unknown;
  @Allow() priority: unknown;
  @Allow() storyPoints: unknown;
  @Allow() assigneeId: unknown;
  // Bug only (FR-BUG-01).
  @Allow() environment: unknown;
  @Allow() stepsToReproduce: unknown;
  @Allow() expectedResult: unknown;
  @Allow() actualResult: unknown;
  @Allow() severity: unknown;
}
