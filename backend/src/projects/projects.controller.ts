import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseFilters,
  ValidationPipe,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { CreateProjectDto } from './dto/create-project.dto.js';
import { UpdateProjectDto } from './dto/update-project.dto.js';
import { ListProjectsDto } from './dto/list-projects.dto.js';
import { ProblemDetailsFilter } from './problem-details.filter.js';
import { ProjectsService } from './projects.service.js';

type AuthedRequest = Request & { user: AuthUser };

// Projects (FR-PRJ-01, FR-PRJ-04, SRS 5.3).
@Controller('projects')
@UseFilters(ProblemDetailsFilter)
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  // Only a project manager or an admin creates a project.
  @Post()
  @Roles('ADMIN', 'PROJECT_MANAGER')
  create(@Body() dto: CreateProjectDto, @Req() req: AuthedRequest) {
    return this.projects.create(dto, req.user);
  }

  // BR-03: admin sees all projects, everyone else only the ones they are a member of.
  @Get()
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  list(
    @Query(new ValidationPipe({ whitelist: true, transform: true }))
    query: ListProjectsDto,
    @Req() req: AuthedRequest,
  ) {
    return this.projects.list(query, req.user);
  }

  // BR-03: a non-member (not admin) gets 404 and no project data.
  @Get(':key')
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  detail(@Param('key') key: string, @Req() req: AuthedRequest) {
    return this.projects.detail(key, req.user);
  }

  // FR-PRJ-02: edit and archive. The service decides 404 / 403 so a non-member
  // cannot learn that the project exists.
  @Patch(':key')
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  update(
    @Param('key') key: string,
    @Body() dto: UpdateProjectDto,
    @Req() req: AuthedRequest,
  ) {
    return this.projects.update(key, dto, req.user);
  }
}
