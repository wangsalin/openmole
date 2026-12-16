import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { AuthenticatedRequest } from '../../common/types/authenticated-request';
import { AccountLifecycleService } from '../auth/account-lifecycle.service';
import { AuthMailService } from '../auth/auth-mail.service';
import { AuthPolicyService } from '../auth/auth-policy.service';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { SiteSettingsService } from '../system/site-settings.service';
import { SelfRegistrationDto } from './dto/self-registration.dto';
import { TenantsService } from './tenants.service';

@Injectable()
export class SelfRegistrationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authPolicy: AuthPolicyService,
    private readonly authMail: AuthMailService,
    private readonly accountLifecycle: AccountLifecycleService,
    private readonly siteSettings: SiteSettingsService,
    private readonly tenants: TenantsService,
    private readonly audit: AuditService,
  ) {}

  async register(
    input: SelfRegistrationDto,
    request?: AuthenticatedRequest,
  ) {
    const [settings, policy] = await Promise.all([
      this.siteSettings.publicSettings(),
      this.authPolicy.getStoredPolicy(),
    ]);
    if (settings.maintenanceEnabled) {
      throw new ServiceUnavailableException({
        code: 'MAINTENANCE_MODE',
        message:
          settings.maintenanceMessage || '系统正在维护，请稍后再试。',
      });
    }
    if (
      !policy.emailPasswordEnabled ||
      !policy.registrationEnabled ||
      !settings.registrationAppId
    ) {
      throw new ForbiddenException({
        code: 'REGISTRATION_DISABLED',
        message: 'Self-service registration is disabled',
      });
    }

    this.authMail.assertReady();
    await this.authPolicy.assertPassword(input.password, 'Password');

    const normalizedEmail = input.email.trim().toLowerCase();
    const passwordHash = await bcrypt.hash(input.password, 12);
    const existing = await this.prisma.user.findFirst({
      where: {
        email: { equals: normalizedEmail, mode: 'insensitive' },
      },
      select: { id: true },
    });
    if (existing) {
      await this.writeAudit(
        'auth.registration.accepted',
        request,
        undefined,
        undefined,
        'existing_account',
      );
      return this.acceptedResponse();
    }

    let provisioned;
    try {
      provisioned = await this.tenants.createSelfServiceTenant({
        appId: settings.registrationAppId,
        email: normalizedEmail,
        displayName: input.displayName?.trim() || undefined,
        passwordHash,
        workspaceName: input.workspaceName.trim(),
        giftCredits: settings.registrationGiftCredits,
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        return this.acceptedResponse();
      }
      if (error instanceof BadRequestException) {
        throw new ServiceUnavailableException({
          code: 'REGISTRATION_UNAVAILABLE',
          message: 'Self-service registration is temporarily unavailable',
        });
      }
      throw error;
    }

    if (!provisioned.created) {
      return this.acceptedResponse();
    }

    await this.writeAudit(
      'auth.registration.completed',
      request,
      provisioned.user.id,
      provisioned.tenant.id,
      'account_created',
      provisioned.tenant.appId,
    );

    try {
      await this.accountLifecycle.resendEmailVerification(
        provisioned.user.id,
        request,
      );
    } catch {
      await this.writeAudit(
        'auth.registration.verification_failed',
        request,
        provisioned.user.id,
        provisioned.tenant.id,
        'email_delivery_failed',
        provisioned.tenant.appId,
      );
    }

    return this.acceptedResponse();
  }

  private acceptedResponse() {
    return {
      ok: true,
      verificationRequired: true,
    };
  }

  private isUniqueConstraintError(error: unknown) {
    return Boolean(
      error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code?: string }).code === 'P2002',
    );
  }

  private writeAudit(
    action: string,
    request: AuthenticatedRequest | undefined,
    userId: string | undefined,
    tenantId: string | undefined,
    outcome: string,
    appId?: string,
  ) {
    return this.audit.writeSecurityEvent({
      action,
      resource: 'auth',
      userId,
      appId,
      tenantId: tenantId ?? null,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
      requestId: request?.requestId,
      after: { outcome },
    });
  }
}
