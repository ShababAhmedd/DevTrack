import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseFilters,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { PageDto } from '../issues/dto/page.dto.js';
import { ProblemDetailsFilter } from '../projects/problem-details.filter.js';
import {
  ProjectMemberGuard,
  type ProjectRequest,
} from '../projects/project-access.js';
import {
  AddSprintIssuesDto,
  CreateSprintDto,
  StartSprintDto,
} from './dto/sprint.dto.js';
import {
  parseIssueKeys,
  parseNewSprint,
  parseSprintDates,
} from './sprint-input.js';
import {
  assertMayManageSprints,
  SprintsService,
  type SprintDetail,
  type SprintPage,
  type SprintRef,
} from './sprints.service.js';

type AuthedRequest = Request & { user: AuthUser };

// All roles pass the role guard on every route, so that a non-member gets 404,
// not 403 (BR-03). A member who may not manage sprints is refused after that,
// before the body is checked.

// Sprints of one project (SRS 5.3).
@Controller('projects/:key/sprints')
@UseFilters(ProblemDetailsFilter)
export class ProjectSprintsController {
  constructor(private readonly sprints: SprintsService) {}

  @Get()
  @UseGuards(ProjectMemberGuard)
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  list(
    @Query(new ValidationPipe({ whitelist: true, transform: true }))
    query: PageDto,
    @Req() req: ProjectRequest,
  ): Promise<SprintPage> {
    return this.sprints.list(req.project, query.page, query.size);
  }

  @Post()
  @UseGuards(ProjectMemberGuard)
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  create(
    @Body() dto: CreateSprintDto,
    @Req() req: ProjectRequest,
  ): Promise<SprintDetail> {
    assertMayManageSprints(req.project, req.user);
    return this.sprints.create(
      req.project,
      parseNewSprint(fields(dto)),
      req.user,
    );
  }
}

// One sprint, addressed by its id (SRS 5.3).
@Controller('sprints/:id')
@UseFilters(ProblemDetailsFilter)
export class SprintsController {
  constructor(private readonly sprints: SprintsService) {}

  @Get()
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  async detail(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<SprintDetail> {
    return this.sprints.detail(await this.sprints.findAccessible(id, req.user));
  }

  @Post('issues')
  @HttpCode(200)
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  async addIssues(
    @Param('id') id: string,
    @Body() dto: AddSprintIssuesDto,
    @Req() req: AuthedRequest,
  ): Promise<SprintDetail> {
    const sprint = await this.manageable(id, req.user);
    return this.sprints.addIssues(
      sprint,
      parseIssueKeys(fields(dto)),
      req.user,
    );
  }

  @Delete('issues/:key')
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  async removeIssue(
    @Param('id') id: string,
    @Param('key') key: string,
    @Req() req: AuthedRequest,
  ): Promise<SprintDetail> {
    const sprint = await this.manageable(id, req.user);
    return this.sprints.removeIssue(sprint, key, req.user);
  }

  @Post('start')
  @HttpCode(200)
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  async start(
    @Param('id') id: string,
    @Body() dto: StartSprintDto,
    @Req() req: AuthedRequest,
  ): Promise<SprintDetail> {
    const sprint = await this.manageable(id, req.user);
    return this.sprints.start(sprint, parseSprintDates(fields(dto)), req.user);
  }

  @Post('close')
  @HttpCode(200)
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  async close(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<SprintDetail> {
    return this.sprints.close(await this.manageable(id, req.user), req.user);
  }

  private async manageable(id: string, actor: AuthUser): Promise<SprintRef> {
    const sprint = await this.sprints.findAccessible(id, actor);
    assertMayManageSprints(sprint.project, actor);
    return sprint;
  }
}

// A request without a body has no DTO.
function fields(dto: object | undefined): Record<string, unknown> {
  return (dto ?? {}) as Record<string, unknown>;
}
