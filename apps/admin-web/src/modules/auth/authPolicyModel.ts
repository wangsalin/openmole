import {
  AuthPolicy,
  OAuthProviderPolicyUpdate,
} from '../../types/auth-admin';
import type { MfaPolicy } from '../../types/mfa';

export interface OAuthProviderDraft {
  provider: string;
  enabled: boolean;
  clientId: string;
  clientSecret: string;
  clearClientSecret: boolean;
  clientSecretConfigured: boolean;
  scopesText: string;
  redirectUri: string;
}

export interface AuthPolicyDraft {
  emailPasswordEnabled: boolean;
  registrationEnabled: boolean;
  passwordMinLength: number;
  loginLockoutThreshold: number;
  loginLockoutMinutes: number;
  sessionHours: number;
  mfaPolicy: MfaPolicy;
  oauthProviders: OAuthProviderDraft[];
}

export const providerPattern = /^[a-z][a-z0-9_-]{1,31}$/;
export const supportedOAuthProviders = new Set(['github', 'google']);

export function toAuthPolicyDraft(policy: AuthPolicy): AuthPolicyDraft {
  return {
    emailPasswordEnabled: policy.emailPasswordEnabled,
    registrationEnabled: policy.registrationEnabled,
    passwordMinLength: policy.passwordMinLength,
    loginLockoutThreshold: policy.loginLockoutThreshold,
    loginLockoutMinutes: policy.loginLockoutMinutes,
    sessionHours: policy.sessionHours,
    mfaPolicy: policy.mfaPolicy,
    oauthProviders: policy.oauthProviders.map((provider) => ({
      provider: provider.provider,
      enabled: provider.enabled,
      clientId: provider.clientId,
      clientSecret: '',
      clearClientSecret: false,
      clientSecretConfigured: provider.clientSecretConfigured,
      scopesText: provider.scopes.join(', '),
      redirectUri: provider.redirectUri ?? '',
    })),
  };
}

export function toOAuthUpdate(
  provider: OAuthProviderDraft,
): OAuthProviderPolicyUpdate {
  return {
    provider: provider.provider.trim().toLowerCase(),
    enabled: provider.enabled,
    clientId: provider.clientId.trim() || undefined,
    ...(provider.clearClientSecret
      ? { clientSecret: null }
      : provider.clientSecret.trim()
        ? { clientSecret: provider.clientSecret.trim() }
        : {}),
    scopes: provider.scopesText
      .split(',')
      .map((scope) => scope.trim())
      .filter(Boolean),
    redirectUri: provider.redirectUri.trim() || undefined,
  };
}

export function oauthDraftComparable(provider: OAuthProviderDraft) {
  return {
    ...toOAuthUpdate(provider),
    clientSecretConfigured: provider.clientSecretConfigured,
  };
}

export function findDuplicateProviders(providers: OAuthProviderDraft[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const provider of providers) {
    const name = provider.provider.trim().toLowerCase();
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  return duplicates;
}
