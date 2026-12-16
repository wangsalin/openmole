import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcryptjs';
import {
  createHash,
  createHmac,
  createPublicKey,
  JsonWebKey,
  randomBytes,
  timingSafeEqual,
  verify as verifySignature,
} from 'crypto';
import { AuthenticatedRequest } from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthPolicyService } from './auth-policy.service';
import { OAuthProviderPolicy, StoredAuthPolicy } from './auth-policy.types';
import { AuthService } from './auth.service';
import {
  getOAuthProviderDefinition,
  OAuthProviderDefinition,
  resolveOAuthScopes,
} from './oauth-provider.registry';

interface OAuthTokenSet {
  accessToken: string;
  idToken?: string;
}

interface OAuthIdentityProfile {
  providerAccountId: string;
  email: string;
  displayName?: string;
  avatarUrl?: string;
}

interface OAuthUserResolution {
  userId: string;
  registrationCreated: boolean;
  emailBound: boolean;
}

interface OAuthBinding {
  userId: string;
}

interface JwksCacheEntry {
  keys: Record<string, unknown>[];
  expiresAt: number;
}

export interface OAuthRedirectResult {
  location: string;
  setCookie?: string;
  clearCookie?: string;
}

class OAuthFlowError extends Error {
  constructor(
    readonly reason: string,
    readonly publicCode = 'oauth_failed',
  ) {
    super(reason);
  }
}

