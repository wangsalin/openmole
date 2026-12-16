import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Prisma, TenantVerificationStatus } from '@prisma/client';
import { buildPagination, omitUndefined } from '../../common/prisma-list';
import {
  RequestUser,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ListTenantVerificationsDto,
  SubmitTenantVerificationDto,
  UploadVerificationMaterialDto,
  UpdateTenantVerificationDto,
} from './dto/verification.dto';
import {
  VERIFICATION_MATERIAL_MAX_BYTES,
  VERIFICATION_MATERIAL_MAX_COUNT,
  assertVerificationMaterialKeyScope,
  buildMaterialContentDisposition,
  buildVerificationMaterialDownloadName,
  detectVerificationMaterialContentType,
  normalizeVerificationMaterialUpload,
  type UploadedVerificationMaterialFile,
} from './verification-material';
import { VerificationMaterialStorageService } from './verification-material-storage.service';

interface VerificationScope {
  appId?: string;
  tenantId?: string;
}

@Injectable()
export class VerificationService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly audit?: AuditService,
    @Optional()
    private readonly materialStorage?: VerificationMaterialStorageService,
  ) {}

  async list(
    query: ListTenantVerificationsDto,
    context?: TenantContext,
  ) {
    const { skip, take } = buildPagination(query);
    const page = Number(query.page ?? 1);
    const pageSize = Number(query.pageSize ?? 20);
    const scope = this.resolveListScope(query, context);
    const search = query.search?.trim();
    const baseWhere: Prisma.TenantVerificationWhereInput = omitUndefined({
      appId: scope.appId,
      tenantId: scope.tenantId,
      verificationType: query.verificationType,
      ...(search
        ? {
            OR: [
              { legalName: { contains: search, mode: 'insensitive' } },
              { registrationNo: { contains: search, mode: 'insensitive' } },
              { contactName: { contains: search, mode: 'insensitive' } },
              { contactEmail: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    });
    const where: Prisma.TenantVerificationWhereInput = omitUndefined({
      ...baseWhere,
      status: query.status as TenantVerificationStatus | undefined,
    });
    const [rows, total, grouped] = await Promise.all([
      this.prisma.tenantVerification.findMany({
        where,
        skip,
        take,
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.tenantVerification.count({ where }),
      this.prisma.tenantVerification.groupBy({
        by: ['status'],
        where: baseWhere,
        _count: { _all: true },
      }),
    ]);
    const tenantIds = [...new Set(rows.map(({ tenantId }) => tenantId))];
    const tenants = tenantIds.length
      ? await this.prisma.tenant.findMany({
          where: { id: { in: tenantIds } },
          select: { id: true, name: true, status: true, deletedAt: true },
        })
      : [];
    const tenantMap = new Map(tenants.map((tenant) => [tenant.id, tenant]));
    const counts = {
      all: grouped.reduce((sum, row) => sum + row._count._all, 0),
      pending: 0,
      approved: 0,
      rejected: 0,
      withdrawn: 0,
    };
    for (const row of grouped) {
      counts[row.status] = row._count._all;
    }
    return {
      items: rows.map((row) => ({
        ...this.view(row),
        tenant: tenantMap.get(row.tenantId) ?? null,
      })),
      page,
      pageSize,
      total,
      hasMore: skip + rows.length < total,
      counts,
    };
  }

  async get(id: string, context?: TenantContext) {
    const row = await this.findAccessible(id, context);
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: row.tenantId },
      select: { id: true, name: true, status: true, deletedAt: true },
    });
    return {
      ...this.view(row),
      tenant,
      canReview: this.canReview(context),
      canEdit: row.status === 'pending' && this.canEdit(context),
    };
  }

  async uploadMaterial(
    file: UploadedVerificationMaterialFile | undefined,
    dto: UploadVerificationMaterialDto,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const tenant = await this.resolveSubmitTenant(dto.tenantId, context);
    if (!this.materialStorage) {
      throw new ServiceUnavailableException({
        code: 'VERIFICATION_STORAGE_UNAVAILABLE',
        message: 'Verification material storage is unavailable',
      });
    }
    const normalized = normalizeVerificationMaterialUpload(file, {
      displayName: dto.name,
    });
    const stored = await this.materialStorage.upload({
      appId: tenant.appId,
      tenantId: tenant.id,
      file: normalized,
    });
    try {
      await this.audit?.write({
        appId: tenant.appId,
        tenantId: tenant.id,
        userId: user.sub,
        action: 'tenant.verification.material.upload',
        resource: 'tenant_verification_material',
        after: {
          fileName: normalized.fileName,
          contentType: normalized.contentType,
          sizeBytes: normalized.sizeBytes,
          hash: normalized.hash,
        },
      });
    } catch (error) {
      await this.materialStorage.delete(stored.objectKey).catch(() => undefined);
      throw error;
    }
    return {
      name: normalized.fileName,
      objectKey: stored.objectKey,
      contentType: normalized.contentType,
      sizeBytes: normalized.sizeBytes,
      hash: normalized.hash,
    };
  }

  async getMaterialContent(
    id: string,
    materialIndex: number,
    context?: TenantContext,
    download = false,
  ) {
    const row = await this.findAccessible(id, context);
    if (!Number.isInteger(materialIndex) || materialIndex < 0) {
      throw new BadRequestException({
        code: 'VERIFICATION_MATERIAL_INDEX_INVALID',
        message: 'Verification material index is invalid',
      });
    }
    const materials = Array.isArray(row.materials) ? row.materials : [];
    const raw = materials[materialIndex];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new NotFoundException('Verification material not found');
    }
    const material = raw as Record<string, unknown>;
    if (typeof material.objectKey !== 'string' || !material.objectKey.trim()) {
      throw new NotFoundException('Verification material not found');
    }
    const objectKey = assertVerificationMaterialKeyScope(
      material.objectKey,
      row,
    );
    if (!this.materialStorage) {
      throw new ServiceUnavailableException({
        code: 'VERIFICATION_STORAGE_UNAVAILABLE',
        message: 'Verification material storage is unavailable',
      });
    }
    const stored = await this.materialStorage.read(objectKey);
    if (stored.body.byteLength > VERIFICATION_MATERIAL_MAX_BYTES) {
      throw new PayloadTooLargeException({
        code: 'VERIFICATION_MATERIAL_TOO_LARGE',
        message: 'Verification material exceeds the preview limit',
      });
    }
    const contentType = detectVerificationMaterialContentType(stored.body);
    if (!contentType) {
      throw new UnsupportedMediaTypeException({
        code: 'VERIFICATION_MATERIAL_CONTENT_UNSUPPORTED',
        message: 'Verification material must be an image or PDF',
      });
    }
    const fileName = buildVerificationMaterialDownloadName(
      typeof material.name === 'string' ? material.name : undefined,
      contentType,
    );
    const disposition =
      download || contentType === 'application/pdf'
        ? 'attachment'
        : 'inline';
    return {
      body: stored.body,
      contentType,
      sizeBytes: stored.body.byteLength,
      fileName,
      disposition: buildMaterialContentDisposition(disposition, fileName),
    };
  }

  async submit(
    dto: SubmitTenantVerificationDto,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const tenant = await this.resolveSubmitTenant(dto.tenantId, context);
    const pending = await this.prisma.tenantVerification.findFirst({
      where: {
        appId: tenant.appId,
        tenantId: tenant.id,
        status: 'pending',
      },
      select: { id: true },
    });
    if (pending) {
      throw new ConflictException({
        code: 'VERIFICATION_ALREADY_PENDING',
        message: 'This tenant already has a pending verification',
      });
    }
    const row = await this.prisma.tenantVerification.create({
      data: {
        appId: tenant.appId,
        tenantId: tenant.id,
        verificationType: dto.verificationType ?? 'company',
        legalName: dto.legalName.trim(),
        registrationNo: this.clean(dto.registrationNo),
        contactName: this.clean(dto.contactName),
        contactPhone: this.clean(dto.contactPhone),
        contactEmail: this.clean(dto.contactEmail),
        materials: dto.materials
          ? this.toMaterialJson(dto.materials, {
              appId: tenant.appId,
              tenantId: tenant.id,
            })
          : undefined,
        submittedBy: user.sub,
      },
    });
    await this.writeAudit(user, row, 'tenant.verification.submit', {
      tenantName: tenant.name,
      verificationType: row.verificationType,
      status: row.status,
      materialCount: dto.materials?.length ?? 0,
    });
    return this.view(row);
  }

  async update(
    id: string,
    dto: UpdateTenantVerificationDto,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const current = await this.findAccessible(id, context);
    if (current.status !== 'pending') {
      throw new BadRequestException('Only pending verifications can be edited');
    }
    if (!this.canEdit(context)) {
      throw new ForbiddenException('Tenant verification is edited by the submitting tenant');
    }
    const row = await this.prisma.tenantVerification.update({
      where: { id },
      data: omitUndefined({
        verificationType: dto.verificationType,
        legalName: dto.legalName?.trim(),
        registrationNo:
          dto.registrationNo === undefined
            ? undefined
            : this.clean(dto.registrationNo),
        contactName:
          dto.contactName === undefined ? undefined : this.clean(dto.contactName),
        contactPhone:
          dto.contactPhone === undefined
            ? undefined
            : this.clean(dto.contactPhone),
        contactEmail:
          dto.contactEmail === undefined
            ? undefined
            : this.clean(dto.contactEmail),
        materials:
          dto.materials === undefined
            ? undefined
            : this.toMaterialJson(dto.materials, {
                appId: current.appId,
                tenantId: current.tenantId,
              }),
      }),
    });
    await this.writeAudit(user, row, 'tenant.verification.update', {
      previousStatus: current.status,
      status: row.status,
      verificationType: row.verificationType,
    });
    return this.view(row);
  }

  async approve(
    id: string,
    note: string | undefined,
    user: RequestUser,
    context?: TenantContext,
  ) {
    this.requireReviewer(context);
    return this.review(id, 'approved', note, user, context);
  }

  async reject(
    id: string,
    note: string,
    user: RequestUser,
    context?: TenantContext,
  ) {
    this.requireReviewer(context);
    return this.review(id, 'rejected', note, user, context);
  }

  async withdraw(
    id: string,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const current = await this.findAccessible(id, context);
    if (current.status !== 'pending') {
      throw new BadRequestException('Only pending verifications can be withdrawn');
    }
    if (!context?.isSuperAdmin && this.canReview(context)) {
      throw new ForbiddenException('Use reject for a platform review');
    }
    const row = await this.prisma.tenantVerification.update({
      where: { id },
      data: {
        status: 'withdrawn',
        reviewedBy: user.sub,
        reviewedAt: new Date(),
        reviewNote: 'Withdrawn by tenant',
      },
    });
    await this.writeAudit(user, row, 'tenant.verification.withdraw', {
      previousStatus: current.status,
      status: row.status,
    });
    return this.view(row);
  }

  private async review(
    id: string,
    status: 'approved' | 'rejected',
    note: string | undefined,
    user: RequestUser,
    context?: TenantContext,
  ) {
    const current = await this.findAccessible(id, context);
    if (current.status !== 'pending') {
      throw new BadRequestException('Only pending verifications can be reviewed');
    }
    const updated = await this.prisma.tenantVerification.updateMany({
      where: { id, status: 'pending' },
      data: {
        status,
        reviewedBy: user.sub,
        reviewedAt: new Date(),
        reviewNote: this.clean(note),
      },
    });
    if (updated.count !== 1) {
      throw new ConflictException('Verification was already reviewed');
    }
    const row = await this.prisma.tenantVerification.findUniqueOrThrow({
      where: { id },
    });
    await this.writeAudit(
      user,
      row,
      `tenant.verification.${status === 'approved' ? 'approve' : 'reject'}`,
      {
        previousStatus: current.status,
        status: row.status,
        notePresent: Boolean(note),
      },
    );
    return this.view(row);
  }

  private resolveListScope(
    query: ListTenantVerificationsDto,
    context?: TenantContext,
  ): VerificationScope {
    if (context?.isSuperAdmin) {
      return {
        appId: query.appId,
        tenantId: query.tenantId,
      };
    }
    if (!context?.appId) {
      throw new ForbiddenException('Tenant context is required');
    }
    if (query.appId && query.appId !== context.appId) {
      throw new ForbiddenException('Verification is outside the current app');
    }
    if (context.tenantId) {
      if (query.tenantId && query.tenantId !== context.tenantId) {
        throw new ForbiddenException('Verification is outside the current tenant');
      }
      return { appId: context.appId, tenantId: context.tenantId };
    }
    if (!context.isPlatform && !context.isAppScope) {
      throw new ForbiddenException('Tenant context is required');
    }
    return { appId: context.appId, tenantId: query.tenantId };
  }

  private async resolveSubmitTenant(
    requestedTenantId: string | undefined,
    context?: TenantContext,
  ) {
    if (!context || (!context.appId && !context.isSuperAdmin)) {
      throw new ForbiddenException('Tenant context is required');
    }
    const tenantId = context?.tenantId ?? requestedTenantId;
    if (!tenantId) {
      throw new BadRequestException('tenantId is required');
    }
    if (
      !context?.isSuperAdmin &&
      context?.tenantId &&
      requestedTenantId &&
      requestedTenantId !== context.tenantId
    ) {
      throw new ForbiddenException('Tenant verification is outside the current tenant');
    }
    if (
      !context?.isSuperAdmin &&
      !context?.isPlatform &&
      !context?.isAppScope &&
      !context?.tenantId
    ) {
      throw new ForbiddenException('Tenant context is required');
    }
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: {
        id: true,
        appId: true,
        name: true,
        status: true,
        deletedAt: true,
      },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant not found');
    }
    if (!context.isSuperAdmin && tenant.appId !== context.appId) {
      throw new ForbiddenException('Tenant verification is outside the current app');
    }
    if (tenant.deletedAt || tenant.status === 'disabled' || tenant.status === 'expired') {
      throw new BadRequestException('Tenant is not eligible for verification');
    }
    return tenant;
  }

  private async findAccessible(id: string, context?: TenantContext) {
    const row = await this.prisma.tenantVerification.findUnique({ where: { id } });
    if (!row) {
      throw new NotFoundException('Tenant verification not found');
    }
    if (context?.isSuperAdmin) return row;
    if (!context?.appId || row.appId !== context.appId) {
      throw new ForbiddenException('Tenant verification is outside the current app');
    }
    if (
      !context.isPlatform &&
      !context.isAppScope &&
      (!context.tenantId || row.tenantId !== context.tenantId)
    ) {
      throw new ForbiddenException('Tenant verification is outside the current tenant');
    }
    if (context.tenantId && row.tenantId !== context.tenantId) {
      throw new ForbiddenException('Tenant verification is outside the current tenant');
    }
    return row;
  }

  private canReview(context?: TenantContext) {
    return Boolean(
      context?.isSuperAdmin || context?.isPlatform || context?.isAppScope,
    );
  }

  private canEdit(context?: TenantContext) {
    return Boolean(
      context?.isSuperAdmin ||
        (!context?.isPlatform && !context?.isAppScope && context?.tenantId),
    );
  }

  private requireReviewer(context?: TenantContext) {
    if (!this.canReview(context)) {
      throw new ForbiddenException('Platform or app scope is required to review verification');
    }
  }

  private clean(value: string | undefined | null) {
    const cleaned = value?.trim();
    return cleaned || null;
  }

  private toMaterialJson(
    materials: Array<{
      name: string;
      objectKey: string;
      contentType?: string;
      sizeBytes?: number;
      hash?: string;
    }>,
    scope: { appId: string; tenantId: string },
  ): Prisma.InputJsonValue {
    if (materials.length > VERIFICATION_MATERIAL_MAX_COUNT) {
      throw new BadRequestException({
        code: 'VERIFICATION_MATERIAL_COUNT_EXCEEDED',
        message: `At most ${VERIFICATION_MATERIAL_MAX_COUNT} verification materials are allowed`,
      });
    }
    return materials.map((material) => {
      const name = material.name.trim();
      if (!name) {
        throw new BadRequestException({
          code: 'VERIFICATION_MATERIAL_NAME_INVALID',
          message: 'Verification material name is invalid',
        });
      }
      const objectKey = assertVerificationMaterialKeyScope(
        material.objectKey,
        scope,
      );
      const entry: Record<string, unknown> = {
        name,
        objectKey,
        contentType: material.contentType?.trim() || null,
        sizeBytes: material.sizeBytes ?? null,
      };
      const hash = material.hash?.trim();
      if (hash) entry.hash = hash;
      return entry;
    }) as Prisma.InputJsonValue;
  }

  private view<T extends { materials: Prisma.JsonValue | null }>(row: T) {
    return {
      ...row,
      materials: Array.isArray(row.materials) ? row.materials : [],
    };
  }

  private async writeAudit(
    user: RequestUser,
    row: { id: string; appId: string; tenantId: string },
    action: string,
    after: Record<string, unknown>,
  ) {
    await this.audit?.write({
      appId: row.appId,
      tenantId: row.tenantId,
      userId: user.sub,
      action,
      resource: 'tenant_verification',
      resourceId: row.id,
      after,
    });
  }
}
