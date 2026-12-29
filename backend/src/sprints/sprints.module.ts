import { Module } from '@nestjs/common';
import {
  ProjectSprintsController,
  SprintsController,
} from './sprints.controller.js';
import { SprintsService } from './sprints.service.js';

@Module({
  controllers: [ProjectSprintsController, SprintsController],
  providers: [SprintsService],
})
export class SprintsModule {}
