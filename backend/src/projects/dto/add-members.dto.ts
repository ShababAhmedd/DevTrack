import { ArrayMaxSize, ArrayNotEmpty, IsArray, Matches } from 'class-validator';

// POST /projects/{key}/members: one or more user ids (FR-PRJ-03).
export class AddMembersDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(50)
  @Matches(/^[1-9]\d{0,17}$/, {
    each: true,
    message: 'each userId must be a user id',
  })
  userIds!: string[];
}
