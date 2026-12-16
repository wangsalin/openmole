import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { DeveloperModule } from '../developer/developer.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { UsageModule } from '../usage/usage.module';
import { AiCenterController } from './ai-center.controller';
import { AiOperationsController } from './ai-operations.controller';
import { AiOperationsService } from './ai-operations.service';
import { AiProviderAdapter } from './ai-provider.adapter';
import { AiCenterService } from './ai-center.service';
import { WorkflowController } from './workflow.controller';
import { WORKFLOW_RUN_QUEUE } from './workflow-run.constants';
import { WorkflowRunProcessor } from './workflow-run.processor';
import { WorkflowRunService } from './workflow-run.service';
import { WorkflowRuntimeService } from './workflow-runtime.service';
import { WorkflowService } from './workflow.service';

@Module({
  imports: [
    BullModule.registerQueue({ name: WORKFLOW_RUN_QUEUE }),
    UsageModule,
    DeveloperModule,
    KnowledgeModule,
  ],
  controllers: [
    AiCenterController,
    AiOperationsController,
    WorkflowController,
  ],
  providers: [
    AiCenterService,
    AiOperationsService,
    AiProviderAdapter,
    WorkflowService,
    WorkflowRuntimeService,
    WorkflowRunService,
    WorkflowRunProcessor,
  ],
  exports: [AiCenterService, WorkflowRunService],
})
export class AiCenterModule {}
