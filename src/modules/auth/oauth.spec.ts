import assert from 'node:assert/strict';
import {
  createHash,
  createHmac,
  generateKeyPairSync,
  JsonWebKey,
  sign,
} from 'node:crypto';
import { test } from 'node:test';
import { RATE_LIMIT_METADATA } from '../../common/decorators/rate-limit.decorator';
import { HttpLoggingInterceptor } from '../../common/interceptors/http-logging.interceptor';
import { AuthenticatedRequest } from '../../common/types/authenticated-request';
import { getOAuthProviderDefinition } from './oauth-provider.registry';
import { OAuthController } from './oauth.controller';
import { OAuthService } from './oauth.service';
import { StoredAuthPolicy } from './auth-policy.types';

const request: AuthenticatedRequest = {
  headers: {
    host: 'admin.example.com',
    'user-agent': 'oauth-test',
  },
  method: 'GET',
  protocol: 'https',
  ip: '127.0.0.1',
  requestId: 'request-oauth-1',
  get(name: string) {
    return this.headers[name] as string | undefined;
  },
};

function policy(
  provider: 'github' | 'google',
  registrationEnabled = false,
): StoredAuthPolicy {
  return {
    emailPasswordEnabled: true,
    registrationEnabled,
    passwordMinLength: 8,
    loginLockoutThreshold: 5,
    loginLockoutMinutes: 15,
    sessionHours: 168,
    oauthProviders: [
      {
        provider,
        enabled: true,
        clientId: `${provider}-client`,
        clientSecretCiphertext: 'encrypted-secret',
        scopes:
          provider === 'github'
            ? ['read:user']
            : ['openid', 'email'],
        redirectUri: `https://admin.example.com/auth/oauth/${provider}/callback`,
      },
    ],
  };
}

function policyService(storedPolicy: StoredAuthPolicy) {
  return {
    getStoredPolicy: async () => storedPolicy,
    resolveOAuthClientSecret: async () => 'provider-secret',
    sealOAuthTransientValue: (value: string) => `sealed:${value}`,
    openOAuthTransientValue: (value: string) =>
      value.replace(/^sealed:/, ''),
  };
}

function auditService(entries: Array<Record<string, unknown>>) {
  return {
    writeSecurityEvent: async (entry: Record<string, unknown>) => {
      entries.push(entry);
      return entry;
    },
  };
}

function responseJson(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function callbackRequest(provider: string, state: string) {
  return {
    ...request,
    headers: {
      ...request.headers,
      cookie: `openmole_oauth_state_${provider}=${state}`,
    },
  };
}

function cookieRequest(cookie: string) {
  return {
    ...request,
    headers: {
      ...request.headers,
      cookie,
    },
  };
}

function cookieValue(setCookie: string | undefined, name: string) {
  const pair = setCookie
    ?.split(';')
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(`${name}=`));
  return pair?.slice(name.length + 1);
}

function callbackParams(location: string) {
  const url = new URL(location);
  const query = url.hash.split('?')[1] ?? url.search.slice(1);
  return new URLSearchParams(query);
}

