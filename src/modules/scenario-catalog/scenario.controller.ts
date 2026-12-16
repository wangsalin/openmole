import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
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
  CreateScenarioDto,
  DuplicateScenarioDto,
  ListScenariosDto,
  TestRunScenarioDto,
  UpdateScenarioDto,
} from './dto/scenario.dto';
import { ScenarioService } from './scenario.service';

@UseGuards(JwtAuthGuard, ModuleEnabledGuard, PermissionGuard)
@RequireModule('ai-center')
@Controller('admin/v1/ai/scenarios')
export class ScenarioController {
  constructor(private readonly scenarios: ScenarioService) {}

  @Get()
  @RequirePermissions('ai.scenario.read')
  list(
    @Query() query: ListScenariosDto,
    @CurrentTenantContext() context: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.scenarios.list(query, context).then((result) => {
      response.setHeader('X-Page', String(result.page));
      response.setHeader('X-Page-Size', String(result.pageSize));
      response.setHeader('X-Total-Count', String(result.total));
      response.setHeader('X-Has-More', String(result.hasMore));
      return result;
    });
  }

  @Post()
  @RequirePermissions('ai.scenario.create')
  create(
    @Body() body: CreateScenarioDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.scenarios.create(body, user, context);
  }

  @Post(':id/test-run')
  @RequirePermissions('ai.scenario.test-run')
  testRun(
    @Param('id') id: string,
    @Body() body: TestRunScenarioDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.scenarios.testRun(id, body, user, context);
  }

  @Get(':id')
  @RequirePermissions('ai.scenario.read')
  get(
    @Param('id') id: string,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.scenarios.get(id, context);
  }

  @Patch(':id')
  @RequirePermissions('ai.scenario.update')
  update(
    @Param('id') id: string,
    @Body() body: UpdateScenarioDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.scenarios.update(id, body, user, context);
  }

  @Post(':id/publish')
  @RequirePermissions('ai.scenario.publish')
  publish(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.scenarios.publish(id, user, context);
  }

  @Post(':id/offline')
  @RequirePermissions('ai.scenario.publish')
  offline(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.scenarios.offline(id, user, context);
  }

  @Post(':id/archive')
  @RequirePermissions('ai.scenario.update')
  archive(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.scenarios.archive(id, user, context);
  }

  @Post(':id/duplicate')
  @RequirePermissions('ai.scenario.create')
  duplicate(
    @Param('id') id: string,
    @Body() body: DuplicateScenarioDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.scenarios.duplicate(id, body, user, context);
  }
}
