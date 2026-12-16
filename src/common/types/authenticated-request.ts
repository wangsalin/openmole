export interface JwtMembership {
  id?: string;
  appId: string;
  tenantId?: string | null;
  userId: string;
  roleId: string;
}

export interface JwtRole {
  id: string;
  roleKey: string;
  dataScope?: string;
  appId?: string | null;
  tenantId?: string | null;
  status?: string;
  isBuiltin?: boolean;
}

export interface RequestUser {
  sub: string;
  sessionId?: string;
  email?: string;
  emailVerifiedAt?: Date | string | null;
  displayName?: string;
  memberships?: JwtMembership[];
  roles?: JwtRole[];
  activeContext?: {
    appId?: string;
    tenantId?: string | null;
  };
  authVersion?: number;
  iat?: number;
}

export interface TenantContext {
  appId?: string;
  tenantId?: string | null;
  userId?: string;
  isPlatform: boolean;
  isSuperAdmin?: boolean;
  isAppScope?: boolean;
  roleIds: string[];
}

export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  method: string;
  originalUrl?: string;
  url?: string;
  protocol?: string;
  ip?: string;
  requestId?: string;
  user?: RequestUser;
  body?: unknown;
  params?: Record<string, string>;
  tenantContext?: TenantContext;
  get?(name: string): string | undefined;
}