function base64Url(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function oauthHash(value: string) {
  return createHmac('sha256', 'openmole-oauth-local-key')
    .update(value)
    .digest('hex');
}

test('OAuth public endpoints declare IP rate limits', () => {
  const start = Reflect.getMetadata(
    RATE_LIMIT_METADATA,
    OAuthController.prototype.start,
  ) as { limit: number; windowSec: number; keyBy: string } | undefined;
  const callback = Reflect.getMetadata(
    RATE_LIMIT_METADATA,
    OAuthController.prototype.callback,
  ) as { limit: number; windowSec: number; keyBy: string } | undefined;
  const exchange = Reflect.getMetadata(
    RATE_LIMIT_METADATA,
    OAuthController.prototype.exchange,
  ) as { limit: number; windowSec: number; keyBy: string } | undefined;
  assert.deepEqual(start, {
    name: 'auth.oauth.start',
    limit: 20,
    windowSec: 60,
    keyBy: 'ip',
  });
  assert.deepEqual(callback, {
    name: 'auth.oauth.callback',
    limit: 30,
    windowSec: 60,
    keyBy: 'ip',
  });
  assert.deepEqual(exchange, {
    name: 'auth.oauth.exchange',
    limit: 20,
    windowSec: 60,
    keyBy: 'ip',
  });
});

test('OAuth callback query strings are redacted from access logs', () => {
  const interceptor = new HttpLoggingInterceptor();
  const path = (
    interceptor as unknown as {
      logPath: (request: AuthenticatedRequest) => string;
    }
  ).logPath({
    ...request,
    originalUrl:
      '/auth/oauth/google/callback?code=provider-code&state=provider-state',
  });
  assert.equal(path, '/auth/oauth/google/callback?redacted');
  assert.equal(path.includes('provider-code'), false);
  assert.equal(path.includes('provider-state'), false);
});

test('OAuthService starts Google authorization with state, nonce, and PKCE S256', async () => {
  const storedPolicy = policy('google');
  let authorizationData: Record<string, unknown> | undefined;
  const auditEntries: Array<Record<string, unknown>> = [];
  const prisma = {
    oAuthAuthorizationRequest: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        authorizationData = data;
        return { id: 'authorization-1', ...data };
      },
    },
  };
  const service = new OAuthService(
    prisma as never,
    { get: () => undefined } as never,
    policyService(storedPolicy) as never,
    {} as never,
    auditService(auditEntries) as never,
  );

  const result = await service.start('google', request);
  const url = new URL(result.location);
  const state = url.searchParams.get('state');
  const nonce = url.searchParams.get('nonce');
  const challenge = url.searchParams.get('code_challenge');
  assert.ok(state);
  assert.ok(nonce);
  assert.ok(challenge);
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('client_secret'), null);
  assert.equal(url.searchParams.get('scope'), 'openid email');
  assert.equal(
    authorizationData?.stateHash,
    oauthHash(state),
  );
  assert.equal(authorizationData?.nonce, nonce);
  assert.match(String(authorizationData?.codeVerifierCiphertext), /^sealed:/);
  const verifier = String(authorizationData?.codeVerifierCiphertext).replace(
    /^sealed:/,
    '',
  );
  assert.equal(
    challenge,
    createHash('sha256').update(verifier).digest('base64url'),
  );
  assert.equal(auditEntries.at(-1)?.action, 'auth.oauth.start');
  assert.equal(JSON.stringify(auditEntries).includes(verifier), false);
  assert.match(
    result.setCookie ?? '',
    /HttpOnly; SameSite=Lax/,
  );
  assert.match(result.setCookie ?? '', /Path=\/auth\/oauth\/google/);
  assert.match(result.setCookie ?? '', /Max-Age=600/);
});

