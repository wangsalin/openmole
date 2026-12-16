import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { ModuleEnabledGuard } from '../../common/modules/module-enabled.guard';
import { RequireModule } from '../../common/modules/require-module.decorator';
import { TenantContext } from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  CloneWorkflowDto,
  CreateWorkflowDto,
  ListWorkflowRunsDto,
  ListWorkflowsDto,
  PublishWorkflowDto,
  RestoreWorkflowVersionDto,
  SaveWorkflowDraftDto,
  SubmitWorkflowRunDto,
  TestWorkflowNodeDto,
  TestRunWorkflowDto,
  UpdateWorkflowDto,
  ValidateWorkflowDto,
  WorkflowDiffDto,
} from './dto/workflow.dto';
import { WorkflowRunService } from './workflow-run.service';
import { WorkflowService } from './workflow.service';

@UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
@RequireModule('ai-center')
@Controller('admin/v1/ai/workflows')
export class WorkflowController {
  constructor(
    private readonly workflows: WorkflowService,
    private readonly runs: WorkflowRunService,
  ) {}

  @Get()
  @RequirePermissions('ai.workflow.read')
  list(
    @Query() query: ListWorkflowsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.workflows.list(query, tenantContext).then((result) => {
      response.setHeader('X-Page', String(result.page));
      response.setHeader('X-Page-Size', String(result.pageSize));
      response.setHeader('X-Total-Count', String(result.total));
      response.setHeader('X-Has-More', String(result.hasMore));
      return result;
    });
  }

  @Get('templates')
  @RequirePermissions('ai.workflow.read')
  templates() {
    return this.workflows.listTemplates();
  }

  @Get(':id')
  @RequirePermissions('ai.workflow.read')
  detail(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.workflows.detail(id, tenantContext);
  }

  @Get(':id/runs')
  @RequirePermissions('ai.workflow.read')
  listRuns(
    @Param('id') id: string,
    @Query() query: ListWorkflowRunsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.runs.list(id, query, tenantContext).then((result) => {
      response.setHeader('X-Page', String(result.page));
      response.setHeader('X-Page-Size', String(result.pageSize));
      response.setHeader('X-Total-Count', String(result.total));
      response.setHeader('X-Has-More', String(result.hasMore));
      return result;
    });
  }

  @Get(':id/runs/:runId')
  @RequirePermissions('ai.workflow.read')
  runDetail(
    @Param('id') id: string,
    @Param('runId') runId: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.runs.detail(id, runId, tenantContext);
  }

  @Post()
  @RequirePermissions('ai.workflow.create')
  create(
    @Body() body: CreateWorkflowDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.workflows.create(body, tenantContext);
  }

  @Patch(':id')
  @RequirePermissions('ai.workflow.update')
  update(
    @Param('id') id: string,
    @Body() body: UpdateWorkflowDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.workflows.update(id, body, tenantContext);
  }

  @Post(':id/draft')
  @RequirePermissions('ai.workflow.update')
  saveDraft(
    @Param('id') id: string,
    @Body() body: SaveWorkflowDraftDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.workflows.saveDraft(id, body, tenantContext);
  }

  @Post(':id/validate')
  @RequirePermissions('ai.workflow.read')
  validate(
    @Param('id') id: string,
    @Body() body: ValidateWorkflowDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.workflows.validate(id, body, tenantContext);
  }

  @Post(':id/publish')
  @RequirePermissions('ai.workflow.publish')
  publish(
    @Param('id') id: string,
    @Body() body: PublishWorkflowDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.workflows.publish(id, body.changeSummary, tenantContext);
  }

  @Post(':id/clone')
  @RequirePermissions('ai.workflow.create')
  clone(
    @Param('id') id: string,
    @Body() body: CloneWorkflowDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.workflows.clone(id, body, tenantContext);
  }

  @Post(':id/versions/restore')
  @RequirePermissions('ai.workflow.update')
  restore(
    @Param('id') id: string,
    @Body() body: RestoreWorkflowVersionDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.workflows.restoreVersion(id, body, tenantContext);
  }

  @Get(':id/diff')
  @RequirePermissions('ai.workflow.read')
  diff(
    @Param('id') id: string,
    @Query() query: WorkflowDiffDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.workflows.diff(id, query.from, query.to, tenantContext);
  }

  @Post(':id/test-run')
  @RequirePermissions('ai.workflow.test-run')
  testRun(
    @Param('id') id: string,
    @Body() body: TestRunWorkflowDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.workflows.testRun(id, body, tenantContext, idempotencyKey);
  }

  @Post(':id/test-node')
  @RequirePermissions('ai.workflow.test-run')
  testNode(
    @Param('id') id: string,
    @Body() body: TestWorkflowNodeDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.workflows.testNode(id, body, tenantContext, idempotencyKey);
  }

  @Post(':id/runs')
  @RequirePermissions('ai.workflow.test-run')
  submitRun(
    @Param('id') id: string,
    @Body() body: SubmitWorkflowRunDto,
    @CurrentTenantContext() tenantContext: TenantContext,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.runs.submit(id, body, tenantContext, idempotencyKey);
  }

  @Post(':id/runs/:runId/cancel')
  @RequirePermissions('ai.workflow.test-run')
  cancelRun(
    @Param('id') id: string,
    @Param('runId') runId: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.runs.cancel(id, runId, tenantContext);
  }
}
