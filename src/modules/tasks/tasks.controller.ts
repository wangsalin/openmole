import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { TenantContext } from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ListTasksDto } from './dto/list-tasks.dto';
import { TasksService } from './tasks.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  @RequirePermissions('task.read')
  list(
    @Query() query: ListTasksDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.tasks.list(query, tenantContext);
  }
}
