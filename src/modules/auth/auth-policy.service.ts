import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { resolveJwtSecret } from '../../common/config/deployment-profile';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  OAuthProviderPolicy,
  PublicAuthPolicy,
  StoredAuthPolicy,
} from './auth-policy.types';
import { UpdateAuthPolicyDto } from './dto/auth-admin.dto';
import { isOAuthProviderSupported } from './oauth-provider.registry';

export const AUTH_POLICY_SETTING_KEY = 'security.auth-policy';

export const DEFAULT_AUTH_POLICY: StoredAuthPolicy = {
  emailPasswordEnabled: true,
  registrationEnabled: false,
  passwordMinLength: 8,
  loginLockoutThreshold: 5,
  loginLockoutMinutes: 15,
  sessionHours: 168,
  mfaPolicy: 'optional',
  oauthProviders: [],
};

@Injectable()
export class AuthPolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  async getStoredPolicy(): Promise<StoredAuthPolicy> {
    const setting = await this.prisma.setting.findFirst({
      where: {
        appId: null,
        tenantId: null,
        key: AUTH_POLICY_SETTING_KEY,
        scope: 'security',
      },
      orderBy: { updatedAt: 'desc' },
    });
    if (setting) {
      return this.normalizeStoredPolicy(setting.value);
    }