test('OAuthService validates Google OIDC, binds a verified email, and consumes exchange codes once', async () => {
  const storedPolicy = policy('google');
  const state = 's'.repeat(43);
  const nonce = 'n'.repeat(43);
  const verifier = 'v'.repeat(86);
  const authorizationCode = 'provider-authorization-code';
  const existingUser = {
    id: 'user-1',
    email: 'person@example.com',
    displayName: 'Person',
    status: 'active',
    deletedAt: null,
  };
  let consumedAt: Date | null = null;
  let exchangeRecord:
    | {
        id: string;
        codeHash: string;
        provider: string;
        userId: string;
        bindingHash: string;
        expiresAt: Date;
        consumedAt: Date | null;
      }
    | undefined;
  let exchangeConsumedAt: Date | null = null;
  let issuedSessions = 0;
  const auditEntries: Array<Record<string, unknown>> = [];

  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const jwk = publicKey.export({ format: 'jwk' }) as JsonWebKey;
  const now = Math.floor(Date.now() / 1000);
  const unsignedIdToken = `${base64Url({
    alg: 'RS256',
    kid: 'google-key-1',
    typ: 'JWT',
  })}.${base64Url({
    iss: 'https://accounts.google.com',
    aud: 'google-client',
    sub: 'google-subject-1',
    email: 'person@example.com',
    email_verified: true,
    nonce,
    iat: now,
    exp: now + 300,
  })}`;
  const idToken = `${unsignedIdToken}.${sign(
    'RSA-SHA256',
    Buffer.from(unsignedIdToken),
    privateKey,
  ).toString('base64url')}`;

  const prisma = {
    oAuthAuthorizationRequest: {
      findUnique: async () => ({
        id: 'authorization-1',
        stateHash: oauthHash(state),
        provider: 'google',
        codeVerifierCiphertext: `sealed:${verifier}`,
        nonce,
        redirectUri:
          'https://admin.example.com/auth/oauth/google/callback',
        expiresAt: new Date(Date.now() + 60_000),
        consumedAt,
      }),
      updateMany: async () => {
        if (consumedAt) return { count: 0 };
        consumedAt = new Date();
        return { count: 1 };
      },
    },
    oAuthIdentity: {
      findUnique: async () => null,
      upsert: async ({ create }: { create: { userId: string } }) => ({
        userId: create.userId,
      }),
    },
    user: {
      findUnique: async ({ where }: { where: Record<string, unknown> }) =>
        where.email === existingUser.email || where.id === existingUser.id
          ? existingUser
          : null,
      findMany: async () => [],
    },
    oAuthExchangeCode: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        exchangeRecord = {
          id: 'exchange-1',
          codeHash: String(data.codeHash),
          provider: String(data.provider),
          userId: String(data.userId),
          bindingHash: String(data.bindingHash),
          expiresAt: data.expiresAt as Date,
          consumedAt: null,
        };
        return exchangeRecord;
      },
      findUnique: async ({ where }: { where: { codeHash: string } }) =>
        exchangeRecord?.codeHash === where.codeHash
          ? { ...exchangeRecord, consumedAt: exchangeConsumedAt }
          : null,
      updateMany: async () => {
        if (exchangeConsumedAt) return { count: 0 };
        exchangeConsumedAt = new Date();
        return { count: 1 };
      },
    },
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://oauth2.googleapis.com/token') {
      const body = init?.body;
      assert.ok(body instanceof URLSearchParams);
      assert.equal(body.get('code'), authorizationCode);
      assert.equal(body.get('code_verifier'), verifier);
      assert.equal(body.get('client_secret'), 'provider-secret');
      assert.equal(
        body.get('redirect_uri'),
        'https://admin.example.com/auth/oauth/google/callback',
      );
      return responseJson({
        access_token: 'provider-access-token',
        token_type: 'Bearer',
        id_token: idToken,
      });
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      assert.equal(
        new Headers(init?.headers).get('authorization'),
        'Bearer provider-access-token',
      );
      return responseJson({
        sub: 'google-subject-1',
        email: 'Person@Example.com',
        email_verified: true,
        name: 'Person',
        picture: 'https://example.com/avatar.png',
      });
    }
    if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
      return responseJson({
        keys: [
          {
            ...jwk,
            kid: 'google-key-1',
            alg: 'RS256',
            use: 'sig',
          },
        ],
      });
    }
    throw new Error(`Unexpected fetch URL ${url}`);
  }) as typeof fetch;

  try {
    const service = new OAuthService(
      prisma as never,
      { get: () => undefined } as never,
      policyService(storedPolicy) as never,
      {
        issueOAuthSession: async () => {
          issuedSessions += 1;
          return {
            accessToken: 'jwt-token',
            sessionId: 'session-1',
            expiresAt: new Date(Date.now() + 60_000),
            user: existingUser,
            memberships: [],
            roles: [],
            activeContext: { appId: 'app-1', tenantId: null },
          };
        },
      } as never,
      auditService(auditEntries) as never,
    );

    const withoutStateCookie = await service.callback(
      'google',
      { state, code: authorizationCode },
      request,
    );
    assert.equal(
      callbackParams(withoutStateCookie.location).get('error'),
      'oauth_session_expired',
    );
    assert.equal(consumedAt, null);
    const result = await service.callback(
      'google',
      { state, code: authorizationCode },
      callbackRequest('google', state),
    );
    const params = callbackParams(result.location);
    const exchangeCode = params.get('code');
    assert.ok(exchangeCode);
    assert.equal(params.get('error'), null);
    assert.equal(
      exchangeRecord?.codeHash,
      oauthHash(exchangeCode),
    );
    assert.notEqual(exchangeRecord?.codeHash, exchangeCode);
    assert.equal(consumedAt instanceof Date, true);
    const exchangeBinding = cookieValue(
      result.setCookie,
      'openmole_oauth_exchange',
    );
    assert.ok(exchangeBinding);
    assert.match(result.setCookie ?? '', /Path=\/auth\/oauth\/exchange/);
    assert.match(result.setCookie ?? '', /HttpOnly; SameSite=Lax/);
    assert.match(result.clearCookie ?? '', /Max-Age=0/);
    assert.equal(auditEntries.at(-1)?.action, 'auth.oauth.callback.succeeded');
    assert.equal(
      JSON.stringify(auditEntries).includes('provider-access-token'),
      false,
    );
    assert.equal(JSON.stringify(auditEntries).includes(idToken), false);
    const replay = await service.callback(
      'google',
      { state, code: authorizationCode },
      callbackRequest('google', state),
    );
    assert.equal(
      callbackParams(replay.location).get('error'),
      'oauth_session_expired',
    );
    assert.equal(callbackParams(replay.location).get('code'), null);
    await assert.rejects(
      () =>
        (
          service as unknown as {
            validateIdToken: (
              definition: ReturnType<typeof getOAuthProviderDefinition>,
              token: string,
              accessToken: string,
              clientId: string,
              nonce: string,
            ) => Promise<unknown>;
          }
        ).validateIdToken(
          getOAuthProviderDefinition('google'),
          idToken,
          'provider-access-token',
          'google-client',
          'wrong-nonce',
        ),
      /id_token_invalid/,
    );

    await assert.rejects(
      () => service.exchange(exchangeCode, request),
      /invalid or expired/,
    );
    await assert.rejects(
      () =>
        service.exchange(
          exchangeCode,
          cookieRequest('openmole_oauth_exchange=wrong-binding'),
        ),
      /invalid or expired/,
    );
    assert.equal(exchangeConsumedAt, null);
    assert.equal(issuedSessions, 0);
    const session = await service.exchange(
      exchangeCode,
      cookieRequest(`openmole_oauth_exchange=${exchangeBinding}`),
    );
    assert.equal(session.accessToken, 'jwt-token');
    assert.equal(issuedSessions, 1);
    assert.equal(exchangeConsumedAt instanceof Date, true);
    await assert.rejects(
      () =>
        service.exchange(
          exchangeCode,
          cookieRequest(`openmole_oauth_exchange=${exchangeBinding}`),
        ),
      /invalid or expired/,
    );
    assert.equal(issuedSessions, 1);
    assert.equal(auditEntries.at(-1)?.action, 'auth.oauth.login.failed');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OAuthService binds a GitHub account using a primary verified email', async () => {
  const storedPolicy = policy('github');
  const state = 'g'.repeat(43);
  const nonce = 'x'.repeat(43);
  const user = {
    id: 'github-user',
    email: 'github@example.com',
    displayName: 'GitHub User',
    status: 'active',
    deletedAt: null,
  };
  let callbackAudit: Record<string, unknown> | undefined;
  const prisma = {
    oAuthAuthorizationRequest: {
      findUnique: async () => ({
        id: 'authorization-github',
        provider: 'github',
        codeVerifierCiphertext: 'sealed:github-verifier',
        nonce,
        redirectUri:
          'https://admin.example.com/auth/oauth/github/callback',
        expiresAt: new Date(Date.now() + 60_000),
        consumedAt: null,
      }),
      updateMany: async () => ({ count: 1 }),
    },
    oAuthIdentity: {
      findUnique: async () => ({ id: 'binding-1', userId: user.id }),
      update: async () => ({ id: 'binding-1', userId: user.id }),
    },
    user: {
      findUnique: async () => user,
    },
    oAuthExchangeCode: {
      create: async () => ({ id: 'exchange-github' }),
    },
  };
  const auditEntries: Array<Record<string, unknown>> = [];
  const audit = {
    writeSecurityEvent: async (entry: Record<string, unknown>) => {
      auditEntries.push(entry);
      callbackAudit = entry;
      return entry;
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://github.com/login/oauth/access_token') {
      const body = init?.body;
      assert.ok(body instanceof URLSearchParams);
      assert.equal(body.get('code_verifier'), 'github-verifier');
      return responseJson({
        access_token: 'github-access-token',
        token_type: 'bearer',
      });
    }
    if (url === 'https://api.github.com/user') {
      assert.equal(
        new Headers(init?.headers).get('authorization'),
        'Bearer github-access-token',
      );
      return responseJson({
        id: 12345,
        login: 'github-user',
        name: 'GitHub User',
        avatar_url: 'https://avatars.example.com/u/12345',
      });
    }
    if (url === 'https://api.github.com/user/emails') {
      assert.equal(
        new Headers(init?.headers).get('authorization'),
        'Bearer github-access-token',
      );
      return responseJson([
        {
          email: 'secondary@example.com',
          primary: false,
          verified: true,
        },
        {
          email: 'github@example.com',
          primary: true,
          verified: true,
        },
      ]);
    }
    throw new Error(`Unexpected fetch URL ${url}`);
  }) as typeof fetch;

  try {
    const service = new OAuthService(
      prisma as never,
      { get: () => undefined } as never,
      policyService(storedPolicy) as never,
      {} as never,
      audit as never,
    );
    const result = await service.callback(
      'github',
      { state, code: 'github-code' },
      callbackRequest('github', state),
    );
    assert.ok(callbackParams(result.location).get('code'));
    assert.equal(callbackAudit?.action, 'auth.oauth.callback.succeeded');
    assert.equal(
      JSON.stringify(callbackAudit).includes('github-access-token'),
      false,
    );
    assert.equal(
      JSON.stringify(auditEntries).includes('github@example.com'),
      true,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OAuthService sanitizes provider failures and never exposes upstream secrets', async () => {
  const storedPolicy = policy('google');
  const state = 'f'.repeat(43);
  const auditEntries: Array<Record<string, unknown>> = [];
  const prisma = {
    oAuthAuthorizationRequest: {
      findUnique: async () => ({
        id: 'authorization-failure',
        provider: 'google',
        codeVerifierCiphertext: 'sealed:failure-verifier',
        nonce: 'nonce',
        redirectUri:
          'https://admin.example.com/auth/oauth/google/callback',
        expiresAt: new Date(Date.now() + 60_000),
        consumedAt: null,
      }),
      updateMany: async () => ({ count: 1 }),
    },
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    responseJson(
      {
        error: 'invalid_grant',
        access_token: 'must-not-leak-provider-token',
        debug: 'provider-stack-detail',
      },
      400,
    )) as typeof fetch;

  try {
    const service = new OAuthService(
      prisma as never,
      { get: () => undefined } as never,
      policyService(storedPolicy) as never,
      {} as never,
      auditService(auditEntries) as never,
    );
    const result = await service.callback(
      'google',
      { state, code: 'provider-code' },
      callbackRequest('google', state),
    );
    const params = callbackParams(result.location);
    assert.equal(params.get('error'), 'oauth_failed');
    assert.equal(params.get('code'), null);
    assert.equal(params.get('request_id'), request.requestId);
    const serialized = JSON.stringify({
      location: result.location,
      auditEntries,
    });
    assert.equal(serialized.includes('must-not-leak-provider-token'), false);
    assert.equal(serialized.includes('provider-stack-detail'), false);
    assert.equal(auditEntries.at(-1)?.action, 'auth.oauth.callback.failed');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OAuth user creation follows the registration policy', async () => {
  const identity = {
    providerAccountId: 'subject-new',
    email: 'new@example.com',
    displayName: 'New User',
  };
  const deniedPrisma = {
    oAuthIdentity: { findUnique: async () => null },
    user: {
      findUnique: async () => null,
      findMany: async () => [],
    },
    $transaction: async () => {
      throw new Error('registration transaction must not run');
    },
  };
  const deniedService = new OAuthService(
    deniedPrisma as never,
    { get: () => undefined } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  await assert.rejects(
    () =>
      (
        deniedService as unknown as {
          resolveOAuthUser: (
            provider: string,
            identity: typeof identity,
            registrationEnabled: boolean,
          ) => Promise<unknown>;
        }
      ).resolveOAuthUser('google', identity, false),
    /registration_disabled/,
  );

  let identityCreated = false;
  const allowedPrisma = {
    oAuthIdentity: { findUnique: async () => null },
    user: {
      findUnique: async () => null,
      findMany: async () => [],
    },
    $transaction: async (
      callback: (transaction: unknown) => Promise<unknown>,
    ) =>
      callback({
        user: {
          create: async ({ data }: { data: Record<string, unknown> }) => ({
            id: 'new-user',
            ...data,
            status: 'active',
            deletedAt: null,
          }),
        },
        oAuthIdentity: {
          create: async () => {
            identityCreated = true;
            return { id: 'new-binding' };
          },
        },
      }),
  };
  const allowedService = new OAuthService(
    allowedPrisma as never,
    { get: () => undefined } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const result = await (
    allowedService as unknown as {
      resolveOAuthUser: (
        provider: string,
        identity: typeof identity,
        registrationEnabled: boolean,
      ) => Promise<{
        userId: string;
        registrationCreated: boolean;
      }>;
    }
  ).resolveOAuthUser('google', identity, true);
  assert.equal(result.userId, 'new-user');
  assert.equal(result.registrationCreated, true);
  assert.equal(identityCreated, true);
});

test('OAuth email binding fails closed when case-insensitive matches are ambiguous', async () => {
  const prisma = {
    oAuthIdentity: { findUnique: async () => null },
    user: {
      findUnique: async () => null,
      findMany: async () => [
        { id: 'user-a', status: 'active', deletedAt: null },
        { id: 'user-b', status: 'active', deletedAt: null },
      ],
    },
  };
  const service = new OAuthService(
    prisma as never,
    { get: () => undefined } as never,
    {} as never,
    {} as never,
    {} as never,
  );

  await assert.rejects(
    () =>
      (
        service as unknown as {
          resolveOAuthUser: (
            provider: string,
            identity: {
              providerAccountId: string;
              email: string;
            },
            registrationEnabled: boolean,
          ) => Promise<unknown>;
        }
      ).resolveOAuthUser(
        'google',
        {
          providerAccountId: 'ambiguous-subject',
          email: 'person@example.com',
        },
        true,
      ),
    /email_ambiguous/,
  );
});
