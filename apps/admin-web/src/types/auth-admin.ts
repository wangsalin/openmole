import { ActiveContext, PaginatedListResponse } from '../types';
import type { MfaPolicy } from './mfa';

export interface OAuthProviderPolicy {
  provider: string;
  enabled: boolean;
  clientId: string;
  scopes: string[];
  redirectUri?: string;
  clientSecretConfigured: boolean;
}

export interface AuthPolicy {
  emailPasswordEnabled: boolean;
  registrationEnabled: boolean;
  passwordMinLength: number;
  loginLockoutThreshold: number;
  loginLockoutMinutes: number;
  sessionHours: number;
  mfaPolicy: MfaPolicy;
  oauthProviders: OAuthProviderPolicy[];
}

export interface OAuthProviderPolicyUpdate {
  provider: string;
  enabled: boolean;
  clientId?: string;
  clientSecret?: string | null;
  scopes?: string[];
  redirectUri?: string;
}

export interface UpdateAuthPolicyPayload {
  emailPasswordEnabled?: boolean;
  registrationEnabled?: boolean;
  passwordMinLength?: number;
  loginLockoutThreshold?: number;
  loginLockoutMinutes?: number;
  sessionHours?: number;
  mfaPolicy?: MfaPolicy;
  oauthProviders?: OAuthProviderPolicyUpdate[];
}

export type SessionStatus = 'active' | 'revoked' | 'expired' | 'stale';
export type SessionStatusFilter =
  | 'active'
  | 'stale'
  | 'revoked'
  | 'expired'
  | 'all';

export interface SessionUserSummary {
  id: string;
  email: string;
  displayName?: string | null;
  authVersion?: number;
  status?: string;
}

export interface AdminSession {
  id: string;
  userId: string;
  appId?: string | null;
  tenantId?: string | null;
  authVersion: number;
  ip?: string | null;
  userAgent?: string | null;
  expiresAt: string;
  refreshExpiresAt?: string | null;
  refreshRotatedAt?: string | null;
  lastSeenAt: string;
  revokedAt?: string | null;
  revokedReason?: string | null;
  createdAt: string;
  status: SessionStatus;
  isCurrent: boolean;
  user?: SessionUserSummary | null;
}

export interface SessionListFilters {
  appId?: string;
  tenantId?: string;
  userId?: string;
  status?: SessionStatusFilter;
  page?: number;
  pageSize?: number;
}

export interface SessionListResponse extends PaginatedListResponse<AdminSession> {
  counts: {
    active: number;
    stale: number;
    revoked: number;
    expired: number;
  };
  currentSessionId: string | null;
}

export interface RevokeAllSessionsPayload {
  userId: string;
  appId?: string;
  tenantId?: string;
}

export type AuthAdminContext = ActiveContext | undefined;
