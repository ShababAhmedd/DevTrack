import { Transform } from 'class-transformer';
import {
  Allow,
  IsBoolean,
  IsNotEmpty,
  IsString,
  MaxLength,
  Validate,
  ValidateIf,
} from 'class-validator';
import { trim } from '../../users/dto/trim.js';
import { IsRealDate } from './create-project.dto.js';

// A field is checked only when it is sent. null counts as sent and fails, so it
// cannot silently mean "keep the saved value" (IsOptional would skip null too).
const sent = (_: unknown, value: unknown) => value !== undefined;

// PATCH /projects/{key} (FR-PRJ-02). Every field is optional; only the fields sent
// are changed. Unknown fields are removed by the whitelist.
// endDate >= startDate is NOT checked here: a body with only one date must be
// compared with the saved other date, so ProjectsService checks the merged values.
export class UpdateProjectDto {
  @ValidateIf(sent)
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  // Only listed for the whitelist. The key is immutable (BR-14), and the service
  // answers 422 FIELD_IMMUTABLE so the rule holds for every caller.
  @Allow()
  key?: unknown;

  @ValidateIf(sent)
  @IsString()
  description?: string;

  @ValidateIf(sent)
  @IsString()
  objectives?: string;

  @ValidateIf(sent)
  @Validate(IsRealDate)
  startDate?: string;

  @ValidateIf(sent)
  @Validate(IsRealDate)
  endDate?: string;

  // BR-15: true archives the project. There is no way back through this endpoint.
  @ValidateIf(sent)
  @IsBoolean()
  isArchived?: boolean;
}
