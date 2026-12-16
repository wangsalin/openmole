import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Webhook, WebhookDelivery } from '@prisma/client';
import { createHmac } from 'crypto';
import { assertAllowedSecretRef } from '../../common/secret-ref-policy';
import { PrismaService } from '../prisma/prisma.service';
import { ALLOWED_WEBHOOK_EVENTS } from './webhook-events';
import {
  postPublicWebhook,
  safeWebhookErrorMessage,
} from './webhook-outbound';

interface DispatchWebhookInput {
  appId: string;
  tenantId?: string | null;
  eventType: string;
  payload: Record<string, unknown>;
}

@Injectable()
export class WebhookDeliveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async dispatch(input: DispatchWebhookInput) {
    if (!ALLOWED_WEBHOOK_EVENTS.includes(input.eventType)) {
      return [];
    }

    const webhooks = await this.prisma.webhook.findMany({
      where: {
        appId: input.appId,
        status: 'active',
        events: { has: input.eventType },
        OR: [{ tenantId: input.tenantId ?? null }, { tenantId: null }],
      },
      orderBy: { createdAt: 'asc' },
    });

    const deliveries: WebhookDelivery[] = [];
    for (const webhook of webhooks) {
      const delivery = await this.prisma.webhookDelivery.create({
        data: {
          webhookId: webhook.id,
          eventType: input.eventType,
          payload: input.payload as never,
          status: 'pending',
        },
      });
      deliveries.push(await this.deliver(webhook, delivery));
    }
    return deliveries;
  }

  async retry(webhookId: string, deliveryId: string) {
    const [webhook, delivery] = await Promise.all([
      this.prisma.webhook.findUnique({ where: { id: webhookId } }),
      this.prisma.webhookDelivery.findUnique({ where: { id: deliveryId } }),
    ]);
    if (!webhook) throw new NotFoundException('Webhook not found');
    if (webhook.status !== 'active') {
      throw new BadRequestException(
        'Only active webhooks can deliver events',
      );
    }
    if (!delivery || delivery.webhookId !== webhookId) {
      throw new NotFoundException('Webhook delivery not found');
    }
    return this.deliver(webhook, delivery);
  }

  async test(webhookId: string) {
    const webhook = await this.prisma.webhook.findUnique({
      where: { id: webhookId },
    });
    if (!webhook) throw new NotFoundException('Webhook not found');
    if (webhook.status === 'archived') {
      throw new BadRequestException('Archived webhooks cannot be tested');
    }
    const delivery = await this.prisma.webhookDelivery.create({
      data: {
        webhookId: webhook.id,
        eventType: 'webhook.test',
        payload: {
          test: true,
          message: 'OpenMole webhook delivery test',
          webhookId: webhook.id,
          sentAt: new Date().toISOString(),
        },
        status: 'pending',
      },
    });
    return this.deliver(webhook, delivery);
  }

  private async deliver(webhook: Webhook, delivery: WebhookDelivery) {
    try {
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const body = JSON.stringify({
        id: delivery.id,
        eventType: delivery.eventType,
        createdAt: delivery.createdAt,
        payload: delivery.payload,
      });
      const secret = this.resolveSecret(webhook.secretRef);
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        'x-webhook-id': webhook.id,
        'x-webhook-delivery': delivery.id,
        'x-webhook-event': delivery.eventType,
        'x-webhook-timestamp': timestamp,
      };
      if (secret) {
        headers['x-webhook-signature'] = this.sign(secret, timestamp, body);
      }
      if (
        webhook.previousSecretRef &&
        webhook.previousSecretExpiresAt &&
        webhook.previousSecretExpiresAt.getTime() > Date.now()
      ) {
        const previousSecret = this.resolveSecret(webhook.previousSecretRef);
        if (previousSecret) {
          headers['x-webhook-signature-previous'] = this.sign(
            previousSecret,
            timestamp,
            body,
          );
        }
      }
      const result = await postPublicWebhook(webhook.url, {
        method: 'POST',
        headers,
        body,
      });
      return this.prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: result.ok ? 'succeeded' : 'failed',
          attemptCount: { increment: 1 },
          responseStatus: result.status,
          responseBody: result.body,
          nextRetryAt: result.ok ? null : this.nextRetryAt(),
        },
      });
    } catch (error) {
      return this.prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: 'failed',
          attemptCount: { increment: 1 },
          responseBody: safeWebhookErrorMessage(error),
          nextRetryAt: this.nextRetryAt(),
        },
      });
    }
  }

  private resolveSecret(secretRef?: string | null) {
    const key = assertAllowedSecretRef(secretRef, 'webhook');
    if (!key) return undefined;
    const secret = this.config.get<string>(key) ?? process.env[key];
    if (!secret) {
      throw new ServiceUnavailableException({
        code: 'WEBHOOK_SECRET_MISSING',
        message: `Webhook secret reference ${key} is not configured`,
      });
    }
    return secret;
  }

  private sign(secret: string, timestamp: string, body: string) {
    return `sha256=${createHmac('sha256', secret)
      .update(`${timestamp}.${body}`)
      .digest('hex')}`;
  }

  private nextRetryAt() {
    return new Date(Date.now() + 5 * 60 * 1000);
  }
}
