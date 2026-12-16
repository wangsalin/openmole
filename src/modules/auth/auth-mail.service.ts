import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MAIL_DELIVERY,
  MailDelivery,
  OutboundMail,
} from './mail-delivery';

export interface AuthMailDeliveryResult {
  id: string;
  transport: string;
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

@Injectable()
export class AuthMailService {
  constructor(
    private readonly config: ConfigService,
    @Inject(MAIL_DELIVERY) private readonly delivery: MailDelivery,
  ) {}

  assertReady(): void {
    this.delivery.assertReady();
    this.webBaseUrl();
  }

  async sendPasswordReset(input: {
    to: string;
    token: string;
    expiresAt: Date;
  }): Promise<AuthMailDeliveryResult> {
    this.assertReady();
    const brand = this.brandName();
    const link = this.actionLink('/auth/reset-password', input.token);
    const minutes = Math.max(
      1,
      Math.ceil((input.expiresAt.getTime() - Date.now()) / 60_000),
    );
    return this.deliver({
      to: input.to,
      subject: `重置 ${brand} 管理端密码 / Reset your ${brand} password`,
      text: [
        `你正在重置 ${brand} 管理端账号（${input.to}）的密码。`,
        `此链接 ${minutes} 分钟内有效，并且只能使用一次：`,
        link,
        '',
        '如果这不是你本人的操作，请忽略本邮件，你的密码不会改变。',
        '',
        `You requested a password reset for your ${brand} admin account (${input.to}).`,
        `This link expires in ${minutes} minutes and can be used once:`,
        link,
        '',
        'If you did not request this, you can ignore this email.',
      ].join('\n'),
      html: this.emailHtml({
        brand,
        title: '重置管理端密码',
        englishTitle: 'Reset your password',
        paragraphs: [
          `你正在重置 ${brand} 管理端账号（${input.to}）的密码。`,
          `此链接将在 ${minutes} 分钟后失效，并且只能使用一次。`,
        ],
        englishParagraphs: [
          `You requested a password reset for your ${brand} admin account (${input.to}).`,
          `This link expires in ${minutes} minutes and can be used once.`,
        ],
        link,
        buttonLabel: '重置密码',
        footnote: '如果这不是你本人的操作，请忽略本邮件，你的密码不会改变。',
      }),
    });
  }

  async sendEmailVerification(input: {
    to: string;
    token: string;
    expiresAt: Date;
  }): Promise<AuthMailDeliveryResult> {
    this.assertReady();
    const brand = this.brandName();
    const link = this.actionLink('/auth/verify-email', input.token);
    const hours = Math.max(
      1,
      Math.ceil((input.expiresAt.getTime() - Date.now()) / 3_600_000),
    );
    return this.deliver({
      to: input.to,
      subject: `验证 ${brand} 管理端邮箱 / Verify your ${brand} email`,
      text: [
        `请验证 ${brand} 管理端账号（${input.to}）的邮箱地址。`,
        `此链接 ${hours} 小时内有效，并且只能使用一次：`,
        link,
        '',
        '如果这不是你本人的操作，请忽略本邮件。',
        '',
        `Verify the email address for your ${brand} admin account (${input.to}).`,
        `This link expires in ${hours} hours and can be used once:`,
        link,
        '',
        'If you did not request this, you can ignore this email.',
      ].join('\n'),
      html: this.emailHtml({
        brand,
        title: '验证邮箱地址',
        englishTitle: 'Verify your email',
        paragraphs: [
          `请验证 ${brand} 管理端账号（${input.to}）的邮箱地址。`,
          `此链接将在 ${hours} 小时后失效，并且只能使用一次。`,
        ],
        englishParagraphs: [
          `Verify the email address for your ${brand} admin account (${input.to}).`,
          `This link expires in ${hours} hours and can be used once.`,
        ],
        link,
        buttonLabel: '验证邮箱',
        footnote: '如果这不是你本人的操作，请忽略本邮件。',
      }),
    });
  }

