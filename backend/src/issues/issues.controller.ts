import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseFilters,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthUser } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { ProblemDetailsFilter } from '../projects/problem-details.filter.js';
import {
  ProjectMemberGuard,
  type ProjectRequest,
} from '../projects/project-access.js';
import { CreateIssueDto } from './dto/create-issue.dto.js';
import { PageDto } from './dto/page.dto.js';
import { UpdateIssueDto } from './dto/update-issue.dto.js';
import {
  parseIfMatch,
  parseIssueChanges,
  parseNewIssue,
} from './issue-input.js';
import {
  IssuesService,
  type ActivityPage,
  type IssueDetail,
  type IssueView,
} from './issues.service.js';

type AuthedRequest = Request & { user: AuthUser };

// Issues of one project (SRS 5.3).
@Controller('projects/:key/issues')
@UseFilters(ProblemDetailsFilter)
export class ProjectIssuesController {
  constructor(private readonly issues: IssuesService) {}

  // FR-ISS-01, FR-BUG-01: any project member (or an admin) creates a Story,
  // Task or Bug. A non-member gets 404 from the guard (BR-03).
  // 201 with the new issue; ETag carries its version (SRS 5.3).
  @Post()
  @UseGuards(ProjectMemberGuard)
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  async create(
    @Body() dto: CreateIssueDto,
    @Req() req: ProjectRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<IssueView> {
    const input = parseNewIssue(dto as unknown as Record<string, unknown>);
    const issue = await this.issues.createInProject(
      req.project,
      input,
      req.user,
    );
    res.status(201).set('ETag', `"${issue.version}"`);
    return issue;
  }
}

// One issue, addressed by its key (SRS 5.3: /issues/{key}).
@Controller('issues')
@UseFilters(ProblemDetailsFilter)
export class IssuesController {
  constructor(private readonly issues: IssuesService) {}

  // FR-ISS-07: every field, the reporter, assignee, sprint, bug details and
  // bug links. A non-member gets the same 404 as for a missing issue (BR-03).
  // ETag carries the version a later PATCH must send in If-Match (SRS 2.2).
  @Get(':key')
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  async detail(
    @Param('key') key: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<IssueDetail> {
    const issue = await this.issues.detail(key, req.user);
    res.set('ETag', `"${issue.version}"`);
    return issue;
  }

  // FR-ISS-02, 04, 05 (SRS 2.2): any member edits an issue with
  // If-Match: "<version>". Missing If-Match gives 428, a stale version 409
  // VERSION_CONFLICT with the current issue; nothing is overwritten.
  // 200 with the saved issue; ETag carries the new version.
  @Patch(':key')
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  async update(
    @Param('key') key: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body() dto: UpdateIssueDto,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<IssueView> {
    // A non-member gets 404 before anything else (BR-03).
    await this.issues.findAccessible(key, req.user);
    const version = parseIfMatch(ifMatch);
    const changes = parseIssueChanges(
      dto as unknown as Record<string, unknown>,
    );
    const issue = await this.issues.update(key, version, changes, req.user);
    res.set('ETag', `"${issue.version}"`);
    return issue;
  }

  // FR-ACT-01: the issue's history, oldest first.
  @Get(':key/activity')
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  activity(
    @Param('key') key: string,
    @Query(new ValidationPipe({ whitelist: true, transform: true }))
    query: PageDto,
    @Req() req: AuthedRequest,
  ): Promise<ActivityPage> {
    return this.issues.activity(key, req.user, query.page, query.size);
  }

  // FR-ACT-02, BR-12: history can never be changed or deleted through the API,
  // by any role: 405, nothing changes. A non-member still gets 404 first (BR-03).
  @Patch([':key/activity', ':key/activity/:id'])
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  async patchActivity(
    @Param('key') key: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<never> {
    await this.issues.findAccessible(key, req.user);
    throw activityLocked(res);
  }

  @Delete([':key/activity', ':key/activity/:id'])
  @Roles('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER')
  async deleteActivity(
    @Param('key') key: string,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<never> {
    await this.issues.findAccessible(key, req.user);
    throw activityLocked(res);
  }
}

// The Allow header is set before the error, so it stays on the 405 answer.
function activityLocked(res: Response): HttpException {
  res.set('Allow', 'GET');
  return new HttpException(
    {
      statusCode: 405,
      code: 'METHOD_NOT_ALLOWED',
      message: 'Activity history cannot be changed or deleted.',
    },
    405,
  );
}