@Injectable()
export class OAuthService {
  private readonly logger = new Logger(OAuthService.name);
  private readonly jwksCache = new Map<string, JwksCacheEntry>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly authPolicy: AuthPolicyService,
    private readonly authService: AuthService,
    private readonly audit: AuditService,
  ) {}

  async start(providerName: string, request: AuthenticatedRequest) {
    const provider = this.safeProviderName(providerName);
    try {
      const definition = this.providerDefinition(provider);
      const policy = await this.authPolicy.getStoredPolicy();
      const providerPolicy = this.enabledProviderPolicy(policy, provider);
      await this.clientSecret(provider);
      if (!providerPolicy.clientId.trim()) {
        throw new OAuthFlowError('provider_configuration_invalid');
      }

      const redirectUri = this.resolveCallbackUri(
        provider,
        providerPolicy,
        request,
      );
      const state = randomBytes(32).toString('base64url');
      const nonce = randomBytes(32).toString('base64url');
      const codeVerifier = randomBytes(64).toString('base64url');
      const codeChallenge = createHash('sha256')
        .update(codeVerifier)
        .digest('base64url');
      const stateTtlSeconds = this.integerConfig(
        'OAUTH_STATE_TTL_SECONDS',
        600,
        60,
        1800,
      );
      const expiresAt = new Date(Date.now() + stateTtlSeconds * 1000);

      await this.prisma.oAuthAuthorizationRequest.create({
        data: {
          stateHash: this.hash(state),
          provider,
          codeVerifierCiphertext:
            this.authPolicy.sealOAuthTransientValue(codeVerifier),
          nonce,
          redirectUri,
          expiresAt,
        },
      });

      const authorizationUrl = new URL(definition.authorizationEndpoint);
      authorizationUrl.searchParams.set('client_id', providerPolicy.clientId);
      authorizationUrl.searchParams.set('redirect_uri', redirectUri);
      authorizationUrl.searchParams.set(
        'scope',
        resolveOAuthScopes(definition, providerPolicy.scopes).join(' '),
      );
      authorizationUrl.searchParams.set('response_type', 'code');
      authorizationUrl.searchParams.set('state', state);
      authorizationUrl.searchParams.set('code_challenge', codeChallenge);
      authorizationUrl.searchParams.set('code_challenge_method', 'S256');
      if (definition.kind === 'oidc') {
        authorizationUrl.searchParams.set('nonce', nonce);
      }
      if (definition.kind === 'github' && !policy.registrationEnabled) {
        authorizationUrl.searchParams.set('allow_signup', 'false');
      }

      await this.writeAudit('auth.oauth.start', request, {
        provider,
      });
      return {
        location: authorizationUrl.toString(),
        setCookie: this.stateCookie(
          provider,
          state,
          stateTtlSeconds,
          request,
        ),
      } satisfies OAuthRedirectResult;
    } catch (error) {
      const reason = this.failureReason(error);
      await this.writeFailureAudit('auth.oauth.start.failed', request, provider, reason);
      this.logFailure('start', provider, request, error);
      return {
        location: this.webCallbackUrl(request, {
          error: 'oauth_unavailable',
        }),
      } satisfies OAuthRedirectResult;
    }
  }

  async callback(
    providerName: string,
    query: Record<string, unknown>,
    request: AuthenticatedRequest,
  ) {
    const provider = this.safeProviderName(providerName);
    try {
      const definition = this.providerDefinition(provider);
      const state = this.queryValue(query.state);
      if (!state || state.length < 32 || state.length > 256) {
        throw new OAuthFlowError('state_invalid');
      }
      const stateCookie = this.cookieValue(
        request.headers.cookie,
        this.stateCookieName(provider),
      );
      if (!stateCookie || !this.safeEqual(stateCookie, state)) {
        throw new OAuthFlowError('state_invalid');
      }

      const stateHash = this.hash(state);
      const authorization =
        await this.prisma.oAuthAuthorizationRequest.findUnique({
          where: { stateHash },
        });
      if (
        !authorization ||
        authorization.provider !== provider ||
        authorization.consumedAt ||
        authorization.expiresAt <= new Date()
      ) {
        throw new OAuthFlowError('state_invalid');
      }

      const consumed = await this.prisma.oAuthAuthorizationRequest.updateMany({
        where: {
          id: authorization.id,
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { consumedAt: new Date() },
      });
      if (consumed.count !== 1) {
        throw new OAuthFlowError('state_invalid');
      }

      const providerError = this.queryValue(query.error);
      if (providerError) {
        throw new OAuthFlowError(
          providerError === 'access_denied'
            ? 'provider_access_denied'
            : 'provider_authorization_error',
          providerError === 'access_denied'
            ? 'oauth_cancelled'
            : 'oauth_failed',
        );
      }

      const authorizationCode = this.queryValue(query.code);
      if (
        !authorizationCode ||
        authorizationCode.length > 4096
      ) {
        throw new OAuthFlowError('authorization_code_invalid');
      }

      const policy = await this.authPolicy.getStoredPolicy();
      const providerPolicy = this.enabledProviderPolicy(policy, provider);
      const clientSecret = await this.clientSecret(provider);
      if (!providerPolicy.clientId.trim() || !clientSecret) {
        throw new OAuthFlowError('provider_configuration_invalid');
      }

      let codeVerifier: string;
      try {
        codeVerifier = this.authPolicy.openOAuthTransientValue(
          authorization.codeVerifierCiphertext,
        );
      } catch {
        throw new OAuthFlowError('pkce_verifier_invalid');
      }

      const tokenSet = await this.exchangeAuthorizationCode({
        definition,
        providerPolicy,
        clientSecret,
        authorizationCode,
        codeVerifier,
        redirectUri: authorization.redirectUri,
      });
      const identity = await this.resolveIdentity(
        definition,
        providerPolicy,
        tokenSet,
        authorization.nonce,
      );
      const user = await this.resolveOAuthUser(
        provider,
        identity,
        policy.registrationEnabled,
      );

      const exchangeCode = randomBytes(32).toString('base64url');
      const exchangeExpiresAt = new Date(
        Date.now() +
          this.integerConfig(
            'OAUTH_EXCHANGE_CODE_TTL_SECONDS',
            60,
            30,
            300,
          ) *
            1000,
      );
      const exchangeBinding = randomBytes(32).toString('base64url');
      await this.prisma.oAuthExchangeCode.create({
        data: {
          codeHash: this.hash(exchangeCode),
          bindingHash: this.hash(exchangeBinding),
          provider,
          userId: user.userId,
          expiresAt: exchangeExpiresAt,
        },
      });

      await this.writeAudit('auth.oauth.callback.succeeded', request, {
        provider,
        userId: user.userId,
        email: identity.email,
        registrationCreated: user.registrationCreated,
        emailBound: user.emailBound,
      });
      return {
        location: this.webCallbackUrl(request, { code: exchangeCode }),
        setCookie: this.exchangeCookie(
          exchangeBinding,
          Math.max(
            1,
            Math.floor((exchangeExpiresAt.getTime() - Date.now()) / 1000),
          ),
          request,
        ),
        clearCookie: this.clearStateCookie(provider, request),
      } satisfies OAuthRedirectResult;
    } catch (error) {
      const reason = this.failureReason(error);
      await this.writeFailureAudit(
        'auth.oauth.callback.failed',
        request,
        provider,
        reason,
      );
      this.logFailure('callback', provider, request, error);
      return {
        location: this.webCallbackUrl(request, {
          error: this.publicErrorCode(error),
        }),
        clearCookie: this.clearStateCookie(provider, request),
      } satisfies OAuthRedirectResult;
    }
  }

  async exchange(code: string, request: AuthenticatedRequest) {
    try {
      if (
        code.length < 32 ||
        code.length > 256 ||
        !/^[A-Za-z0-9_-]+$/.test(code)
      ) {
        throw new OAuthFlowError('exchange_code_invalid');
      }

      const codeHash = this.hash(code);
      const exchangeCode = await this.prisma.oAuthExchangeCode.findUnique({
        where: { codeHash },
      });
      if (
        !exchangeCode ||
        !exchangeCode.bindingHash ||
        exchangeCode.consumedAt ||
        exchangeCode.expiresAt <= new Date()
      ) {
        throw new OAuthFlowError('exchange_code_invalid');
      }

      const exchangeBinding = this.cookieValue(
        request.headers.cookie,
        this.exchangeCookieName(),
      );
      if (
        !exchangeBinding ||
        !this.safeEqual(
          this.hash(exchangeBinding),
          exchangeCode.bindingHash,
        )
      ) {
        throw new OAuthFlowError('exchange_binding_invalid');
      }

      const consumed = await this.prisma.oAuthExchangeCode.updateMany({
        where: {
          id: exchangeCode.id,
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { consumedAt: new Date() },
      });
      if (consumed.count !== 1) {
        throw new OAuthFlowError('exchange_code_invalid');
      }

      const session = await this.authService.issueOAuthSession(
        exchangeCode.userId,
        request,
      );
      if ('mfaRequired' in session) {
        return session;
      }
      await this.writeAudit('auth.oauth.login.succeeded', request, {
        provider: exchangeCode.provider,
        userId: exchangeCode.userId,
        appId: session.activeContext?.appId,
        tenantId: session.activeContext?.tenantId,
        sessionId: session.sessionId,
      });
      return session;
    } catch (error) {
      await this.writeFailureAudit(
        'auth.oauth.login.failed',
        request,
        'oauth',
        this.failureReason(error),
      );
      this.logFailure('exchange', 'oauth', request, error);
      throw new UnauthorizedException(
        'OAuth exchange code is invalid or expired',
      );
    }
  }

  private async exchangeAuthorizationCode(input: {
    definition: OAuthProviderDefinition;
    providerPolicy: OAuthProviderPolicy;
    clientSecret: string;
    authorizationCode: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<OAuthTokenSet> {
    const response = await this.requestJson(
      input.definition.tokenEndpoint,
      {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: input.authorizationCode,
          redirect_uri: input.redirectUri,
          client_id: input.providerPolicy.clientId,
          client_secret: input.clientSecret,
          code_verifier: input.codeVerifier,
        }),
      },
      'token_exchange_failed',
    );
    const accessToken = this.stringValue(response.access_token);
    const tokenType = this.stringValue(response.token_type);
    if (
      !accessToken ||
      accessToken.length > 8192 ||
      !tokenType ||
      tokenType.toLowerCase() !== 'bearer'
    ) {
      throw new OAuthFlowError('token_response_invalid');
    }
    const idToken = this.stringValue(response.id_token);
    if (idToken && idToken.length > 32768) {
      throw new OAuthFlowError('token_response_invalid');
    }
    return { accessToken, idToken };
  }

  private async resolveIdentity(
    definition: OAuthProviderDefinition,
    providerPolicy: OAuthProviderPolicy,
    tokenSet: OAuthTokenSet,
    nonce: string,
  ): Promise<OAuthIdentityProfile> {
    const userInfo = await this.requestJson(
      definition.userInfoEndpoint,
      {
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${tokenSet.accessToken}`,
          'user-agent': 'OpenMole-OAuth/1.0',
        },
      },
      'userinfo_failed',
    );

    if (definition.kind === 'github') {
      return this.resolveGithubIdentity(
        definition,
        userInfo,
        tokenSet.accessToken,
      );
    }

    const subject = this.stringValue(userInfo.sub);
    const email = this.normalizeEmail(this.stringValue(userInfo.email));
    if (
      !subject ||
      subject.length > 512 ||
      !email ||
      userInfo.email_verified !== true
    ) {
      throw new OAuthFlowError('email_unverified');
    }
    if (!tokenSet.idToken) {
      throw new OAuthFlowError('id_token_missing');
    }

    const claims = await this.validateIdToken(
      definition,
      tokenSet.idToken,
      tokenSet.accessToken,
      providerPolicy.clientId,
      nonce,
    );
    if (this.stringValue(claims.sub) !== subject) {
      throw new OAuthFlowError('id_token_subject_mismatch');
    }
    const idTokenEmail = this.stringValue(claims.email);
    if (idTokenEmail && this.normalizeEmail(idTokenEmail) !== email) {
      throw new OAuthFlowError('id_token_email_mismatch');
    }
    if (claims.email_verified === false) {
      throw new OAuthFlowError('email_unverified');
    }

    return {
      providerAccountId: subject,
      email,
      displayName: this.optionalText(
        this.stringValue(userInfo.name) ?? this.stringValue(claims.name),
        200,
      ),
      avatarUrl: this.optionalUrl(this.stringValue(userInfo.picture)),
    };
  }

  private async resolveGithubIdentity(
    definition: OAuthProviderDefinition,
    userInfo: Record<string, unknown>,
    accessToken: string,
  ): Promise<OAuthIdentityProfile> {
    const accountId =
      typeof userInfo.id === 'number' || typeof userInfo.id === 'string'
        ? String(userInfo.id)
        : undefined;
    if (!accountId || accountId.length > 256 || !definition.emailEndpoint) {
      throw new OAuthFlowError('userinfo_invalid');
    }

    const emails = await this.requestJson(
      definition.emailEndpoint,
      {
        headers: {
          accept: 'application/json',
          authorization: `Bearer ${accessToken}`,
          'user-agent': 'OpenMole-OAuth/1.0',
        },
      },
      'email_lookup_failed',
    );
    const emailList = Array.isArray(emails)
      ? emails
      : Array.isArray((emails as { emails?: unknown }).emails)
        ? ((emails as { emails: unknown[] }).emails)
        : [];
    const verifiedEmail = emailList
      .filter(
        (entry): entry is Record<string, unknown> =>
          Boolean(entry) && typeof entry === 'object' && !Array.isArray(entry),
      )
      .filter(
        (entry) =>
          entry.verified === true &&
          typeof entry.email === 'string' &&
          Boolean(entry.email),
      )
      .sort(
        (left, right) =>
          Number(right.primary === true) - Number(left.primary === true),
      )[0];
    const email = this.normalizeEmail(
      verifiedEmail ? this.stringValue(verifiedEmail.email) : undefined,
    );
    if (!email) {
      throw new OAuthFlowError('email_unverified');
    }

    return {
      providerAccountId: accountId,
      email,
      displayName: this.optionalText(
        this.stringValue(userInfo.name) ?? this.stringValue(userInfo.login),
        200,
      ),
      avatarUrl: this.optionalUrl(this.stringValue(userInfo.avatar_url)),
    };
  }

  private async validateIdToken(
    definition: OAuthProviderDefinition,
    idToken: string,
    accessToken: string,
    clientId: string,
    nonce: string,
  ) {
    const parts = idToken.split('.');
    if (
      parts.length !== 3 ||
      parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))
    ) {
      throw new OAuthFlowError('id_token_invalid');
    }
    const header = this.decodeJwtObject(parts[0]);
    const claims = this.decodeJwtObject(parts[1]);
    if (
      header.alg !== 'RS256' ||
      typeof header.kid !== 'string' ||
      (header.typ !== undefined && header.typ !== 'JWT') ||
      header.crit !== undefined ||
      !definition.jwksUri ||
      !definition.issuers?.length
    ) {
      throw new OAuthFlowError('id_token_invalid');
    }

    const key = await this.signingKey(definition.jwksUri, header.kid);
    const validSignature = verifySignature(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      key,
      Buffer.from(parts[2], 'base64url'),
    );
    if (!validSignature) {
      throw new OAuthFlowError('id_token_invalid');
    }

    const now = Math.floor(Date.now() / 1000);
    const audiences = Array.isArray(claims.aud)
      ? claims.aud.filter(
          (audience): audience is string => typeof audience === 'string',
        )
      : typeof claims.aud === 'string'
        ? [claims.aud]
        : [];
    const issuedAt = this.numericDate(claims.iat);
    const expiresAt = this.numericDate(claims.exp);
    const notBefore = this.numericDate(claims.nbf);
    if (
      !definition.issuers.includes(String(claims.iss ?? '')) ||
      !audiences.includes(clientId) ||
      (audiences.length > 1 && claims.azp !== clientId) ||
      (typeof claims.azp === 'string' && claims.azp !== clientId) ||
      claims.nonce !== nonce ||
      typeof claims.sub !== 'string' ||
      !claims.sub ||
      issuedAt === undefined ||
      expiresAt === undefined ||
      issuedAt > now + 60 ||
      issuedAt < now - 900 ||
      expiresAt <= now ||
      (notBefore !== undefined && notBefore > now + 60)
    ) {
      throw new OAuthFlowError('id_token_invalid');
    }
    if (claims.email_verified === false) {
      throw new OAuthFlowError('email_unverified');
    }
    if (
      typeof claims.at_hash === 'string' &&
      !this.matchesAccessTokenHash(claims.at_hash, accessToken)
    ) {
      throw new OAuthFlowError('id_token_invalid');
    }
    return claims;
  }

  private async signingKey(jwksUri: string, keyId: string) {
    let keys = await this.jwksKeys(jwksUri);
    let jwk = this.selectSigningKey(keys, keyId);
    if (!jwk) {
      keys = await this.jwksKeys(jwksUri, true);
      jwk = this.selectSigningKey(keys, keyId);
    }
    if (!jwk) {
      throw new OAuthFlowError('id_token_key_not_found');
    }
    try {
      return createPublicKey({
        key: jwk as JsonWebKey,
        format: 'jwk',
      });
    } catch {
      throw new OAuthFlowError('id_token_key_invalid');
    }
  }

  private selectSigningKey(
    keys: Record<string, unknown>[],
    keyId: string,
  ) {
    return keys.find(
      (key) =>
        key.kid === keyId &&
        key.kty === 'RSA' &&
        typeof key.n === 'string' &&
        typeof key.e === 'string' &&
        (key.use === undefined || key.use === 'sig') &&
        (key.alg === undefined || key.alg === 'RS256'),
    );
  }

  private async jwksKeys(jwksUri: string, force = false) {
    const cached = this.jwksCache.get(jwksUri);
    if (!force && cached && cached.expiresAt > Date.now()) {
      return cached.keys;
    }
    const response = await this.requestJson(
      jwksUri,
      { headers: { accept: 'application/json' } },
      'jwks_fetch_failed',
    );
    const keys = Array.isArray(response.keys)
      ? response.keys.filter(
          (key): key is Record<string, unknown> =>
            Boolean(key) && typeof key === 'object' && !Array.isArray(key),
        )
      : [];
    if (!keys.length) {
      throw new OAuthFlowError('jwks_invalid');
    }
    this.jwksCache.set(jwksUri, {
      keys,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
    return keys;
  }

  private async resolveOAuthUser(
    provider: string,
    identity: OAuthIdentityProfile,
    registrationEnabled: boolean,
  ): Promise<OAuthUserResolution> {
    const existingBinding = await this.prisma.oAuthIdentity.findUnique({
      where: {
        provider_providerAccountId: {
          provider,
          providerAccountId: identity.providerAccountId,
        },
      },
    });
    if (existingBinding) {
      const user = await this.prisma.user.findUnique({
        where: { id: existingBinding.userId },
      });
      this.assertActiveUser(user);
      await this.prisma.oAuthIdentity.update({
        where: { id: existingBinding.id },
        data: this.identityData(identity),
      });
      await this.markMatchingEmailVerified(user, identity.email);
      return {
        userId: user.id,
        registrationCreated: false,
        emailBound: false,
      };
    }

    const existingUser = await this.findUserByEmail(identity.email);
    if (existingUser) {
      this.assertActiveUser(existingUser);
      const binding = await this.upsertIdentity(
        provider,
        identity,
        existingUser.id,
      );
      const user =
        binding.userId === existingUser.id
          ? existingUser
          : await this.prisma.user.findUnique({
              where: { id: binding.userId },
            });
      this.assertActiveUser(user);
      await this.markMatchingEmailVerified(user, identity.email);
      return {
        userId: user.id,
        registrationCreated: false,
        emailBound: true,
      };
    }

    if (!registrationEnabled) {
      throw new OAuthFlowError(
        'registration_disabled',
        'oauth_registration_disabled',
      );
    }

    const passwordHash = await bcrypt.hash(
      randomBytes(32).toString('base64url'),
      12,
    );
    try {
      const user = await this.prisma.$transaction(async (transaction) => {
        const created = await transaction.user.create({
          data: {
            email: identity.email,
            emailVerifiedAt: new Date(),
            passwordHash,
            displayName: (
              identity.displayName ?? identity.email.split('@')[0]
            ).slice(0, 200),
            avatarUrl: identity.avatarUrl,
          },
        });
        await transaction.oAuthIdentity.create({
          data: {
            provider,
            providerAccountId: identity.providerAccountId,
            userId: created.id,
            ...this.identityData(identity),
          },
        });
        return created;
      });
      return {
        userId: user.id,
        registrationCreated: true,
        emailBound: false,
      };
    } catch (error) {
      if (!this.isUniqueConstraint(error)) throw error;
      return this.recoverConcurrentBinding(provider, identity);
    }
  }

  private async recoverConcurrentBinding(
    provider: string,
    identity: OAuthIdentityProfile,
  ): Promise<OAuthUserResolution> {
    const binding = await this.prisma.oAuthIdentity.findUnique({
      where: {
        provider_providerAccountId: {
          provider,
          providerAccountId: identity.providerAccountId,
        },
      },
    });
    if (binding) {
      const user = await this.prisma.user.findUnique({
        where: { id: binding.userId },
      });
      this.assertActiveUser(user);
      await this.markMatchingEmailVerified(user, identity.email);
      return {
        userId: user.id,
        registrationCreated: false,
        emailBound: false,
      };
    }

    const user = await this.findUserByEmail(identity.email);
    this.assertActiveUser(user);
    const rebound = await this.upsertIdentity(provider, identity, user.id);
    const resolved = await this.prisma.user.findUnique({
      where: { id: rebound.userId },
    });
    this.assertActiveUser(resolved);
    await this.markMatchingEmailVerified(resolved, identity.email);
    return {
      userId: resolved.id,
      registrationCreated: false,
      emailBound: true,
    };
  }

  private async findUserByEmail(email: string) {
    const exact = await this.prisma.user.findUnique({
      where: { email },
    });
    if (exact) return exact;
    const candidates = await this.prisma.user.findMany({
      where: {
        email: { equals: email, mode: 'insensitive' },
        deletedAt: null,
      },
      orderBy: { createdAt: 'asc' },
      take: 2,
    });
    if (candidates.length > 1) {
      throw new OAuthFlowError(
        'email_ambiguous',
        'oauth_account_conflict',
      );
    }
    return candidates[0] ?? null;
  }

  private upsertIdentity(
    provider: string,
    identity: OAuthIdentityProfile,
    userId: string,
  ): Promise<OAuthBinding> {
    return this.prisma.oAuthIdentity.upsert({
      where: {
        provider_providerAccountId: {
          provider,
          providerAccountId: identity.providerAccountId,
        },
      },
      create: {
        provider,
        providerAccountId: identity.providerAccountId,
        userId,
        ...this.identityData(identity),
      },
      update: this.identityData(identity),
      select: { userId: true },
    });
  }

  private identityData(identity: OAuthIdentityProfile) {
    return {
      email: identity.email,
      displayName: identity.displayName,
      avatarUrl: identity.avatarUrl,
      lastLoginAt: new Date(),
    };
  }

  private assertActiveUser(
    user:
      | {
          id: string;
          status: string;
          deletedAt: Date | null;
          email?: string | null;
          emailVerifiedAt?: Date | null;
        }
      | null,
  ): asserts user is {
    id: string;
    status: string;
    deletedAt: Date | null;
    email?: string | null;
    emailVerifiedAt?: Date | null;
  } {
    if (!user || user.status !== 'active' || user.deletedAt) {
      throw new OAuthFlowError('account_inactive');
    }
  }

  private async markMatchingEmailVerified(
    user: {
      id: string;
      email?: string | null;
      emailVerifiedAt?: Date | null;
    },
    verifiedEmail: string,
  ) {
    if (
      user.emailVerifiedAt ||
      !user.email ||
      user.email.trim().toLowerCase() !== verifiedEmail.trim().toLowerCase()
    ) {
      return;
    }
    const delegate = this.prisma.user as unknown as {
      update?: (args: {
        where: { id: string };
        data: { emailVerifiedAt: Date };
      }) => Promise<unknown>;
    };
    if (typeof delegate.update !== 'function') return;
    await delegate.update({
      where: { id: user.id },
      data: { emailVerifiedAt: new Date() },
    });
  }

  private enabledProviderPolicy(
    policy: StoredAuthPolicy,
    provider: string,
  ) {
    const providerPolicy = policy.oauthProviders.find(
      (candidate) => candidate.provider === provider && candidate.enabled,
    );
    if (!providerPolicy) {
      throw new OAuthFlowError('provider_not_enabled');
    }
    return providerPolicy;
  }

  private async clientSecret(provider: string) {
    try {
      const secret = await this.authPolicy.resolveOAuthClientSecret(provider);
      if (!secret?.trim()) {
        throw new OAuthFlowError('provider_configuration_invalid');
      }
      return secret.trim();
    } catch (error) {
      if (error instanceof OAuthFlowError) throw error;
      throw new OAuthFlowError('provider_configuration_invalid');
    }
  }

  private providerDefinition(provider: string) {
    const definition = getOAuthProviderDefinition(provider);
    if (!definition) {
      throw new OAuthFlowError('provider_not_supported');
    }
    return definition;
  }

  private resolveCallbackUri(
    provider: string,
    providerPolicy: OAuthProviderPolicy,
    request: AuthenticatedRequest,
  ) {
    const configured = providerPolicy.redirectUri?.trim();
    if (configured) {
      return this.validAbsoluteUrl(configured);
    }
    const callbackBase =
      this.config.get<string>('OAUTH_CALLBACK_BASE_URL')?.trim() ||
      this.requestOrigin(request);
    const url = new URL(
      `/auth/oauth/${encodeURIComponent(provider)}/callback`,
      callbackBase,
    );
    return this.validAbsoluteUrl(url.toString());
  }

  private webCallbackUrl(
    request: AuthenticatedRequest,
    params: Record<string, string | undefined>,
  ) {
    const configured =
      this.config.get<string>('OAUTH_WEB_CALLBACK_URL')?.trim() ||
      '/#/auth/oauth/callback';
    let url: URL;
    try {
      const candidate = new URL(configured, this.requestOrigin(request));
      if (
        (candidate.protocol !== 'https:' &&
          candidate.protocol !== 'http:') ||
        candidate.username ||
        candidate.password
      ) {
        throw new Error('invalid callback URL');
      }
      url = candidate;
    } catch {
      url = new URL('/#/auth/oauth/callback', this.requestOrigin(request));
    }

    const values = Object.entries({
      ...params,
      request_id: request.requestId,
    }).filter((entry): entry is [string, string] => Boolean(entry[1]));
    if (url.hash) {
      const [path, existingQuery = ''] = url.hash.slice(1).split('?', 2);
      const query = new URLSearchParams(existingQuery);
      for (const [key, value] of values) query.set(key, value);
      url.hash = `/${path.replace(/^\/+/, '')}?${query.toString()}`;
    } else {
      for (const [key, value] of values) url.searchParams.set(key, value);
    }
    return url.toString();
  }

  private requestOrigin(request: AuthenticatedRequest) {
    const protocol = request.protocol ?? 'http';
    const host =
      request.get?.('host') ??
      (Array.isArray(request.headers.host)
        ? request.headers.host[0]
        : request.headers.host);
    if (!host || (protocol !== 'http' && protocol !== 'https')) {
      throw new OAuthFlowError('request_origin_invalid');
    }
    return `${protocol}://${host}`;
  }

  private stateCookieName(provider: string) {
    return `openmole_oauth_state_${provider}`;
  }

  private stateCookie(
    provider: string,
    state: string,
    maxAgeSeconds: number,
    request: AuthenticatedRequest,
  ) {
    return [
      `${this.stateCookieName(provider)}=${state}`,
      `Path=/auth/oauth/${provider}`,
      `Max-Age=${maxAgeSeconds}`,
      'HttpOnly',
      'SameSite=Lax',
      ...(request.protocol === 'https' ? ['Secure'] : []),
    ].join('; ');
  }

  private clearStateCookie(
    provider: string,
    request: AuthenticatedRequest,
  ) {
    return [
      `${this.stateCookieName(provider)}=`,
      `Path=/auth/oauth/${provider}`,
      'Max-Age=0',
      'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'HttpOnly',
      'SameSite=Lax',
      ...(request.protocol === 'https' ? ['Secure'] : []),
    ].join('; ');
  }

  private exchangeCookieName() {
    return 'openmole_oauth_exchange';
  }

  private exchangeCookie(
    binding: string,
    maxAgeSeconds: number,
    request: AuthenticatedRequest,
  ) {
    return [
      `${this.exchangeCookieName()}=${binding}`,
      'Path=/auth/oauth/exchange',
      `Max-Age=${maxAgeSeconds}`,
      'HttpOnly',
      'SameSite=Lax',
      ...(request.protocol === 'https' ? ['Secure'] : []),
    ].join('; ');
  }

  clearExchangeCookie(request: AuthenticatedRequest) {
    return [
      `${this.exchangeCookieName()}=`,
      'Path=/auth/oauth/exchange',
      'Max-Age=0',
      'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
      'HttpOnly',
      'SameSite=Lax',
      ...(request.protocol === 'https' ? ['Secure'] : []),
    ].join('; ');
  }

  private cookieValue(
    header: string | string[] | undefined,
    name: string,
  ) {
    const value = Array.isArray(header) ? header.join(';') : header;
    if (!value) return undefined;
    for (const entry of value.split(';')) {
      const separator = entry.indexOf('=');
      if (separator < 0) continue;
      if (entry.slice(0, separator).trim() === name) {
        return entry.slice(separator + 1).trim();
      }
    }
    return undefined;
  }

  private safeEqual(left: string, right: string) {
    const leftBuffer = Buffer.from(left);
    const rightBuffer = Buffer.from(right);
    return (
      leftBuffer.length === rightBuffer.length &&
      timingSafeEqual(leftBuffer, rightBuffer)
    );
  }

  private validAbsoluteUrl(value: string) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new OAuthFlowError('provider_configuration_invalid');
    }
    if (
      (url.protocol !== 'https:' && url.protocol !== 'http:') ||
      url.username ||
      url.password
    ) {
      throw new OAuthFlowError('provider_configuration_invalid');
    }
    return url.toString();
  }

  private async requestJson(
    url: string,
    init: RequestInit,
    reason: string,
    maxBytes = 131_072,
  ): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(
          this.integerConfig('OAUTH_REQUEST_TIMEOUT_MS', 8000, 1000, 30_000),
        ),
      });
    } catch {
      throw new OAuthFlowError(reason);
    }
    const text = await response.text().catch(() => '');
    if (Buffer.byteLength(text, 'utf8') > maxBytes) {
      throw new OAuthFlowError(reason);
    }
    if (!response.ok) {
      throw new OAuthFlowError(reason);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new OAuthFlowError(reason);
    }
    if (!parsed || typeof parsed !== 'object') {
      throw new OAuthFlowError(reason);
    }
    if (Array.isArray(parsed)) {
      return { emails: parsed };
    }
    return parsed as Record<string, unknown>;
  }

  private decodeJwtObject(value: string) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    } catch {
      throw new OAuthFlowError('id_token_invalid');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new OAuthFlowError('id_token_invalid');
    }
    return parsed as Record<string, unknown>;
  }

  private matchesAccessTokenHash(atHash: string, accessToken: string) {
    const digest = createHash('sha256').update(accessToken).digest();
    const expected = digest.subarray(0, digest.length / 2);
    const actual = Buffer.from(atHash, 'base64url');
    return (
      actual.length === expected.length &&
      timingSafeEqual(actual, expected)
    );
  }

  private numericDate(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value)
      ? value
      : undefined;
  }

  private stringValue(value: unknown) {
    return typeof value === 'string' && value.trim()
      ? value.trim()
      : undefined;
  }

  private optionalText(value: string | undefined, maxLength: number) {
    return value?.trim().slice(0, maxLength) || undefined;
  }

  private optionalUrl(value: string | undefined) {
    if (!value || value.length > 2048) return undefined;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' || url.protocol === 'http:'
        ? url.toString()
        : undefined;
    } catch {
      return undefined;
    }
  }

  private normalizeEmail(value: string | undefined) {
    const email = value?.trim().toLowerCase();
    return email &&
      email.length <= 320 &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
      ? email
      : undefined;
  }

  private queryValue(value: unknown) {
    return typeof value === 'string' && value.length <= 4096
      ? value
      : undefined;
  }

  private safeProviderName(provider: string) {
    const normalized = provider.trim().toLowerCase();
    return /^[a-z][a-z0-9_-]{1,31}$/.test(normalized)
      ? normalized
      : 'unknown';
  }

  private hash(value: string) {
    // State, binding, and exchange codes are random 256-bit values. A keyed
    // digest provides deterministic database lookup without storing plaintext.
    const key =
      this.config.get<string>('AUTH_CONFIG_ENCRYPTION_KEY') ??
      this.config.get<string>('JWT_SECRET') ??
      'openmole-oauth-local-key';
    return createHmac('sha256', key).update(value).digest('hex');
  }

  private integerConfig(
    key: string,
    fallback: number,
    minimum: number,
    maximum: number,
  ) {
    const parsed = Number(this.config.get<string | number>(key));
    return Number.isInteger(parsed)
      ? Math.min(maximum, Math.max(minimum, parsed))
      : fallback;
  }

  private failureReason(error: unknown) {
    return error instanceof OAuthFlowError ? error.reason : 'unexpected_error';
  }

  private publicErrorCode(error: unknown) {
    if (!(error instanceof OAuthFlowError)) return 'oauth_failed';
    if (error.publicCode !== 'oauth_failed') return error.publicCode;
    switch (error.reason) {
      case 'state_invalid':
        return 'oauth_session_expired';
      case 'account_inactive':
        return 'oauth_account_inactive';
      case 'email_unverified':
        return 'oauth_email_unverified';
      case 'email_ambiguous':
        return 'oauth_account_conflict';
      case 'provider_not_enabled':
      case 'provider_not_supported':
      case 'provider_configuration_invalid':
      case 'request_origin_invalid':
        return 'oauth_unavailable';
      default:
        return 'oauth_failed';
    }
  }

  private isUniqueConstraint(error: unknown) {
    return (
      error !== null &&
      error !== undefined &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }

  private logFailure(
    stage: string,
    provider: string,
    request: AuthenticatedRequest,
    error: unknown,
  ) {
    if (error instanceof OAuthFlowError) return;
    this.logger.warn(
      JSON.stringify({
        event: 'auth.oauth.failed',
        stage,
        provider,
        requestId: request.requestId,
      }),
    );
  }

  private async writeFailureAudit(
    action: string,
    request: AuthenticatedRequest,
    provider: string,
    reason: string,
  ) {
    await this.writeAudit(action, request, {
      provider,
      reason,
    }).catch(() => undefined);
  }

  private writeAudit(
    action: string,
    request: AuthenticatedRequest,
    detail: Record<string, unknown>,
  ) {
    const userId =
      typeof detail.userId === 'string' ? detail.userId : undefined;
    return this.audit.writeSecurityEvent({
      action,
      resource: 'auth',
      userId,
      appId:
        typeof detail.appId === 'string' ? detail.appId : undefined,
      tenantId:
        typeof detail.tenantId === 'string' ? detail.tenantId : null,
      ip: request.ip,
      userAgent: request.get?.('user-agent'),
      requestId: request.requestId,
      after: detail,
    });
  }
}
