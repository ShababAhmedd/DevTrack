import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  UseFilters,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { Roles } from '../auth/roles.decorator.js';
import { ProblemDetailsFilter } from '../projects/problem-details.filter.js';
import {
  ProjectMemberGuard,
  type ProjectRequest,
} from '../projects/project-access.js';
import { parseBacklogMove } from './backlog-input.js';
import {
  assertMayRank,
  BacklogService,
  type BacklogItem,
  type BacklogPage,
} from './backlog.service.js';
import { PageDto } from './dto/page.dto.js';
import { RankBacklogDto } from './dto/rank-backlog.dto.js';

// The product backlog of one project (FR-ISS-03, SRS 5.3). A non-member gets
// 404 from the guard on both routes (BR-03).
@Controller('projects/:key/backlog')
@UseFilters(ProblemDetailsFilter)
export class BacklogController {
  constructor(private readonly backlog: BacklogService) {}

  @Get()
  @UseGuards(ProjectMemberGuard)
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  list(
    @Query(new ValidationPipe({ whitelist: true, transform: true }))
    query: PageDto,
    @Req() req: ProjectRequest,
  ): Promise<BacklogPage> {
    return this.backlog.list(req.project, query.page, query.size);
  }

  // All roles pass the role guard so that a non-member gets 404, not 403; a
  // member who may not rank is then refused here, before the body is checked.
  @Post('rank')
  @HttpCode(200)
  @UseGuards(ProjectMemberGuard)
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  rank(
    @Body() dto: RankBacklogDto,
    @Req() req: ProjectRequest,
  ): Promise<BacklogItem> {
    assertMayRank(req.project, req.user);
    const move = parseBacklogMove(
      (dto ?? {}) as unknown as Record<string, unknown>,
    );
    return this.backlog.move(req.project, move);
  }
}
