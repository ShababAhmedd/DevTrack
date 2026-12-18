import { Allow } from 'class-validator';

// PATCH /issues/{key} (FR-ISS-02, 04, 05). As with create, the fields are only
// listed here so the global whitelist keeps them; issue-input.ts checks them.
// type and status are listed so the API can say why they are refused instead
// of dropping them silently.
export class UpdateIssueDto {
  @Allow() type: unknown;
  @Allow() status: unknown;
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
