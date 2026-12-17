import { Module } from '@nestjs/common';
import { ProjectIssuesController } from './issues.controller.js';
import { IssuesService } from './issues.service.js';

@Module({
  controllers: [ProjectIssuesController],
  providers: [IssuesService],
  exports: [IssuesService],
})
export class IssuesModule {}
