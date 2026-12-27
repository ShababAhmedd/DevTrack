import { Module } from '@nestjs/common';
import { BacklogController } from './backlog.controller.js';
import { BacklogService } from './backlog.service.js';
import {
  IssuesController,
  ProjectIssuesController,
} from './issues.controller.js';
import { IssuesService } from './issues.service.js';

@Module({
  controllers: [ProjectIssuesController, IssuesController, BacklogController],
  providers: [IssuesService, BacklogService],
  exports: [IssuesService],
})
export class IssuesModule {}
