import {
  Body,
  Controller,
  Post,
  Req,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { Roles } from '../auth/roles.decorator.js';
import { ProblemDetailsFilter } from '../projects/problem-details.filter.js';
import {
  ProjectMemberGuard,
  type ProjectRequest,
} from '../projects/project-access.js';
import { CreateIssueDto } from './dto/create-issue.dto.js';
import { parseNewIssue } from './issue-input.js';
import { IssuesService, type IssueView } from './issues.service.js';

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
