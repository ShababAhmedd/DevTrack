import { Transform } from 'class-transformer';
import {
  Allow,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Validate,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { trim } from '../../users/dto/trim.js';

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

// A real calendar day as YYYY-MM-DD. "2026-02-31" has the right shape but the
// database would refuse it, so it is refused here with 400 instead of 500.
export function isRealDate(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const m = DATE_ONLY.exec(value);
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

@ValidatorConstraint({ name: 'isRealDate', async: false })
export class IsRealDate implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return isRealDate(value);
  }
  defaultMessage(args: ValidationArguments): string {
    return `${args.property} must be a real date as YYYY-MM-DD`;
  }
}

// endDate must not be before startDate (projects.end_date >= start_date).
// Dates are YYYY-MM-DD, so comparing the text compares the days.
// An invalid date is reported by its own check, so this one passes.
@ValidatorConstraint({ name: 'endNotBeforeStart', async: false })
class EndNotBeforeStart implements ValidatorConstraintInterface {
  validate(end: unknown, args: ValidationArguments): boolean {
    const start = (args.object as { startDate?: unknown }).startDate;
    if (!isRealDate(end) || !isRealDate(start)) {
      return true;
    }
    return end >= start;
  }
  defaultMessage(): string {
    return 'endDate must not be before startDate';
  }
}

// POST /projects (FR-PRJ-01). Unknown fields are removed by the whitelist.
// The pipe does not hand the trimmed values to the controller, so the service
// trims again before saving.
export class CreateProjectDto {
  // projects.name is VARCHAR(120).
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  // Only listed for the whitelist. The key rule is checked in ProjectsService,
  // because a bad key is 422 naming "key" (FR-PRJ-01), not the 400 of this pipe.
  @Allow()
  key: unknown;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  objectives?: string;

  // projects.start_date and end_date are DATE and NOT NULL.
  @Validate(IsRealDate)
  startDate: string;

  @Validate(IsRealDate)
  @Validate(EndNotBeforeStart)
  endDate: string;
}
