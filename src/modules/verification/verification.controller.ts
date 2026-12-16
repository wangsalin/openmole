import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { PermissionGuard } from '../../common/guards/permission.guard';
import {
  RequestUser,
  TenantContext,
} from '../../common/types/authenticated-request';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  ApproveTenantVerificationDto,
  ListTenantVerificationsDto,
  RejectTenantVerificationDto,
  SubmitTenantVerificationDto,
  UploadVerificationMaterialDto,
  UpdateTenantVerificationDto,
} from './dto/verification.dto';
import {
  VERIFICATION_MATERIAL_MAX_BYTES,
  type UploadedVerificationMaterialFile,
} from './verification-material';
import { VerificationService } from './verification.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/v1/verifications')
export class VerificationController {
  constructor(private readonly verifications: VerificationService) {}

  @Get()
  @RequirePermissions('tenant.verification.read')
  list(
    @Query() query: ListTenantVerificationsDto,
    @CurrentTenantContext() context: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.verifications.list(query, context).then((result) => {
      response.setHeader('X-Page', String(result.page));
      response.setHeader('X-Page-Size', String(result.pageSize));
      response.setHeader('X-Total-Count', String(result.total));
      response.setHeader('X-Has-More', String(result.hasMore));
      return result;
    });
  }

  @Post()
  @RequirePermissions('tenant.verification.submit')
  submit(
    @Body() body: SubmitTenantVerificationDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.verifications.submit(body, user, context);
  }

  @Post('materials')
  @RequirePermissions('tenant.verification.submit')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        files: 1,
        fileSize: VERIFICATION_MATERIAL_MAX_BYTES,
        fields: 6,
        fieldSize: 4096,
        parts: 10,
      },
    }),
  )
  uploadMaterial(
    @UploadedFile() file: UploadedVerificationMaterialFile | undefined,
    @Body() body: UploadVerificationMaterialDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.verifications.uploadMaterial(file, body, user, context);
  }

  @Get(':id')
  @RequirePermissions('tenant.verification.read')
  get(
    @Param('id') id: string,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.verifications.get(id, context);
  }

  @Get(':id/materials/:materialIndex/content')
  @RequirePermissions('tenant.verification.read')
  async materialContent(
    @Param('id') id: string,
    @Param('materialIndex', ParseIntPipe) materialIndex: number,
    @Query('download') download: string | undefined,
    @CurrentTenantContext() context: TenantContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    const content = await this.verifications.getMaterialContent(
      id,
      materialIndex,
      context,
      download === '1' || download === 'true',
    );
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    response.setHeader('Referrer-Policy', 'no-referrer');
    return new StreamableFile(content.body, {
      type: content.contentType,
      disposition: content.disposition,
      length: content.sizeBytes,
    });
  }

  @Patch(':id')
  @RequirePermissions('tenant.verification.submit')
  update(
    @Param('id') id: string,
    @Body() body: UpdateTenantVerificationDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.verifications.update(id, body, user, context);
  }

  @Post(':id/approve')
  @RequirePermissions('tenant.verification.review')
  approve(
    @Param('id') id: string,
    @Body() body: ApproveTenantVerificationDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.verifications.approve(id, body.note, user, context);
  }

  @Post(':id/reject')
  @RequirePermissions('tenant.verification.review')
  reject(
    @Param('id') id: string,
    @Body() body: RejectTenantVerificationDto,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.verifications.reject(id, body.note, user, context);
  }

  @Post(':id/withdraw')
  @RequirePermissions('tenant.verification.submit')
  withdraw(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() context: TenantContext,
  ) {
    return this.verifications.withdraw(id, user, context);
  }
}
