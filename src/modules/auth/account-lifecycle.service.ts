import {
  BadRequestException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { AuthenticatedRequest } from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthPolicyService } from './auth-policy.service';
import { AuthMailService } from './auth-mail.service';

const TOKEN_BYTES = 32;
const DEFAULT_PASSWORD_RESET_TTL_MINUTES = 30;
const DEFAULT_EMAIL_VERIFICATION_TTL_HOURS = 24;

export interface AccountLifecycleAuditActor {
  userId?: string;
  appId?: string;
  tenantId?: string | null;
}

export function hashAccountToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class AccountLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly authPolicy: AuthPolicyService,
    private readonly authMail: AuthMailService,
    private readonly audit: AuditService,
  ) {}

  async requestPasswordReset(
    email: string,
    request?: AuthenticatedRequest,
  ) {
    const policy = await this.authPolicy.getStoredPolicy();
    if (!policy.emailPasswordEnabled) {
      return { ok: true };
    }

    this.authMail.assertReady();
    const user = await this.findUserByEmail(email.trim());
    if (
      !user ||
      user.status !== 'active' ||
      user.deletedAt ||
      !user.email
    ) {
      return { ok: true };
    }

    const targetEmail = user.email;
    const token = this.createToken();
    const now = new Date();
    const ttlMinutes = this.readTtl(
      'PASSWORD_RESET_TTL_MINUTES',
      DEFAULT_PASSWORD_RESET_TTL_MINUTES,
      5,
      240,
    );
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000);

    const record = await this.prisma.$transaction(async (transaction) => {
      await transaction.passwordResetToken.updateMany({
        where: { userId: user.id, consumedAt: null },
        data: { consumedAt: now },
      });
      return transaction.passwordResetToken.create({
        data: {
          userId: user.id,
          email: targetEmail,
          tokenHash: hashAccountToken(token),
          expiresAt,
          requestedIp: request?.ip,
          requestedUserAgent: request?.get?.('user-agent'),
        },
      });
    });

    try {
      const delivery = await this.authMail.sendPasswordReset({
        to: targetEmail,
        token,
        expiresAt,
      });
      await this.writeAudit('auth.password_reset.requested', request, {
        userId: user.id,
        after: {
          expiresAt: expiresAt.toISOString(),
          transport: delivery.transport,
        },
      });
    } catch (error) {
      await this.prisma.passwordResetToken
        .updateMany({
          where: { id: record.id, consumedAt: null },
          data: { consumedAt: new Date() },
        })
        .catch(() => undefined);
      await this.writeAudit('auth.password_reset.delivery_failed', request, {
        userId: user.id,
        after: { reason: this.deliveryFailureReason(error) },
      });
      // A delivery failure for a known address must not become an account oracle.
    }

    return { ok: true };
  }

  async resetPassword(
    token: string,
    newPassword: string,
    request?: AuthenticatedRequest,
  ) {
    await this.authPolicy.assertPassword(newPassword, 'New password');
    const policy = await this.authPolicy.getStoredPolicy();
    if (!policy.emailPasswordEnabled) {
      throw new BadRequestException({
        code: 'PASSWORD_RESET_DISABLED',
        message: 'Password sign-in is disabled',
      });
    }

    const now = new Date();
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: hashAccountToken(token) },
    });
    if (!record || record.consumedAt || record.expiresAt <= now) {
      throw this.invalidPasswordReset();
    }

    const user = await this.prisma.user.findUnique({
      where: { id: record.userId },
    });
    if (
      !user ||
      user.status !== 'active' ||
      user.deletedAt ||
      !user.email ||
      !this.sameEmail(user.email, record.email)
    ) {
      throw this.invalidPasswordReset();
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    const verifiedAt = user.emailVerifiedAt ?? now;
    const result = await this.prisma.$transaction(async (transaction) => {
      const consumed = await transaction.passwordResetToken.updateMany({
        where: {
          id: record.id,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) {
        throw this.invalidPasswordReset();
      }

      const updatedUser = await transaction.user.updateMany({
        where: {
          id: user.id,
          status: 'active',
          deletedAt: null,
        },
        data: {
          passwordHash,
          authVersion: { increment: 1 },
          failedLoginAttempts: 0,
          lockedUntil: null,
          emailVerifiedAt: verifiedAt,
        },
      });
      if (updatedUser.count !== 1) {
        throw this.invalidPasswordReset();
      }

      const sessions = await transaction.userSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: {
          revokedAt: now,
          revokedReason: 'password_reset',
        },
      });
      await transaction.passwordResetToken.updateMany({
        where: { userId: user.id, consumedAt: null },
        data: { consumedAt: now },
      });
      await transaction.emailVerificationToken.updateMany({
        where: { userId: user.id, consumedAt: null },
        data: { consumedAt: now },
      });
      await transaction.mfaChallenge.updateMany({
        where: { userId: user.id, consumedAt: null },
        data: { consumedAt: now },
      });
      await transaction.oAuthExchangeCode.updateMany({
        where: { userId: user.id, consumedAt: null },
        data: { consumedAt: now },
      });
      return { revokedSessions: sessions.count };
    });

    await this.writeAudit('auth.password_reset.succeeded', request, {
      userId: user.id,
      after: {
        revokedSessions: result.revokedSessions,
        emailVerified: true,
      },
    });
    return { ok: true };
  }

  async verifyEmail(token: string, request?: AuthenticatedRequest) {
    const now = new Date();
    const record = await this.prisma.emailVerificationToken.findUnique({
      where: { tokenHash: hashAccountToken(token) },
    });
    if (!record || record.consumedAt || record.expiresAt <= now) {
      throw this.invalidEmailVerification();
    }

    const user = await this.prisma.user.findUnique({
      where: { id: record.userId },
    });
    if (
      !user ||
      user.status !== 'active' ||
      user.deletedAt ||
      !user.email ||
      !this.sameEmail(user.email, record.email)
    ) {
      throw this.invalidEmailVerification();
    }

    const verifiedAt = user.emailVerifiedAt ?? now;
    await this.prisma.$transaction(async (transaction) => {
      const consumed = await transaction.emailVerificationToken.updateMany({
        where: {
          id: record.id,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) {
        throw this.invalidEmailVerification();
      }
      const updatedUser = await transaction.user.updateMany({
        where: {
          id: user.id,
          status: 'active',
          deletedAt: null,
        },
        data: { emailVerifiedAt: verifiedAt },
      });
      if (updatedUser.count !== 1) {
        throw this.invalidEmailVerification();
      }
      await transaction.emailVerificationToken.updateMany({
        where: {
          userId: user.id,
          email: record.email,
          consumedAt: null,
        },
        data: { consumedAt: now },
      });
    });

    await this.writeAudit('auth.email.verified', request, {
      userId: user.id,
      after: { verifiedAt: verifiedAt.toISOString() },
    });
    return { ok: true, verifiedAt: verifiedAt.toISOString() };
  }

  async resendEmailVerification(
    userId: string,
    request?: AuthenticatedRequest,
    actor?: AccountLifecycleAuditActor,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        emailVerifiedAt: true,
        status: true,
        deletedAt: true,
      },
    });
    if (!user || user.deletedAt) {
      throw new NotFoundException('User not found');
    }
    if (!user.email) {
      throw new BadRequestException({
        code: 'EMAIL_NOT_CONFIGURED',
        message: 'User has no email address',
      });
    }
    if (user.status !== 'active') {
      throw new BadRequestException({
        code: 'USER_INACTIVE',
        message: 'User is not active',
      });
    }

    const auditContext = {
      userId: actor?.userId ?? user.id,
      appId: actor?.appId,
      tenantId: actor?.tenantId,
      after: {
        targetUserId: user.id,
        source: actor ? 'admin' : 'self',
      },
    };
    if (user.emailVerifiedAt) {
      await this.writeAudit('auth.email.verification.requested', request, {
        ...auditContext,
        after: { ...auditContext.after, outcome: 'already_verified' },
      });
      return { ok: true, alreadyVerified: true };
    }

    this.authMail.assertReady();
    const token = this.createToken();
    const now = new Date();
    const ttlHours = this.readTtl(
      'EMAIL_VERIFICATION_TTL_HOURS',
      DEFAULT_EMAIL_VERIFICATION_TTL_HOURS,
      1,
      168,
    );
    const expiresAt = new Date(now.getTime() + ttlHours * 3_600_000);
    const record = await this.prisma.$transaction(async (transaction) => {
      await transaction.emailVerificationToken.updateMany({
        where: {
          userId: user.id,
          email: user.email!,
          consumedAt: null,
        },
        data: { consumedAt: now },
      });
      return transaction.emailVerificationToken.create({
        data: {
          userId: user.id,
          email: user.email!,
          tokenHash: hashAccountToken(token),
          expiresAt,
          requestedIp: request?.ip,
          requestedUserAgent: request?.get?.('user-agent'),
        },
      });
    });

    try {
      const delivery = await this.authMail.sendEmailVerification({
        to: user.email,
        token,
        expiresAt,
      });
      await this.writeAudit('auth.email.verification.requested', request, {
        ...auditContext,
        after: {
          ...auditContext.after,
          outcome: 'sent',
          transport: delivery.transport,
          expiresAt: expiresAt.toISOString(),
        },
      });
    } catch (error) {
      await this.prisma.emailVerificationToken
        .updateMany({
          where: { id: record.id, consumedAt: null },
          data: { consumedAt: new Date() },
        })
        .catch(() => undefined);
      await this.writeAudit('auth.email.verification.failed', request, {
        ...auditContext,
        after: {
          ...auditContext.after,
          reason: this.deliveryFailureReason(error),
        },
      });
      throw error;
    }

    return {
      ok: true,
      alreadyVerified: false,
      expiresAt: expiresAt.toISOString(),
    };
  }

  private async findUserByEmail(email: string) {
    const candidates = await this.prisma.user.findMany({
      where: {
        email: { equals: email, mode: 'insensitive' },
      },
      orderBy: { createdAt: 'asc' },
      take: 2,
    });
    return candidates.length === 1 ? candidates[0] : null;
  }

  private createToken() {
    return randomBytes(TOKEN_BYTES).toString('base64url');
  }

  private sameEmail(left: string, right: string) {
    return left.trim().toLowerCase() === right.trim().toLowerCase();
  }

  private readTtl(
    key: string,
    fallback: number,
    minimum: number,
    maximum: number,
  ) {
    const raw = this.config.get<string | number>(key);
    if (raw === undefined || raw === null || raw === '') return fallback;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed)) return fallback;
    return Math.min(maximum, Math.max(minimum, parsed));
  }

  private invalidPasswordReset() {
    return new BadRequestException({
      code: 'PASSWORD_RESET_INVALID',
      message: 'Password reset link is invalid or expired',
    });
  }

  private invalidEmailVerification() {
    return new BadRequestException({
      code: 'EMAIL_VERIFICATION_INVALID',
      message: 'Email verification link is invalid or expired',
    });
  }

  private deliveryFailureReason(error: unknown) {
    if (error instanceof HttpException) {
      const response = error.getResponse();
      if (response && typeof response === 'object' && 'code' in response) {
        const code = (response as { code?: unknown }).code;
        if (typeof code === 'string') {
          return code.toLowerCase();
        }
      }
    }
    return 'email_delivery_failed';
  }

  private async writeAudit(
    action: string,
    request: AuthenticatedRequest | undefined,
    detail: {
      userId?: string;
      appId?: string;
      tenantId?: string | null;
      after: Record<string, unknown>;
    },
  ) {
    await this.audit.writeSecurityEvent({
      action,
      resource: 'auth',
      userId: detail.userId,
      appId: detail.appId,
      tenantId: detail.tenantId,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
      requestId: request?.requestId,
      after: detail.after,
    });
  }
}
