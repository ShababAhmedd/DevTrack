import { Allow } from 'class-validator';

// POST /projects/{key}/backlog/rank (FR-ISS-03). As with create, the fields are
// only listed here so the global whitelist keeps them; backlog-input.ts checks
// them.
export class RankBacklogDto {
  @Allow() issueKey: unknown;
  @Allow() beforeKey: unknown;
  @Allow() afterKey: unknown;
}
