import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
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
import { AddMembersDto } from './dto/add-members.dto.js';
import { CreateProjectDto } from './dto/create-project.dto.js';
import { UpdateProjectDto } from './dto/update-project.dto.js';
import { ListCandidatesDto } from './dto/list-candidates.dto.js';
import { ListProjectsDto } from './dto/list-projects.dto.js';
import { ProjectMemberGuard, type ProjectRequest } from './project-access.js';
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
  @UseGuards(ProjectMemberGuard)
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  detail(@Param('key') key: string, @Req() req: AuthedRequest) {
    return this.projects.detail(key, req.user);
  }

  // FR-PRJ-03: any member of the project (or an admin) sees the members.
  @Get(':key/members')
  @UseGuards(ProjectMemberGuard)
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  members(@Req() req: ProjectRequest) {
    return this.projects.listMembers(req.project);
  }

  // AGL-12: the "add member" picker. Active users who are not yet members, found
  // by name or email. Only the project manager or an admin (others get 403).
  @Get(':key/member-candidates')
  @UseGuards(ProjectMemberGuard)
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  memberCandidates(
    @Query(new ValidationPipe({ whitelist: true, transform: true }))
    query: ListCandidatesDto,
    @Req() req: ProjectRequest,
  ) {
    return this.projects.listCandidates(req.project, query, req.user);
  }

  // FR-PRJ-03: only the project manager or an admin adds members. Idempotent.
  @Post(':key/members')
  @HttpCode(200)
  @UseGuards(ProjectMemberGuard)
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  addMembers(@Body() dto: AddMembersDto, @Req() req: ProjectRequest) {
    return this.projects.addMembers(req.project, dto, req.user);
  }

  // FR-PRJ-03, BR-06: remove a member; their issues become unassigned.
  @Delete(':key/members/:userId')
  @HttpCode(204)
  @UseGuards(ProjectMemberGuard)
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  async removeMember(
    @Param('userId') userId: string,
    @Req() req: ProjectRequest,
  ): Promise<void> {
    await this.projects.removeMember(req.project, userId, req.user);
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