    // Older deployments stored registration in site.branding. Read that value
    // once as a compatibility fallback; all new writes go to security.auth-policy.
    const legacySiteSetting = await this.prisma.setting.findFirst({
      where: {
        appId: null,
        tenantId: null,
        key: 'site.branding',
        scope: 'system',
      },
      orderBy: { updatedAt: 'desc' },
    });
    const legacyRegistrationEnabled =
      legacySiteSetting?.value &&
      typeof legacySiteSetting.value === 'object' &&
      !Array.isArray(legacySiteSetting.value) &&
      typeof (legacySiteSetting.value as { registrationEnabled?: unknown })
        .registrationEnabled === 'boolean'
        ? (legacySiteSetting.value as { registrationEnabled: boolean })
            .registrationEnabled
        : DEFAULT_AUTH_POLICY.registrationEnabled;
    return {
      ...structuredClone(DEFAULT_AUTH_POLICY),
      registrationEnabled: legacyRegistrationEnabled,
    };
  }

  async getPublicPolicy(): Promise<PublicAuthPolicy> {
    return this.toPublicPolicy(await this.getStoredPolicy());
  }

  async getPublicLoginConfiguration() {
    const policy = await this.getPublicPolicy();
    return {
      emailPasswordEnabled: policy.emailPasswordEnabled,
      registrationEnabled: policy.registrationEnabled,
      passwordMinLength: policy.passwordMinLength,
      mfaPolicy: policy.mfaPolicy,
      oauthProviders: policy.oauthProviders
        .filter(
          (provider) =>
            provider.enabled && isOAuthProviderSupported(provider.provider),
        )
        .map(({ provider, clientId, scopes, redirectUri }) => ({
          provider,
          clientId,
          scopes,
          redirectUri,
        })),
    };
  }

  async assertPassword(password: string, field = 'Password') {
    const policy = await this.getStoredPolicy();
    if (password.length < policy.passwordMinLength) {
      throw new BadRequestException(
        `${field} must contain at least ${policy.passwordMinLength} characters`,
      );
    }
    if (Buffer.byteLength(password, 'utf8') > 72) {
      throw new BadRequestException(`${field} must be at most 72 UTF-8 bytes`);
    }
  }

  async updatePolicy(
    input: UpdateAuthPolicyDto,
    tenantContext: TenantContext | undefined,
    request?: AuthenticatedRequest,
  ) {
    if (!tenantContext?.isSuperAdmin) {
      throw new ForbiddenException(
        'Only platform super administrators can update authentication policy',
      );
    }

    const before = await this.getStoredPolicy();
    const after = this.mergePolicy(before, input);
    const incompleteProvider = after.oauthProviders.find(
      (provider) =>
        provider.enabled &&
        (!provider.clientId || !provider.clientSecretCiphertext),
    );
    if (incompleteProvider) {
      throw new BadRequestException(
        `OAuth provider "${incompleteProvider.provider}" requires a clientId and clientSecret`,
      );
    }
    const unsupportedProvider = after.oauthProviders.find(
      (provider) =>
        provider.enabled && !isOAuthProviderSupported(provider.provider),
    );
    if (unsupportedProvider) {
      throw new BadRequestException(
        `OAuth provider "${unsupportedProvider.provider}" is not supported by this deployment`,
      );
    }
    if (
      !after.emailPasswordEnabled &&
      !after.oauthProviders.some(
        (provider) =>
          provider.enabled &&
          isOAuthProviderSupported(provider.provider) &&
          provider.clientId &&
          provider.clientSecretCiphertext,
      )
    ) {
      throw new BadRequestException(
        'Enable at least one OAuth provider before disabling email/password login',
      );
    }

    await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.setting.findFirst({
        where: {
          appId: null,
          tenantId: null,
          key: AUTH_POLICY_SETTING_KEY,
          scope: 'security',
        },
        orderBy: { updatedAt: 'desc' },
      });
      if (existing) {
        await transaction.setting.update({
          where: { id: existing.id },
          data: { value: after as never },
        });
      } else {
        await transaction.setting.create({
          data: {
            appId: null,
            tenantId: null,
            key: AUTH_POLICY_SETTING_KEY,
            scope: 'security',
            value: after as never,
          },
        });
      }
    });

    const publicBefore = this.toPublicPolicy(before);
    const publicAfter = this.toPublicPolicy(after);
    await this.audit.write({
      userId: tenantContext.userId,
      appId: tenantContext.appId,
      tenantId: tenantContext.tenantId,
      action: 'auth.policy.update',
      resource: 'auth-policy',
      resourceId: AUTH_POLICY_SETTING_KEY,
      ip: request?.ip,
      userAgent: request?.get?.('user-agent'),
      before: publicBefore,
      after: publicAfter,
    });
    return publicAfter;
  }

  resolveOAuthClientSecret(providerName: string) {
    return this.getStoredPolicy().then((policy) => {
      const provider = policy.oauthProviders.find(
        (candidate) => candidate.provider === providerName.toLowerCase(),
      );
      if (!provider?.clientSecretCiphertext) return null;
      return this.decryptSecret(provider.clientSecretCiphertext);
    });
  }

  sealOAuthTransientValue(value: string) {
    return this.encryptSecret(value);
  }

  openOAuthTransientValue(value: string) {
    return this.decryptSecret(value);
  }

  sealMfaSecret(secret: string) {
    return this.encryptSecret(secret);
  }

  openMfaSecret(ciphertext: string) {
    return this.decryptSecret(ciphertext);
  }

  private mergePolicy(
    current: StoredAuthPolicy,
    input: UpdateAuthPolicyDto,
  ): StoredAuthPolicy {
    const providers =
      input.oauthProviders === undefined
        ? current.oauthProviders
        : this.mergeOAuthProviders(current.oauthProviders, input.oauthProviders);
    return {
      emailPasswordEnabled:
        input.emailPasswordEnabled ?? current.emailPasswordEnabled,
      registrationEnabled:
        input.registrationEnabled ?? current.registrationEnabled,
      passwordMinLength:
        input.passwordMinLength ?? current.passwordMinLength,
      loginLockoutThreshold:
        input.loginLockoutThreshold ?? current.loginLockoutThreshold,
      loginLockoutMinutes:
        input.loginLockoutMinutes ?? current.loginLockoutMinutes,
      sessionHours: input.sessionHours ?? current.sessionHours,
      mfaPolicy: input.mfaPolicy ?? current.mfaPolicy,
      oauthProviders: providers,
    };
  }

  private mergeOAuthProviders(
    current: OAuthProviderPolicy[],
    updates: NonNullable<UpdateAuthPolicyDto['oauthProviders']>,
  ): OAuthProviderPolicy[] {
    const existingByName = new Map(
      current.map((provider) => [provider.provider, provider]),
    );
    const seen = new Set<string>();
    return updates.map((update) => {
      const provider = update.provider.trim().toLowerCase();
      if (seen.has(provider)) {
        throw new BadRequestException(
          `OAuth provider "${provider}" is duplicated`,
        );
      }
      seen.add(provider);
      const existing = existingByName.get(provider);
      const clientSecretCiphertext =
        update.clientSecret === null
          ? undefined
          : update.clientSecret
            ? this.encryptSecret(update.clientSecret)
            : existing?.clientSecretCiphertext;
      return {
        provider,
        enabled: update.enabled,
        clientId: update.clientId?.trim() ?? existing?.clientId ?? '',
        scopes: update.scopes ?? existing?.scopes ?? [],
        redirectUri:
          update.redirectUri?.trim() || existing?.redirectUri || undefined,
        clientSecretCiphertext,
      };
    });
  }

  private normalizeStoredPolicy(value: unknown): StoredAuthPolicy {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return structuredClone(DEFAULT_AUTH_POLICY);
    }
    const candidate = value as Partial<StoredAuthPolicy>;
    return {
      emailPasswordEnabled:
        typeof candidate.emailPasswordEnabled === 'boolean'
          ? candidate.emailPasswordEnabled
          : DEFAULT_AUTH_POLICY.emailPasswordEnabled,
      registrationEnabled:
        typeof candidate.registrationEnabled === 'boolean'
          ? candidate.registrationEnabled
          : DEFAULT_AUTH_POLICY.registrationEnabled,
      passwordMinLength: this.clampInteger(
        candidate.passwordMinLength,
        8,
        72,
        DEFAULT_AUTH_POLICY.passwordMinLength,
      ),
      loginLockoutThreshold: this.clampInteger(
        candidate.loginLockoutThreshold,
        1,
        100,
        DEFAULT_AUTH_POLICY.loginLockoutThreshold,
      ),
      loginLockoutMinutes: this.clampInteger(
        candidate.loginLockoutMinutes,
        1,
        1440,
        DEFAULT_AUTH_POLICY.loginLockoutMinutes,
      ),
      sessionHours: this.clampInteger(
        candidate.sessionHours,
        1,
        720,
        DEFAULT_AUTH_POLICY.sessionHours,
      ),
      mfaPolicy:
        candidate.mfaPolicy === 'disabled' ||
        candidate.mfaPolicy === 'required' ||
        candidate.mfaPolicy === 'optional'
          ? candidate.mfaPolicy
          : DEFAULT_AUTH_POLICY.mfaPolicy,
      oauthProviders: Array.isArray(candidate.oauthProviders)
        ? candidate.oauthProviders
            .filter(
              (provider): provider is OAuthProviderPolicy =>
                Boolean(provider) &&
                typeof provider === 'object' &&
                typeof provider.provider === 'string',
            )
            .map((provider) => ({
              provider: provider.provider.toLowerCase(),
              enabled: Boolean(provider.enabled),
              clientId:
                typeof provider.clientId === 'string' ? provider.clientId : '',
              scopes: Array.isArray(provider.scopes)
                ? provider.scopes.filter(
                    (scope): scope is string => typeof scope === 'string',
                  )
                : [],
              redirectUri:
                typeof provider.redirectUri === 'string'
                  ? provider.redirectUri
                  : undefined,
              clientSecretCiphertext:
                typeof provider.clientSecretCiphertext === 'string'
                  ? provider.clientSecretCiphertext
                  : undefined,
            }))
        : [],
    };
  }

  private toPublicPolicy(policy: StoredAuthPolicy): PublicAuthPolicy {
    return {
      ...policy,
      oauthProviders: policy.oauthProviders.map(
        ({ clientSecretCiphertext, ...provider }) => ({
          ...provider,
          clientSecretConfigured: Boolean(clientSecretCiphertext),
        }),
      ),
    };
  }

  private encryptSecret(value: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    const encrypted = Buffer.concat([
      cipher.update(value, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return ['v1', iv.toString('base64url'), tag.toString('base64url'), encrypted.toString('base64url')].join('.');
  }

  private decryptSecret(value: string) {
    const [version, ivValue, tagValue, encryptedValue] = value.split('.');
    if (version !== 'v1' || !ivValue || !tagValue || !encryptedValue) {
      throw new BadRequestException('Encrypted authentication secret is invalid');
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.encryptionKey(),
      Buffer.from(ivValue, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tagValue, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedValue, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }

  private encryptionKey() {
    const configuredKey = this.config
      .get<string>('AUTH_CONFIG_ENCRYPTION_KEY')
      ?.trim();
    const material = configuredKey || resolveJwtSecret(this.config);
    return createHash('sha256').update(material).digest();
  }

  private clampInteger(
    value: unknown,
    minimum: number,
    maximum: number,
    fallback: number,
  ) {
    return typeof value === 'number' && Number.isInteger(value)
      ? Math.min(maximum, Math.max(minimum, value))
      : fallback;
  }
}
