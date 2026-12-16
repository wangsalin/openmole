import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import { ModuleEnabledGuard } from '../../common/modules/module-enabled.guard';
import { RequireModule } from '../../common/modules/require-module.decorator';
import {
  RequestUser,
  TenantContext,
} from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  AssignSupportTicketDto,
  CloseSupportTicketDto,
  CreateSupportCommentDto,
  CreateSupportTicketDto,
  ListSupportTicketsDto,
  ReopenSupportTicketDto,
  ResolveSupportTicketDto,
  UpdateSupportTicketDto,
} from './dto/support.dto';
import { SupportService } from './support.service';

@UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
@RequireModule('support')
@Controller('admin/v1/support/tickets')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Get()
  @RequirePermissions('support.ticket.read')
  list(
    @Query() query: ListSupportTicketsDto,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.support.list(query, tenantContext);
  }

  @Post()
  @RequirePermissions('support.ticket.create')
  create(
    @Body() body: CreateSupportTicketDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.support.create(body, user, tenantContext);
  }

  @Get(':id')
  @RequirePermissions('support.ticket.read')
  get(
    @Param('id') id: string,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.support.get(id, tenantContext);
  }

  @Patch(':id')
  @RequirePermissions('support.ticket.update')
  update(
    @Param('id') id: string,
    @Body() body: UpdateSupportTicketDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.support.update(id, body, user, tenantContext);
  }

  @Post(':id/assign')
  @RequirePermissions('support.ticket.assign')
  assign(
    @Param('id') id: string,
    @Body() body: AssignSupportTicketDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.support.assign(id, body, user, tenantContext);
  }

  @Post(':id/resolve')
  @RequirePermissions('support.ticket.resolve')
  resolve(
    @Param('id') id: string,
    @Body() body: ResolveSupportTicketDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.support.resolve(id, body, user, tenantContext);
  }

  @Post(':id/close')
  @RequirePermissions('support.ticket.close')
  close(
    @Param('id') id: string,
    @Body() body: CloseSupportTicketDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.support.close(id, body, user, tenantContext);
  }

  @Post(':id/reopen')
  @RequirePermissions('support.ticket.reopen')
  reopen(
    @Param('id') id: string,
    @Body() body: ReopenSupportTicketDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.support.reopen(id, body, user, tenantContext);
  }

  @Post(':id/comments')
  @RequirePermissions('support.comment.create')
  addComment(
    @Param('id') id: string,
    @Body() body: CreateSupportCommentDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.support.addComment(id, body, user, tenantContext);
  }
}
