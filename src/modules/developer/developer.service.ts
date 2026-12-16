import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Webhook, WebhookDelivery } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';
import { buildPagination, omitUndefined } from '../../common/prisma-list';
import { assertAllowedSecretRef } from '../../common/secret-ref-policy';
import {
  assertTenantScopedAccess,
  requireTenantWriteScope,
  tenantScopedQuery,
} from '../../common/tenant-scope';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  ALLOWED_API_KEY_SCOPES,
  API_KEY_SCOPE_CATALOG,
} from './api-key-scopes';
import {
  CreateApiKeyDto,
  CreateWebhookDto,
  DeleteWebhookDto,
  ListApiKeysDto,
  ListWebhookDeliveriesDto,
  ListWebhooksDto,
  RotateApiKeyDto,
  RotateWebhookSecretDto,
  UpdateWebhookDto,
} from './dto/developer.dto';
import { WebhookDeliveryService } from './webhook-delivery.service';
import { assertPublicWebhookUrl } from './webhook-outbound';
import { WEBHOOK_EVENT_CATALOG } from './webhook-events';

@Injectable()
export class DeveloperService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly webhookDelivery: WebhookDeliveryService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async apiKeys(query: ListApiKeysDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const scope = tenantScopedQuery(query, tenantContext);
    const where = omitUndefined({
      appId: scope.appId,
      tenantId: scope.tenantId,
      status: query.status,
    });
    const [items, total] = await Promise.all([
      this.prisma.apiKey.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          appId: true,
          tenantId: true,
          name: true,
          keyPrefix: true,
          scopes: true,
          expiresAt: true,
          lastUsedAt: true,
          status: true,
          createdBy: true,
          rotatedFromId: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.apiKey.count({ where }),
    ]);
    return {
      items,
      page,
      pageSize,
      total,
      hasMore: skip + items.length < total,
    };
  }

  async createApiKey(
    body: CreateApiKeyDto,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const scope = this.resolveTenantWriteBody(body, tenantContext);
    await this.ensureAppTenant(scope.appId, scope.tenantId);
    this.assertAllowedScopes(body.scopes);
    if (body.expiresAt && body.expiresAt <= new Date()) {
      throw new BadRequestException('API key expiration must be in the future');
    }

    const { rawKey, keyPrefix, keyHash } = await this.createKeyMaterial();
    const apiKey = await this.prisma.apiKey.create({
      data: {
        appId: scope.appId,
        tenantId: scope.tenantId,
        name: body.name,
        expiresAt: body.expiresAt,
        keyHash,
        keyPrefix,
        scopes: body.scopes,
        createdBy: tenantContext?.userId,
      } as never,
      select: {
        id: true,
        appId: true,
        tenantId: true,
        name: true,
        keyPrefix: true,
        scopes: true,
        expiresAt: true,
        status: true,
        createdBy: true,
        rotatedFromId: true,
        createdAt: true,
      },
    });
    await this.writeAudit(
      'developer.api_key.create',
      'api-key',
      apiKey.id,
      tenantContext,
      request,
      undefined,
      {
        appId: apiKey.appId,
        tenantId: apiKey.tenantId,
        name: apiKey.name,
        keyPrefix: apiKey.keyPrefix,
        scopes: apiKey.scopes,
        expiresAt: apiKey.expiresAt,
      },
    );
    return { ...apiKey, apiKey: rawKey };
  }

  async rotateApiKey(
    id: string,
    body: RotateApiKeyDto,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const current = await this.prisma.apiKey.findUnique({
      where: { id },
      select: {
        id: true,
        appId: true,
        tenantId: true,
        name: true,
        keyPrefix: true,
        scopes: true,
        expiresAt: true,
        status: true,
      },
    });
    if (!current) throw new NotFoundException('API key not found');
    assertTenantScopedAccess(
      current,
      tenantContext,
      'API key is outside tenant context',
    );
    if (current.status !== 'active') {
      throw new BadRequestException('Only active API keys can be rotated');
    }
    if (current.expiresAt && current.expiresAt <= new Date()) {
      throw new BadRequestException('Expired API keys cannot be rotated');
    }
    const scopes = body.scopes ?? current.scopes;
    this.assertAllowedScopes(scopes);
    const expiresAt = body.expiresAt ?? current.expiresAt ?? undefined;
    if (expiresAt && expiresAt <= new Date()) {
      throw new BadRequestException('API key expiration must be in the future');
    }
    const overlapSeconds = body.overlapSeconds ?? 3_600;
    const retireAt = new Date(Date.now() + overlapSeconds * 1_000);
    const material = await this.createKeyMaterial();
    const result = await this.prisma.$transaction(async (transaction) => {
      const apiKey = await transaction.apiKey.create({
        data: {
          appId: current.appId,
          tenantId: current.tenantId,
          name: body.name?.trim() || current.name,
          expiresAt,
          keyHash: material.keyHash,
          keyPrefix: material.keyPrefix,
          scopes,
          createdBy: tenantContext?.userId,
          rotatedFromId: current.id,
        } as never,
        select: {
          id: true,
          appId: true,
          tenantId: true,
          name: true,
          keyPrefix: true,
          scopes: true,
          expiresAt: true,
          status: true,
          createdBy: true,
          rotatedFromId: true,
          createdAt: true,
        },
      });
      const previous = await transaction.apiKey.update({
        where: { id: current.id },
        data:
          overlapSeconds > 0
            ? {
                expiresAt:
                  current.expiresAt && current.expiresAt < retireAt
                    ? current.expiresAt
                    : retireAt,
              }
            : {
                expiresAt: new Date(),
                status: 'disabled',
              },
        select: {
          id: true,
          name: true,
          keyPrefix: true,
          expiresAt: true,
          status: true,
        },
      });
      return { key: apiKey, previous };
    });
    await this.writeAudit(
      'developer.api_key.rotate',
      'api-key',
      result.key.id,
      tenantContext,
      request,
      {
        id: current.id,
        name: current.name,
        keyPrefix: current.keyPrefix,
        expiresAt: current.expiresAt,
      },
      {
        id: result.key.id,
        name: result.key.name,
        keyPrefix: result.key.keyPrefix,
        expiresAt: result.key.expiresAt,
        previousKeyRetiresAt: result.previous.expiresAt,
        overlapSeconds,
      },
    );
    return { ...result, apiKey: material.rawKey };
  }

  async disableApiKey(
    id: string,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const apiKey = await this.prisma.apiKey.findUnique({
      where: { id },
      select: {
        id: true,
        appId: true,
        tenantId: true,
        name: true,
        keyPrefix: true,
        scopes: true,
        expiresAt: true,
        lastUsedAt: true,
        status: true,
        createdBy: true,
        rotatedFromId: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!apiKey) throw new NotFoundException('API key not found');
    assertTenantScopedAccess(apiKey, tenantContext, 'API key is outside tenant context');
    if (apiKey.status === 'disabled') return apiKey;
    const disabled = await this.prisma.apiKey.update({
      where: { id },
      data: { status: 'disabled' },
      select: {
        id: true,
        appId: true,
        tenantId: true,
        name: true,
        keyPrefix: true,
        scopes: true,
        expiresAt: true,
        lastUsedAt: true,
        status: true,
        createdBy: true,
        rotatedFromId: true,
        createdAt: true,
      },
    });
    await this.writeAudit(
      'developer.api_key.disable',
      'api-key',
      disabled.id,
      tenantContext,
      request,
      { status: apiKey.status },
      { status: disabled.status },
    );
    await this.webhookDelivery.dispatch({
      appId: disabled.appId,
      tenantId: disabled.tenantId,
      eventType: 'api_key.disabled',
      payload: {
        apiKeyId: disabled.id,
        keyPrefix: disabled.keyPrefix,
        name: disabled.name,
        scopes: disabled.scopes,
      },
    });
    return disabled;
  }

  async webhooks(query: ListWebhooksDto, tenantContext?: TenantContext) {
    const { skip, take } = buildPagination(query);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const scope = tenantScopedQuery(query, tenantContext);
    const where = omitUndefined({
      appId: scope.appId,
      tenantId: scope.tenantId,
      status: query.status,
    });
    const [items, total] = await Promise.all([
      this.prisma.webhook.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.webhook.count({ where }),
    ]);
    return {
      items: items.map((webhook) => this.presentWebhook(webhook)),
      page,
      pageSize,
      total,
      hasMore: skip + items.length < total,
    };
  }

  async createWebhook(
    body: CreateWebhookDto,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const scope = this.resolveTenantWriteBody(body, tenantContext);
    const secretRef = assertAllowedSecretRef(body.secretRef, 'webhook');
    await this.ensureAppTenant(scope.appId, scope.tenantId);
    const url = await assertPublicWebhookUrl(body.url);
    const webhook = await this.prisma.webhook.create({
      data: {
        appId: scope.appId,
        tenantId: scope.tenantId,
        name: body.name,
        url,
        secretRef: secretRef ?? null,
        events: body.events,
      } as never,
    });
    await this.writeAudit(
      'developer.webhook.create',
      'webhook',
      webhook.id,
      tenantContext,
      request,
      undefined,
      {
        appId: webhook.appId,
        tenantId: webhook.tenantId,
        name: webhook.name,
        url: webhook.url,
        events: webhook.events,
        secretConfigured: Boolean(webhook.secretRef),
      },
    );
    return this.presentWebhook(webhook);
  }

  async updateWebhook(
    webhookId: string,
    body: UpdateWebhookDto,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const current = await this.findWebhookForScope(webhookId, tenantContext);
    if (current.status === 'archived') {
      throw new BadRequestException('Archived webhooks cannot be edited');
    }
    const data: Record<string, unknown> = {};
    if (body.name !== undefined) data.name = body.name.trim();
    if (body.url !== undefined) {
      data.url = await assertPublicWebhookUrl(body.url);
    }
    if ('secretRef' in body) {
      data.secretRef =
        assertAllowedSecretRef(body.secretRef, 'webhook') ?? null;
      data.previousSecretRef = null;
      data.previousSecretExpiresAt = null;
    }
    if (body.events !== undefined) data.events = body.events;
    if (body.status !== undefined) data.status = body.status;
    const updated = await this.prisma.webhook.update({
      where: { id: current.id },
      data: data as never,
    });
    await this.writeAudit(
      'developer.webhook.update',
      'webhook',
      updated.id,
      tenantContext,
      request,
      this.webhookAuditSnapshot(current),
      this.webhookAuditSnapshot(updated),
    );
    return this.presentWebhook(updated);
  }

  async archiveWebhook(
    webhookId: string,
    body: DeleteWebhookDto,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const current = await this.findWebhookForScope(webhookId, tenantContext);
    if (current.status === 'archived') {
      return {
        idempotent: true,
        webhook: this.presentWebhook(current),
      };
    }
    const archived = await this.prisma.webhook.update({
      where: { id: current.id },
      data: {
        status: 'archived',
        previousSecretRef: null,
        previousSecretExpiresAt: null,
      },
    });
    await this.writeAudit(
      'developer.webhook.delete',
      'webhook',
      archived.id,
      tenantContext,
      request,
      this.webhookAuditSnapshot(current),
      {
        ...this.webhookAuditSnapshot(archived),
        reason: body.reason.trim(),
      },
    );
    return {
      idempotent: false,
      webhook: this.presentWebhook(archived),
    };
  }

  async testWebhook(
    webhookId: string,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const webhook = await this.findWebhookForScope(webhookId, tenantContext);
    const delivery = await this.webhookDelivery.test(webhook.id);
    await this.writeAudit(
      'developer.webhook.test',
      'webhook',
      webhook.id,
      tenantContext,
      request,
      undefined,
      {
        deliveryId: delivery.id,
        status: delivery.status,
        responseStatus: delivery.responseStatus,
      },
    );
    return this.presentDelivery(delivery);
  }

  async rotateWebhookSecret(
    webhookId: string,
    body: RotateWebhookSecretDto,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const current = await this.findWebhookForScope(webhookId, tenantContext);
    if (current.status === 'archived') {
      throw new BadRequestException('Archived webhooks cannot rotate secrets');
    }
    if (!current.secretRef) {
      throw new BadRequestException(
        'Configure a webhook secret before rotating it',
      );
    }
    const nextSecretRef = assertAllowedSecretRef(body.secretRef, 'webhook');
    if (!nextSecretRef) {
      throw new BadRequestException('A webhook secret reference is required');
    }
    if (nextSecretRef === current.secretRef) {
      throw new BadRequestException(
        'The new secret reference must differ from the current reference',
      );
    }
    const overlapSeconds = body.overlapSeconds ?? 3_600;
    const previousSecretExpiresAt = new Date(
      Date.now() + overlapSeconds * 1_000,
    );
    const updated = await this.prisma.webhook.update({
      where: { id: current.id },
      data: {
        secretRef: nextSecretRef,
        previousSecretRef:
          overlapSeconds > 0 ? current.secretRef : null,
        previousSecretExpiresAt:
          overlapSeconds > 0 ? previousSecretExpiresAt : null,
      },
    });
    await this.writeAudit(
      'developer.webhook.secret.rotate',
      'webhook',
      updated.id,
      tenantContext,
      request,
      {
        secretConfigured: Boolean(current.secretRef),
        previousSecretExpiresAt: current.previousSecretExpiresAt,
      },
      {
        secretConfigured: Boolean(updated.secretRef),
        previousSecretConfigured: Boolean(updated.previousSecretRef),
        previousSecretExpiresAt: updated.previousSecretExpiresAt,
        overlapSeconds,
      },
    );
    return this.presentWebhook(updated);
  }

  async deliveries(
    webhookId: string,
    query: ListWebhookDeliveriesDto,
    tenantContext?: TenantContext,
  ) {
    const webhook = await this.findWebhookForScope(webhookId, tenantContext);
    const { skip, take } = buildPagination(query);
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const where = omitUndefined({
      webhookId: webhook.id,
      status: query.status,
      eventType: query.eventType,
    });
    const [items, total] = await Promise.all([
      this.prisma.webhookDelivery.findMany({
        where,
        skip,
        take,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      this.prisma.webhookDelivery.count({ where }),
    ]);
    return {
      items: items.map((delivery) => this.presentDelivery(delivery)),
      page,
      pageSize,
      total,
      hasMore: skip + items.length < total,
    };
  }

  async deliveryDetail(
    webhookId: string,
    deliveryId: string,
    tenantContext?: TenantContext,
  ) {
    const webhook = await this.findWebhookForScope(webhookId, tenantContext);
    const delivery = await this.prisma.webhookDelivery.findUnique({
      where: { id: deliveryId },
    });
    if (!delivery || delivery.webhookId !== webhook.id) {
      throw new NotFoundException('Webhook delivery not found');
    }
    return this.presentDelivery(delivery);
  }

  async retryDelivery(
    webhookId: string,
    deliveryId: string,
    tenantContext?: TenantContext,
    request?: AuthenticatedRequest,
  ) {
    const webhook = await this.findWebhookForScope(webhookId, tenantContext);
    const delivery = await this.webhookDelivery.retry(webhook.id, deliveryId);
    await this.writeAudit(
      'developer.webhook.delivery.retry',
      'webhook-delivery',
      delivery.id,
      tenantContext,
      request,
      undefined,
      {
        webhookId: webhook.id,
        status: delivery.status,
        attemptCount: delivery.attemptCount,
        responseStatus: delivery.responseStatus,
      },
    );
    return this.presentDelivery(delivery);
  }

  catalog() {
    return {
      events: WEBHOOK_EVENT_CATALOG,
      apiKeyScopes: API_KEY_SCOPE_CATALOG,
    };
  }

  private async createKeyMaterial() {
    const rawKey = `sk_${randomBytes(24).toString('hex')}`;
    return {
      rawKey,
      keyPrefix: rawKey.slice(0, 10),
      keyHash: await bcrypt.hash(rawKey, 12),
    };
  }

  private presentWebhook(webhook: Webhook) {
    const {
      secretRef,
      previousSecretRef,
      previousSecretExpiresAt,
      ...safe
    } = webhook;
    const previousSecretActive = Boolean(
      previousSecretRef &&
        previousSecretExpiresAt &&
        previousSecretExpiresAt.getTime() > Date.now(),
    );
    return {
      ...safe,
      secretConfigured: Boolean(secretRef),
      previousSecretConfigured: previousSecretActive,
      previousSecretExpiresAt: previousSecretActive
        ? previousSecretExpiresAt
        : null,
    };
  }

  private webhookAuditSnapshot(webhook: Webhook) {
    return {
      appId: webhook.appId,
      tenantId: webhook.tenantId,
      name: webhook.name,
      url: webhook.url,
      events: webhook.events,
      status: webhook.status,
      secretConfigured: Boolean(webhook.secretRef),
      previousSecretConfigured: Boolean(webhook.previousSecretRef),
      previousSecretExpiresAt: webhook.previousSecretExpiresAt,
    };
  }

  private presentDelivery(delivery: WebhookDelivery) {
    return {
      ...delivery,
      responseBody:
        delivery.responseBody === null
          ? null
          : delivery.responseBody.slice(0, 4_000),
    };
  }

  private async writeAudit(
    action: string,
    resource: string,
    resourceId: string,
    tenantContext: TenantContext | undefined,
    request: AuthenticatedRequest | undefined,
    before: Record<string, unknown> | undefined,
    after: Record<string, unknown>,
  ) {
    if (!this.audit) return;
    await this.audit
      .write({
        userId: tenantContext?.userId,
        appId: tenantContext?.appId,
        tenantId: tenantContext?.tenantId,
        action,
        resource,
        resourceId,
        ip: request?.ip,
        userAgent: request?.get?.('user-agent'),
        before,
        after,
      })
      .catch(() => undefined);
  }

  private resolveTenantWriteBody(
    body: { appId: string; tenantId: string },
    tenantContext?: TenantContext,
  ) {
    if (tenantContext?.isSuperAdmin) {
      return { appId: body.appId, tenantId: body.tenantId };
    }
    return requireTenantWriteScope(tenantContext);
  }

  private async findWebhookForScope(
    webhookId: string,
    tenantContext?: TenantContext,
  ) {
    const webhook = await this.prisma.webhook.findUnique({ where: { id: webhookId } });
    if (!webhook) throw new NotFoundException('Webhook not found');
    assertTenantScopedAccess(webhook, tenantContext, 'Webhook is outside tenant context');
    return webhook;
  }

  private async ensureAppTenant(appId: string, tenantId: string) {
    const [app, tenant] = await Promise.all([
      this.prisma.app.findUnique({ where: { id: appId } }),
      this.prisma.tenant.findUnique({ where: { id: tenantId } }),
    ]);
    if (!app) throw new BadRequestException('App not found');
    if (!tenant) throw new BadRequestException('Tenant not found');
    if (tenant.appId !== app.id) {
      throw new BadRequestException('Tenant belongs to another app');
    }
    if (tenant.status !== 'active') {
      throw new BadRequestException('Tenant is not active');
    }
  }

  private assertAllowedScopes(scopes: string[]) {
    const invalidScopes = scopes.filter(
      (scope) => !ALLOWED_API_KEY_SCOPES.includes(scope),
    );
    if (invalidScopes.length) {
      throw new BadRequestException(`Unsupported API key scopes: ${invalidScopes.join(', ')}`);
    }
  }
}
