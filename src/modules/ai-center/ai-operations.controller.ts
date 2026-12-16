import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { ModuleEnabledGuard } from '../../common/modules/module-enabled.guard';
import { RequireModule } from '../../common/modules/require-module.decorator';
import { TenantContext } from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AiOperationsService } from './ai-operations.service';
import {
  NoteAiCallDto,
  RefundAiCallDto,
  RetryAiCallDto,
  ReviewAiCallDto,
  WriteOffAiCallDto,
} from './dto/ai-operations.dto';

@UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
@RequireModule('ai-center')
@Controller('admin/v1/ai/ops')
export class AiOperationsController {
  constructor(private readonly operations: AiOperationsService) {}

  @Get('queue-health')
  @RequirePermissions('ai.queue.read')
  queueHealth(@CurrentTenantContext() tenantContext: TenantContext) {
    return this.operations.queueHealth(tenantContext);
  }

  @Get('calls/:id')
  @RequirePermissions('ai.call.read')
  list(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.operations.list(id, tenantContext);
  }

  @Post('calls/:id/retry')
  @RequirePermissions('ai.call.retry')
  retry(
    @Param('id') id: string,
    @Body() body: RetryAiCallDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.operations.retry(id, body, tenantContext);
  }

  @Post('calls/:id/refund')
  @RequirePermissions('ai.call.refund')
  refund(
    @Param('id') id: string,
    @Body() body: RefundAiCallDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.operations.refund(id, body, tenantContext);
  }

  @Post('calls/:id/write-off')
  @RequirePermissions('ai.call.reconcile')
  writeOff(
    @Param('id') id: string,
    @Body() body: WriteOffAiCallDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.operations.writeOff(id, body, tenantContext);
  }

  @Post('calls/:id/review')
  @RequirePermissions('ai.call.reconcile')
  review(
    @Param('id') id: string,
    @Body() body: ReviewAiCallDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.operations.review(id, body, tenantContext);
  }

  @Post('calls/:id/note')
  @RequirePermissions('ai.call.reconcile')
  note(
    @Param('id') id: string,
    @Body() body: NoteAiCallDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.operations.note(id, body, tenantContext);
  }
}
