import { IsOptional, IsString, MaxLength } from 'class-validator';

// GET /projects/{key}/member-candidates?q= (AGL-12). q is part of a name or email;
// without it the first users by name are returned.
export class ListCandidatesDto {
  @IsOptional()
  @IsString()
  @MaxLength(254)
  q?: string;
}
