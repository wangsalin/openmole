import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import * as nodemailer from 'nodemailer';

export const MAIL_DELIVERY = Symbol('OPENMOLE_MAIL_DELIVERY');

export type MailTransportName = 'smtp' | 'outbox' | 'disabled';

export interface OutboundMail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface MailDeliveryResult {
  id: string;
  transport: MailTransportName;
  storedPath?: string;
}

export interface MailDelivery {
  readonly transport: MailTransportName;
  assertReady(): void;
  send(message: OutboundMail): Promise<MailDeliveryResult>;
}

export interface SmtpTransporterLike {
  sendMail(
    message: Record<string, unknown>,
  ): Promise<{ messageId?: string } | undefined>;
}

interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
  connectionTimeoutMs: number;
  greetingTimeoutMs: number;
  socketTimeoutMs: number;
}

function readString(
  config: Pick<ConfigService, 'get'>,
  key: string,
): string | undefined {
  const value = config.get<string>(key);
  if (value === undefined || value === null) return undefined;
  const normalized = String(value).trim();
  return normalized || undefined;
}

function readInteger(
  config: Pick<ConfigService, 'get'>,
  key: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const raw = readString(config, key);
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(maximum, Math.max(minimum, parsed));
}

function readBoolean(
  config: Pick<ConfigService, 'get'>,
  key: string,
  fallback: boolean,
): boolean {
  const raw = readString(config, key)?.toLowerCase();
  if (!raw) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  return fallback;
}

function deliveryNotConfigured() {
  return new ServiceUnavailableException({
    code: 'EMAIL_DELIVERY_NOT_CONFIGURED',
    message: 'Email delivery is not configured',
  });
}

function deliveryFailed() {
  return new BadGatewayException({
    code: 'EMAIL_DELIVERY_FAILED',
    message: 'Email delivery failed',
  });
}

export class UnconfiguredMailDelivery implements MailDelivery {
  readonly transport = 'disabled' as const;

  assertReady(): void {
    throw deliveryNotConfigured();
  }

  async send(): Promise<MailDeliveryResult> {
    this.assertReady();
    throw deliveryNotConfigured();
  }
}

export class OutboxMailDelivery implements MailDelivery {
  readonly transport = 'outbox' as const;

  constructor(private readonly config: Pick<ConfigService, 'get'>) {}

  assertReady(): void {
    const nodeEnv = (
      readString(this.config, 'NODE_ENV') ??
      process.env.NODE_ENV ??
      'development'
    ).toLowerCase();
    if (nodeEnv === 'production') {
      throw deliveryNotConfigured();
    }
  }

  async send(message: OutboundMail): Promise<MailDeliveryResult> {
    this.assertReady();
    const directory = resolve(
      readString(this.config, 'MAIL_OUTBOX_DIR') ?? '.mail-outbox',
    );
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const id = randomUUID();
    const filename = `${Date.now()}-${id}.json`;
    const storedPath = resolve(directory, filename);
    await writeFile(
      storedPath,
      JSON.stringify(
        {
          id,
          to: message.to,
          subject: message.subject,
          text: message.text,
          html: message.html,
          createdAt: new Date().toISOString(),
        },
        null,
        2,
      ),
      { encoding: 'utf8', mode: 0o600, flag: 'wx' },
    );
    return { id, transport: 'outbox', storedPath };
  }
}

export class SmtpMailDelivery implements MailDelivery {
  readonly transport = 'smtp' as const;
  private transporter?: SmtpTransporterLike;

  constructor(
    private readonly config: Pick<ConfigService, 'get'>,
    private readonly injectedTransporter?: SmtpTransporterLike,
  ) {}

  assertReady(): void {
    this.settings();
  }

  async send(message: OutboundMail): Promise<MailDeliveryResult> {
    const settings = this.settings();
    try {
      const transporter =
        this.injectedTransporter ?? this.getTransporter(settings);
      const info = await transporter.sendMail({
        from: settings.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      return {
        id: info?.messageId || `smtp-${randomUUID()}`,
        transport: 'smtp',
      };
    } catch {
      throw deliveryFailed();
    }
  }

  private getTransporter(settings: SmtpSettings): SmtpTransporterLike {
    if (this.transporter) return this.transporter;
    const options: Record<string, unknown> = {
      host: settings.host,
      port: settings.port,
      secure: settings.secure,
      connectionTimeout: settings.connectionTimeoutMs,
      greetingTimeout: settings.greetingTimeoutMs,
      socketTimeout: settings.socketTimeoutMs,
      logger: false,
      debug: false,
      tls: {
        rejectUnauthorized: true,
      },
    };
    if (settings.user && settings.password) {
      options.auth = {
        user: settings.user,
        pass: settings.password,
      };
    }
    this.transporter = nodemailer.createTransport(options);
    return this.transporter;
  }

  private settings(): SmtpSettings {
    const host = readString(this.config, 'SMTP_HOST');
    if (!host) throw deliveryNotConfigured();

    const port = readInteger(this.config, 'SMTP_PORT', 587, 1, 65_535);
    const user = readString(this.config, 'SMTP_USER');
    const password = readString(this.config, 'SMTP_PASSWORD');
    if (Boolean(user) !== Boolean(password)) {
      throw deliveryNotConfigured();
    }

    return {
      host,
      port,
      secure: readBoolean(this.config, 'SMTP_SECURE', port === 465),
      user,
      password,
      from:
        readString(this.config, 'MAIL_FROM') ??
        'OpenMole <no-reply@openmole.local>',
      connectionTimeoutMs: readInteger(
        this.config,
        'SMTP_CONNECTION_TIMEOUT_MS',
        10_000,
        1_000,
        120_000,
      ),
      greetingTimeoutMs: readInteger(
        this.config,
        'SMTP_GREETING_TIMEOUT_MS',
        10_000,
        1_000,
        120_000,
      ),
      socketTimeoutMs: readInteger(
        this.config,
        'SMTP_SOCKET_TIMEOUT_MS',
        15_000,
        1_000,
        120_000,
      ),
    };
  }
}

export function createMailDelivery(
  config: Pick<ConfigService, 'get'>,
): MailDelivery {
  if (readString(config, 'SMTP_HOST')) {
    return new SmtpMailDelivery(config);
  }
  const nodeEnv = (
    readString(config, 'NODE_ENV') ??
    process.env.NODE_ENV ??
    'development'
  ).toLowerCase();
  if (nodeEnv === 'production') {
    return new UnconfiguredMailDelivery();
  }
  return new OutboxMailDelivery(config);
}