  private async deliver(message: OutboundMail): Promise<AuthMailDeliveryResult> {
    const result = await this.delivery.send(message);
    return { id: result.id, transport: result.transport };
  }

  private emailHtml(input: {
    brand: string;
    title: string;
    englishTitle: string;
    paragraphs: string[];
    englishParagraphs: string[];
    link: string;
    buttonLabel: string;
    footnote: string;
  }) {
    const brand = escapeHtml(input.brand);
    const link = escapeHtml(input.link);
    return `<!doctype html>
<html lang="zh-CN">
<body style="margin:0;padding:24px;background:#f3f6fa;color:#18212f;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #d7dee8;border-radius:10px;padding:28px;">
    <p style="margin:0 0 18px;color:#4f647a;font-size:13px;font-weight:700;">${brand}</p>
    <h1 style="margin:0 0 18px;font-size:22px;line-height:1.35;">${escapeHtml(input.title)}</h1>
    ${input.paragraphs
      .map(
        (paragraph) =>
          `<p style="margin:0 0 12px;font-size:14px;line-height:1.7;">${escapeHtml(paragraph)}</p>`,
      )
      .join('')}
    <p style="margin:22px 0;">
      <a href="${link}" style="display:inline-block;padding:11px 18px;border-radius:6px;background:#2563eb;color:#ffffff;text-decoration:none;font-weight:700;">${escapeHtml(input.buttonLabel)}</a>
    </p>
    <p style="margin:0 0 18px;font-size:12px;line-height:1.6;color:#5c6878;word-break:break-all;">${link}</p>
    <hr style="border:0;border-top:1px solid #e2e8f0;margin:20px 0;" />
    <p style="margin:0 0 12px;color:#4f647a;font-size:13px;font-weight:700;">${escapeHtml(input.englishTitle)}</p>
    ${input.englishParagraphs
      .map(
        (paragraph) =>
          `<p style="margin:0 0 10px;font-size:13px;line-height:1.65;color:#3f4c5f;">${escapeHtml(paragraph)}</p>`,
      )
      .join('')}
    <p style="margin:18px 0 0;font-size:12px;line-height:1.6;color:#677385;">${escapeHtml(input.footnote)}</p>
  </div>
</body>
</html>`;
  }

  private actionLink(route: string, token: string) {
    const base = this.webBaseUrl();
    return `${base}/#${route}?token=${encodeURIComponent(token)}`;
  }

  private webBaseUrl() {
    const configured = this.config.get<string>('ADMIN_WEB_URL')?.trim();
    if (configured) {
      try {
        const parsed = new URL(configured);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error('unsupported protocol');
        }
        if (parsed.username || parsed.password) {
          throw new Error('credentials are not allowed');
        }
        parsed.hash = '';
        parsed.search = '';
        return parsed.toString().replace(/\/+$/, '');
      } catch {
        throw this.linkBaseNotConfigured();
      }
    }

    const nodeEnv = (
      this.config.get<string>('NODE_ENV') ??
      process.env.NODE_ENV ??
      'development'
    ).toLowerCase();
    if (nodeEnv === 'production') {
      throw this.linkBaseNotConfigured();
    }
    const rawPort = this.config.get<string>('ADMIN_PORT') ?? '18080';
    const parsedPort = Number(rawPort);
    const port =
      Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65_535
        ? parsedPort
        : 18080;
    return `http://127.0.0.1:${port}`;
  }

  private linkBaseNotConfigured() {
    return new ServiceUnavailableException({
      code: 'EMAIL_LINK_BASE_NOT_CONFIGURED',
      message: 'Admin web URL is not configured for account emails',
    });
  }

  private brandName() {
    return (
      this.config.get<string>('MAIL_BRAND_NAME')?.trim() ||
      'OpenMole'
    );
  }
}
