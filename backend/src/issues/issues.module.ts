import { Module } from '@nestjs/common';
import {
  IssuesController,
  ProjectIssuesController,
} from './issues.controller.js';
import { IssuesService } from './issues.service.js';

@Module({
  controllers: [ProjectIssuesController, IssuesController],
  providers: [IssuesService],
  exports: [IssuesService],
})
export class IssuesModule {}
