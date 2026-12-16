export type UserStatus = 'active' | 'inactive' | 'disabled' | 'archived';

export interface AdminUser {
  id: string;
  phone?: string | null;
  email?: string | null;
  emailVerifiedAt?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  status: UserStatus;
  lastLoginAt?: string | null;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UserListResponse {
  items: AdminUser[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  counts: {
    active: number;
    deleted: number;
  };
}

export interface UserDeleteResult {
  idempotent: boolean;
  user: AdminUser;
  revokedSessions: number;
}

export interface UserRestoreResult {
  idempotent: boolean;
  user: AdminUser;
}

export interface UserEmailVerificationResult {
  ok: boolean;
  alreadyVerified: boolean;
  expiresAt?: string;
}
