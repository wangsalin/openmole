import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  MfaChallenge,
  MfaChallengePurpose,
  Prisma,
  User,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import {
  createHash,
  randomBytes,
} from 'node:crypto';
import { AuthenticatedRequest } from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthPolicyService } from './auth-policy.service';
import {
  buildTotpUri,
  generateTotpSecret,
  verifyTotp,
} from './mfa-totp';

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const RECOVERY_CODE_COUNT = 10;

type MfaMethod = 'totp' | 'recovery_code';
type VerifiedFactor = {
  valid: boolean;
  step?: number;
  recoveryCodeId?: string;
};

@Injectable()
export class MfaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authPolicy: AuthPolicyService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  async status(userId: string) {
    const [user, policy, recoveryCodesRemaining] = await Promise.all([
      this.userForMfa(userId),
      this.authPolicy.getStoredPolicy(),
      this.prisma.userMfaRecoveryCode.count({
        where: { userId, usedAt: null },
      }),
    ]);
    return {
      enabled: user.mfaEnabled,
      enrolledAt: user.mfaEnrolledAt,
      recoveryCodesRemaining,
      policy: policy.mfaPolicy,
    };
  }

  async createChallenge(
    userId: string,
    purpose: MfaChallengePurpose,
    request?: AuthenticatedRequest,
  ) {
    const policy = await this.authPolicy.getStoredPolicy();
    if (policy.mfaPolicy === 'disabled') {
      throw new ForbiddenException('Multi-factor authentication is disabled');
    }
    const challengeToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS);
    await this.prisma.mfaChallenge.create({
      data: {
        challengeHash: this.hashToken(challengeToken),
        userId,
        purpose,
        maxAttempts: policy.loginLockoutThreshold,
        expiresAt,
        ip: request?.ip,
        userAgent: request?.get?.('user-agent'),
      },
    });
    return {
      challengeToken,
      expiresAt,
      purpose,
    };
  }

  async startRequiredEnrollment(
    challengeToken: string,
    request?: AuthenticatedRequest,
  ) {
    const { challenge, user } = await this.resolveChallenge(
      challengeToken,
      'enrollment',
    );
    if (user.mfaEnabled) {
      throw new ConflictException('Multi-factor authentication is already enabled');
    }
    return this.createEnrollmentSecret(user, request, challenge);
  }

  async confirmRequiredEnrollment(
    challengeToken: string,
    code: string,
    request?: AuthenticatedRequest,
  ) {
    const { challenge, user } = await this.resolveChallenge(
      challengeToken,
      'enrollment',
    );
    return this.confirmEnrollment(challenge, user, code, request);
  }

  async startAuthenticatedEnrollment(
    userId: string,
    currentPassword: string,
    request?: AuthenticatedRequest,
  ) {
    const policy = await this.authPolicy.getStoredPolicy();
    if (policy.mfaPolicy === 'disabled') {
      throw new ForbiddenException('Multi-factor authentication is disabled');
    }
    const user = await this.requirePassword(userId, currentPassword);
    if (user.mfaEnabled) {
      throw new ConflictException('Multi-factor authentication is already enabled');
    }
    return this.createEnrollmentSecret(user, request);
  }

  async confirmAuthenticatedEnrollment(
    userId: string,
    code: string,
    request?: AuthenticatedRequest,
  ) {
    const user = await this.userForMfa(userId);
    if (user.mfaEnabled) {
      throw new ConflictException('Multi-factor authentication is already enabled');
    }
    return this.confirmEnrollment(undefined, user, code, request);
  }

  async verifyLoginChallenge(
    challengeToken: string,
    code: string,
    method: MfaMethod = 'totp',
    request?: AuthenticatedRequest,
  ) {
    const { challenge, user } = await this.resolveChallenge(
      challengeToken,
      'login',
    );
    if (!user.mfaEnabled || !user.mfaSecretCiphertext) {
      throw new UnauthorizedException('Invalid verification code');
    }
    const verified = await this.verifyFactor(user, code, method);
    if (!verified.valid) {
      await this.recordFailure(challenge, user, request);
      throw new UnauthorizedException('Invalid verification code');
    }

    const now = new Date();
    await this.prisma.$transaction(async (transaction) => {
      const consumed = await transaction.mfaChallenge.updateMany({
        where: {
          id: challenge.id,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: { consumedAt: now },
      });
      if (consumed.count !== 1) {
        throw new UnauthorizedException('Verification challenge has expired');
      }
      if (verified.recoveryCodeId) {
        const used = await transaction.userMfaRecoveryCode.updateMany({
          where: { id: verified.recoveryCodeId, usedAt: null },
          data: { usedAt: now },
        });
        if (used.count !== 1) {
          throw new UnauthorizedException('Invalid verification code');
        }
      }
      await this.consumeVerifiedFactor(transaction, user.id, verified);
    });
    await this.writeAudit('auth.mfa.verify.succeeded', request, {
      userId: user.id,
      method,
    });
    return { userId: user.id, method };
  }

  async regenerateRecoveryCodes(
    userId: string,
    currentPassword: string,
    code: string,
    method: MfaMethod,
    request?: AuthenticatedRequest,
  ) {
    const user = await this.requirePassword(userId, currentPassword);
    if (!user.mfaEnabled || !user.mfaSecretCiphertext) {
      throw new BadRequestException('Multi-factor authentication is not enabled');
    }
    const verified = await this.verifyFactor(user, code, method);
    if (!verified.valid) {
      await this.recordSensitiveFailure(
        user,
        request,
        'recovery_codes_regenerate',
      );
      throw new UnauthorizedException('Invalid verification code');
    }
    const recoveryCodes = this.generateRecoveryCodes();
    const recoveryCodeHashes = await Promise.all(
      recoveryCodes.map((recoveryCode) => bcrypt.hash(recoveryCode, 10)),
    );
    await this.prisma.$transaction(async (transaction) => {
      await this.consumeVerifiedFactor(transaction, user.id, verified);
      await transaction.userMfaRecoveryCode.deleteMany({
        where: { userId: user.id },
      });
      await transaction.userMfaRecoveryCode.createMany({
        data: recoveryCodeHashes.map((codeHash) => ({
          userId: user.id,
          codeHash,
        })),
      });
    });
    await this.writeAudit('auth.mfa.recovery_codes.regenerated', request, {
      userId: user.id,
      method,
      recoveryCodeCount: recoveryCodes.length,
    });
    return { recoveryCodes };
  }

  async disable(
    userId: string,
    currentPassword: string,
    code: string,
    method: MfaMethod,
    request?: AuthenticatedRequest,
  ) {
    const user = await this.requirePassword(userId, currentPassword);
    if (!user.mfaEnabled || !user.mfaSecretCiphertext) {
      throw new BadRequestException('Multi-factor authentication is not enabled');
    }
    const verified = await this.verifyFactor(user, code, method);
    if (!verified.valid) {
      await this.recordSensitiveFailure(user, request, 'disable');
      throw new UnauthorizedException('Invalid verification code');
    }
    const now = new Date();
    await this.prisma.$transaction(async (transaction) => {
      await this.consumeVerifiedFactor(transaction, user.id, verified);
      await transaction.user.update({
        where: { id: user.id },
        data: {
          mfaEnabled: false,
          mfaSecretCiphertext: null,
          mfaEnrolledAt: null,
          mfaFailedAttempts: 0,
          mfaLockedUntil: null,
          mfaLastUsedStep: null,
          authVersion: { increment: 1 },
        },
      });
      await transaction.userMfaRecoveryCode.deleteMany({
        where: { userId: user.id },
      });
      await transaction.mfaChallenge.updateMany({
        where: { userId: user.id, consumedAt: null },
        data: { consumedAt: now },
      });
      await transaction.userSession.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: {
          revokedAt: now,
          revokedReason: 'mfa_disabled',
        },
      });
    });
    await this.writeAudit('auth.mfa.disabled', request, {
      userId: user.id,
      method,
    });
    return { ok: true };
  }

  private async createEnrollmentSecret(
    user: User,
    request?: AuthenticatedRequest,
    challenge?: MfaChallenge,
  ) {
    const secret = generateTotpSecret();
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        mfaEnabled: false,
        mfaSecretCiphertext: this.authPolicy.sealMfaSecret(secret),
        mfaEnrolledAt: null,
        mfaFailedAttempts: 0,
        mfaLockedUntil: null,
        mfaLastUsedStep: null,
      },
    });
    const issuer =
      this.config.get<string>('MFA_TOTP_ISSUER')?.trim() || 'OpenMole';
    const accountName = user.email ?? user.phone ?? user.id;
    const expiresAt =
      challenge?.expiresAt ?? new Date(Date.now() + CHALLENGE_TTL_MS);
    await this.writeAudit('auth.mfa.enrollment.started', request, {
      userId: user.id,
    });
    return {
      secret,
      otpauthUri: buildTotpUri({ issuer, accountName, secret }),
      issuer,
      accountName,
      expiresAt,
    };
  }

  private async confirmEnrollment(
    challenge: MfaChallenge | undefined,
    user: User,
    code: string,
    request?: AuthenticatedRequest,
  ) {
    if (user.mfaEnabled) {
      throw new ConflictException('Multi-factor authentication is already enabled');
    }
    if (!user.mfaSecretCiphertext) {
      throw new BadRequestException('Start MFA enrollment before confirming it');
    }
    if (user.mfaLockedUntil && user.mfaLockedUntil > new Date()) {
      throw new UnauthorizedException(
        'Multi-factor authentication is temporarily locked',
      );
    }
    const secret = this.authPolicy.openMfaSecret(user.mfaSecretCiphertext);
    const verification = verifyTotp(secret, code, {
      minimumStepExclusive: user.mfaLastUsedStep,
    });
    if (!verification.valid) {
      if (challenge) {
        await this.recordFailure(challenge, user, request);
      } else {
        await this.recordSensitiveFailure(user, request, 'enrollment_confirm');
      }
      throw new UnauthorizedException('Invalid verification code');
    }
    const recoveryCodes = this.generateRecoveryCodes();
    const recoveryCodeHashes = await Promise.all(
      recoveryCodes.map((recoveryCode) => bcrypt.hash(recoveryCode, 10)),
    );
    const now = new Date();
    await this.prisma.$transaction(async (transaction) => {
      if (challenge) {
        const consumed = await transaction.mfaChallenge.updateMany({
          where: {
            id: challenge.id,
            consumedAt: null,
            expiresAt: { gt: now },
          },
          data: { consumedAt: now },
        });
        if (consumed.count !== 1) {
          throw new UnauthorizedException('Enrollment challenge has expired');
        }
      }
      const enabled = await transaction.user.updateMany({
        where: {
          id: user.id,
          mfaEnabled: false,
          mfaSecretCiphertext: { not: null },
        },
        data: {
          mfaEnabled: true,
          mfaEnrolledAt: now,
          mfaFailedAttempts: 0,
          mfaLockedUntil: null,
          mfaLastUsedStep: verification.step,
        },
      });
      if (enabled.count !== 1) {
        throw new ConflictException(
          'Multi-factor authentication enrollment is no longer pending',
        );
      }
      await transaction.userMfaRecoveryCode.deleteMany({
        where: { userId: user.id },
      });
      await transaction.userMfaRecoveryCode.createMany({
        data: recoveryCodeHashes.map((codeHash) => ({
          userId: user.id,
          codeHash,
        })),
      });
    });
    await this.writeAudit('auth.mfa.enrolled', request, {
      userId: user.id,
      recoveryCodeCount: recoveryCodes.length,
    });
    return {
      userId: user.id,
      recoveryCodes,
    };
  }

  private async resolveChallenge(
    challengeToken: string,
    purpose: MfaChallengePurpose,
  ) {
    const challenge = await this.prisma.mfaChallenge.findUnique({
      where: { challengeHash: this.hashToken(challengeToken) },
    });
    if (
      !challenge ||
      challenge.purpose !== purpose ||
      challenge.consumedAt ||
      challenge.expiresAt <= new Date()
    ) {
      throw new UnauthorizedException('Verification challenge has expired');
    }
    const user = await this.userForMfa(challenge.userId);
    if (
      user.status !== 'active' ||
      user.deletedAt ||
      (user.mfaLockedUntil && user.mfaLockedUntil > new Date())
    ) {
      throw new UnauthorizedException('Verification is temporarily unavailable');
    }
    return { challenge, user };
  }

  private async recordFailure(
    challenge: MfaChallenge,
    user: User,
    request?: AuthenticatedRequest,
  ) {
    const policy = await this.authPolicy.getStoredPolicy();
    const now = new Date();
    const transactional = this.prisma as unknown as {
      $transaction?: <T>(
        callback: (transaction: {
          $queryRaw: <R>(
            query: TemplateStringsArray,
            ...values: unknown[]
          ) => Promise<R>;
          mfaChallenge: {
            update: (args: unknown) => Promise<unknown>;
          };
          user: {
            update: (args: unknown) => Promise<unknown>;
          };
        }) => Promise<T>,
      ) => Promise<T>;
      $queryRaw?: unknown;
    };
    let lockout = false;
    if (transactional.$transaction && transactional.$queryRaw) {
      lockout = await transactional.$transaction(async (transaction) => {
        const [lockedChallenge] = await transaction.$queryRaw<
          Array<{
            attempts: number;
            max_attempts: number;
            consumed_at: Date | null;
          }>
        >`
          SELECT "attempts", "max_attempts", "consumed_at"
          FROM "mfa_challenges"
          WHERE "id" = ${challenge.id}
          FOR UPDATE
        `;
        if (
          !lockedChallenge ||
          lockedChallenge.consumed_at ||
          lockedChallenge.attempts >= lockedChallenge.max_attempts
        ) {
          return true;
        }
        const [lockedUser] = await transaction.$queryRaw<
          Array<{ mfa_failed_attempts: number }>
        >`
          SELECT "mfa_failed_attempts"
          FROM "users"
          WHERE "id" = ${user.id}
          FOR UPDATE
        `;
        if (!lockedUser) return true;

        const challengeAttempts = lockedChallenge.attempts + 1;
        const userAttempts = Number(lockedUser.mfa_failed_attempts) + 1;
        const shouldLock =
          challengeAttempts >= lockedChallenge.max_attempts ||
          userAttempts >= policy.loginLockoutThreshold;
        await transaction.mfaChallenge.update({
          where: { id: challenge.id },
          data: {
            attempts: challengeAttempts,
            consumedAt: shouldLock ? now : undefined,
          },
        });
        await transaction.user.update({
          where: { id: user.id },
          data: {
            mfaFailedAttempts: userAttempts,
            mfaLockedUntil: shouldLock
              ? new Date(now.getTime() + policy.loginLockoutMinutes * 60_000)
              : null,
          },
        });
        return shouldLock;
      });
    } else {
      const challengeAttempts = Math.min(
        challenge.maxAttempts,
        challenge.attempts + 1,
      );
      const userAttempts = user.mfaFailedAttempts + 1;
      lockout =
        challengeAttempts >= challenge.maxAttempts ||
        userAttempts >= policy.loginLockoutThreshold;
      await Promise.all([
        this.prisma.mfaChallenge.update({
          where: { id: challenge.id },
          data: {
            attempts: challengeAttempts,
            consumedAt: lockout ? now : undefined,
          },
        }),
        this.prisma.user.update({
          where: { id: user.id },
          data: {
            mfaFailedAttempts: userAttempts,
            mfaLockedUntil: lockout
              ? new Date(now.getTime() + policy.loginLockoutMinutes * 60_000)
              : null,
          },
        }),
      ]);
    }
    await this.writeAudit('auth.mfa.verify.failed', request, {
      userId: user.id,
      reason: lockout ? 'locked' : 'invalid_code',
    });
  }

  private async verifyFactor(
    user: User,
    code: string,
    method: MfaMethod,
  ): Promise<{
    valid: boolean;
    step?: number;
    recoveryCodeId?: string;
  }> {
    if (method === 'recovery_code') {
      return this.verifyRecoveryCode(user.id, code);
    }
    if (!user.mfaSecretCiphertext) return { valid: false };
    const secret = this.authPolicy.openMfaSecret(user.mfaSecretCiphertext);
    const verification = verifyTotp(secret, code, {
      minimumStepExclusive: user.mfaLastUsedStep,
    });
    return verification.valid
      ? { valid: true, step: verification.step }
      : { valid: false };
  }

  private async verifyRecoveryCode(userId: string, code: string) {
    const normalized = this.normalizeRecoveryCode(code);
    if (!normalized) return { valid: false };
    const candidates = await this.prisma.userMfaRecoveryCode.findMany({
      where: { userId, usedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    for (const candidate of candidates) {
      if (await bcrypt.compare(normalized, candidate.codeHash)) {
        return { valid: true, recoveryCodeId: candidate.id };
      }
    }
    return { valid: false };
  }

  private generateRecoveryCodes() {
    return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
      const raw = randomBytes(10).toString('hex').toUpperCase();
      return raw.match(/.{1,4}/g)!.join('-');
    });
  }

  private normalizeRecoveryCode(code: string) {
    const normalized = code
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (normalized.length !== 20) return null;
    return normalized.match(/.{1,4}/g)!.join('-');
  }

  private async requirePassword(userId: string, currentPassword: string) {
    const user = await this.userForMfa(userId);
    if (user.mfaLockedUntil && user.mfaLockedUntil > new Date()) {
      throw new UnauthorizedException(
        'Multi-factor authentication is temporarily locked',
      );
    }
    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Invalid current password');
    }
    return user;
  }

  private async userForMfa(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Invalid user');
    return user;
  }

  private async consumeVerifiedFactor(
    transaction: Prisma.TransactionClient,
    userId: string,
    verification: VerifiedFactor,
  ) {
    const resetState = {
      mfaFailedAttempts: 0,
      mfaLockedUntil: null,
    };
    if (verification.step === undefined) {
      await transaction.user.update({
        where: { id: userId },
        data: resetState,
      });
      return;
    }
    const consumed = await transaction.user.updateMany({
      where: {
        id: userId,
        OR: [
          { mfaLastUsedStep: null },
          { mfaLastUsedStep: { lt: verification.step } },
        ],
      },
      data: {
        ...resetState,
        mfaLastUsedStep: verification.step,
      },
    });
    if (consumed.count !== 1) {
      throw new UnauthorizedException(
        'Verification code has already been used',
      );
    }
  }

  private async recordSensitiveFailure(
    user: User,
    request: AuthenticatedRequest | undefined,
    action: 'enrollment_confirm' | 'recovery_codes_regenerate' | 'disable',
  ) {
    const policy = await this.authPolicy.getStoredPolicy();
    const now = new Date();
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        mfaFailedAttempts: { increment: 1 },
      },
      select: { mfaFailedAttempts: true },
    });
    const locked =
      updated.mfaFailedAttempts >= policy.loginLockoutThreshold;
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        mfaLockedUntil: locked
          ? new Date(now.getTime() + policy.loginLockoutMinutes * 60_000)
          : null,
      },
    });
    await this.writeAudit(`auth.mfa.${action}.failed`, request, {
      userId: user.id,
      reason: locked ? 'locked' : 'invalid_code',
    });
  }

  private hashToken(value: string) {
    return createHash('sha256').update(value).digest('hex');
  }

  private async writeAudit(
    action: string,
    request: AuthenticatedRequest | undefined,
    detail: {
      userId: string;
      method?: MfaMethod;
      reason?: string;
      recoveryCodeCount?: number;
    },
  ) {
    await this.audit.writeSecurityEvent({
      action,
      resource: 'auth-mfa',
      userId: detail.userId,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
      requestId: request?.requestId,
      after: {
        method: detail.method,
        reason: detail.reason,
        recoveryCodeCount: detail.recoveryCodeCount,
      },
    });
  }
}
